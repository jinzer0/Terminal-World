import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type Clock, SystemClock } from './clock.js';
import type { DiscoveryService } from './discovery-service.js';
import type { RetentionService } from './retention-service.js';

export const DEFAULT_RETENTION_INTERVAL_MS = 60 * 60 * 1000;
export const DEFAULT_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_GITHUB_OBSERVATION_INTERVAL_MS = 6 * 60 * 60 * 1000;

export type ScheduledJobName =
  | 'retention_sweep'
  | 'daily_backup'
  | 'github_oss_observation';

export interface SchedulerJobStatus {
  name: ScheduledJobName;
  intervalMs: number;
  running: boolean;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  lastSucceededAt: string | null;
  lastError: string | null;
  runCount: number;
  errorCount: number;
  lastSummary: Record<string, unknown> | null;
}

export interface WorldSchedulerOptions {
  retentionService: RetentionService;
  discoveryService: DiscoveryService;
  backupDir: string;
  clock?: Clock;
  retentionIntervalMs?: number;
  backupIntervalMs?: number;
  githubObservationIntervalMs?: number;
  runRetentionOnStart?: boolean;
  ensureDailyBackupOnStart?: boolean;
  runGithubObservationOnStart?: boolean;
  onError?: (jobName: ScheduledJobName, error: unknown) => void;
}

export interface RunJobResult {
  skipped: boolean;
  result?: unknown;
  error?: string;
}

function validateIntervalMs(
  name: ScheduledJobName,
  value: number | undefined,
  fallback: number,
): number {
  const resolved = value ?? fallback;
  if (!Number.isFinite(resolved) || resolved <= 0) {
    throw new RangeError(`Invalid intervalMs for ${name}: ${String(resolved)}`);
  }
  return resolved;
}

function toSummaryRecord(value: unknown): Record<string, unknown> | null {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return structuredClone(value) as Record<string, unknown>;
  }
  return value === undefined ? null : { value };
}

function cloneJobStatus(status: SchedulerJobStatus): SchedulerJobStatus {
  return {
    ...status,
    lastSummary: status.lastSummary ? structuredClone(status.lastSummary) : null,
  };
}

function createInitialJobStatus(name: ScheduledJobName, intervalMs: number): SchedulerJobStatus {
  return {
    name,
    intervalMs,
    running: false,
    lastStartedAt: null,
    lastCompletedAt: null,
    lastSucceededAt: null,
    lastError: null,
    runCount: 0,
    errorCount: 0,
    lastSummary: null,
  };
}

/**
 * Periodic background scheduler coordinating:
 * 1. Retention sweep (14d chat/logs, 90d reports/deletions/privacy/withdrawn PII),
 * 2. Daily SQLite `VACUUM INTO` backup + 7d rotation (with missing-today startup check),
 * 3. Periodic unauthenticated GitHub OSS star observation.
 */
export class WorldScheduler {
  private readonly retentionService: RetentionService;
  private readonly discoveryService: DiscoveryService;
  private readonly backupDir: string;
  private readonly clock: Clock;
  private readonly runRetentionOnStart: boolean;
  private readonly ensureDailyBackupOnStart: boolean;
  private readonly runGithubObservationOnStart: boolean;
  private readonly onError?: (jobName: ScheduledJobName, error: unknown) => void;

  private readonly statuses: Record<ScheduledJobName, SchedulerJobStatus>;
  private readonly timers: ReturnType<typeof setInterval>[] = [];
  private readonly inFlightPromises = new Map<ScheduledJobName, Promise<RunJobResult>>();
  private started = false;

  constructor(options: WorldSchedulerOptions) {
    this.retentionService = options.retentionService;
    this.discoveryService = options.discoveryService;
    this.backupDir = options.backupDir;
    this.clock = options.clock ?? new SystemClock();
    this.runRetentionOnStart = options.runRetentionOnStart ?? true;
    this.ensureDailyBackupOnStart = options.ensureDailyBackupOnStart ?? true;
    this.runGithubObservationOnStart = options.runGithubObservationOnStart ?? false;
    this.onError = options.onError;

    const retentionIntervalMs = validateIntervalMs(
      'retention_sweep',
      options.retentionIntervalMs,
      DEFAULT_RETENTION_INTERVAL_MS,
    );
    const backupIntervalMs = validateIntervalMs(
      'daily_backup',
      options.backupIntervalMs,
      DEFAULT_BACKUP_INTERVAL_MS,
    );
    const githubObservationIntervalMs = validateIntervalMs(
      'github_oss_observation',
      options.githubObservationIntervalMs,
      DEFAULT_GITHUB_OBSERVATION_INTERVAL_MS,
    );

    this.statuses = {
      retention_sweep: createInitialJobStatus('retention_sweep', retentionIntervalMs),
      daily_backup: createInitialJobStatus('daily_backup', backupIntervalMs),
      github_oss_observation: createInitialJobStatus(
        'github_oss_observation',
        githubObservationIntervalMs,
      ),
    };
  }

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;

    const jobNames: ScheduledJobName[] = [
      'retention_sweep',
      'daily_backup',
      'github_oss_observation',
    ];
    for (const name of jobNames) {
      const timer = setInterval(() => {
        void this.runJobNow(name);
      }, this.statuses[name].intervalMs);
      timer.unref?.();
      this.timers.push(timer);
    }

    if (this.runRetentionOnStart) {
      void this.runJobNow('retention_sweep');
    }

    if (this.ensureDailyBackupOnStart) {
      const yyyymmdd = this.clock.now().toISOString().slice(0, 10).replaceAll('-', '');
      const todayBackupPath = join(this.backupDir, `world-${yyyymmdd}.db`);
      if (!existsSync(todayBackupPath)) {
        void this.runJobNow('daily_backup');
      }
    }

    if (this.runGithubObservationOnStart) {
      void this.runJobNow('github_oss_observation');
    }
  }

  async stop(): Promise<void> {
    this.started = false;
    for (const timer of this.timers) {
      clearInterval(timer);
    }
    this.timers.length = 0;

    while (this.inFlightPromises.size > 0) {
      await Promise.allSettled([...this.inFlightPromises.values()]);
    }
  }

  async runJobNow(name: ScheduledJobName): Promise<RunJobResult> {
    if (this.inFlightPromises.has(name)) {
      return { skipped: true };
    }

    const status = this.statuses[name];
    status.running = true;
    status.lastStartedAt = this.clock.now().toISOString();

    const promise = (async (): Promise<RunJobResult> => {
      try {
        // Yield one microtask so concurrent calls to sync jobs hit the in-flight guard
        // and start() returns before executing heavy synchronous DB/VACUUM work.
        await Promise.resolve();

        let result: unknown;
        switch (name) {
          case 'retention_sweep':
            result = this.retentionService.runRetentionSweep();
            break;
          case 'daily_backup':
            result = this.retentionService.createDailyBackup(this.backupDir);
            break;
          case 'github_oss_observation':
            result = await this.discoveryService.observeTrackedRepos();
            break;
        }

        const completedAt = this.clock.now().toISOString();
        status.lastCompletedAt = completedAt;
        status.lastSucceededAt = completedAt;
        status.lastError = null;
        status.runCount += 1;
        status.lastSummary = toSummaryRecord(result);
        return { skipped: false, result };
      } catch (err) {
        const completedAt = this.clock.now().toISOString();
        const errorMessage = err instanceof Error ? err.message : String(err);
        status.lastCompletedAt = completedAt;
        status.lastError = errorMessage;
        status.runCount += 1;
        status.errorCount += 1;
        try {
          this.onError?.(name, err);
        } catch {
          // Never allow error handler failures to escape as unhandled rejections.
        }
        return { skipped: false, error: errorMessage };
      } finally {
        status.running = false;
        this.inFlightPromises.delete(name);
      }
    })();

    this.inFlightPromises.set(name, promise);
    return promise;
  }

  isRunning(): boolean {
    return this.started;
  }

  getStatus(): Record<ScheduledJobName, SchedulerJobStatus> {
    return {
      retention_sweep: cloneJobStatus(this.statuses.retention_sweep),
      daily_backup: cloneJobStatus(this.statuses.daily_backup),
      github_oss_observation: cloneJobStatus(this.statuses.github_oss_observation),
    };
  }
}
