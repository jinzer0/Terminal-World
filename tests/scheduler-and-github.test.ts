import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { AccountLifecycleService } from '../src/core/account-lifecycle-service.js';
import { AuthService } from '../src/core/auth-service.js';
import { BoardService } from '../src/core/board-service.js';
import { ChatService } from '../src/core/chat-service.js';
import { addDays, FakeClock } from '../src/core/clock.js';
import { DiscoveryService } from '../src/core/discovery-service.js';
import { ModerationService } from '../src/core/moderation-service.js';
import { RealtimeHub } from '../src/core/realtime-hub.js';
import { RetentionService } from '../src/core/retention-service.js';
import {
  DEFAULT_BACKUP_INTERVAL_MS,
  DEFAULT_GITHUB_OBSERVATION_INTERVAL_MS,
  DEFAULT_RETENTION_INTERVAL_MS,
  type ScheduledJobName,
  WorldScheduler,
} from '../src/core/scheduler-service.js';
import { GitHubClient } from '../src/discovery/github-client.js';
import { WorldDatabase } from '../src/store/sqlite/database.js';

interface RecordedFetchCall {
  url: string;
  path: string;
  headers: Record<string, string>;
}

function normalizeHeaders(initHeaders: HeadersInit | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!initHeaders) return result;
  const headers = new Headers(initHeaders);
  headers.forEach((value, key) => {
    result[key.toLowerCase()] = value;
  });
  return result;
}

function makeJsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  const responseHeaders = new Headers({
    'content-type': 'application/json; charset=utf-8',
    ...headers,
  });
  if (status === 304) {
    return new Response(null, { status, headers: responseHeaders });
  }
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

test('WorldScheduler runs retention sweep for 14d chat/logs and 90d withdrawn PII / name reservations', async () => {
  const clock = new FakeClock('2026-11-01T00:00:00.000Z');
  const db = new WorldDatabase({ dbPath: ':memory:' });
  const hub = new RealtimeHub(clock);
  const auth = new AuthService(db, clock);
  const board = new BoardService(db, clock);
  const chat = new ChatService(db, clock, hub);
  const moderation = new ModerationService(db, clock, { hub });
  const lifecycle = new AccountLifecycleService(db, clock, { hub });
  const retentionService = new RetentionService(db, clock);
  const discoveryService = new DiscoveryService(db, { clock, autoSeed: false });
  const backupDir = mkdtempSync(join(tmpdir(), 'tw-sched-ret-'));

  const scheduler = new WorldScheduler({
    retentionService,
    discoveryService,
    backupDir,
    clock,
    runRetentionOnStart: false,
    ensureDailyBackupOnStart: false,
    runGithubObservationOnStart: false,
  });

  try {
    const alice = auth.signup({
      loginId: 'Alice_Retain',
      nickname: '앨리스보존',
      password: 'Password!23',
    });
    const bob = auth.signup({
      loginId: 'Bob_Admin',
      nickname: '관리자밥',
      password: 'Password!23',
    });
    const admin = auth.setMemberRole(bob.member.id, 'admin');

    const post = board.createPost(alice.member.id, {
      boardId: 'free',
      title: '보존 테스트 글',
      body: '본문',
    });
    chat.sendMessage({ memberId: alice.member.id, body: '14일 뒤 만료될 메시지' });

    const report = moderation.createReport({
      reporterMemberId: alice.member.id,
      targetKind: 'post',
      targetId: post.id,
      reason: '테스트 신고',
    });
    moderation.reviewReport({
      adminMemberId: admin.id,
      reportId: report.id,
      outcome: 'deleted',
      resolutionReason: '90일 보존 테스트',
    });
    lifecycle.withdrawAccount({
      memberId: alice.member.id,
      password: 'Password!23',
      confirm: true,
    });

    // At +14 days: chat messages and operational logs expire, while 90d PII & reports remain
    clock.set(addDays('2026-11-01T00:00:00.000Z', 14));
    const sweep14 = await scheduler.runJobNow('retention_sweep');
    assert.equal(sweep14.skipped, false);
    const summary14 = sweep14.result as {
      deletedChatMessages: number;
      deletedOperationalLogs: number;
      purgedWithdrawnMembers: number;
      deletedNameReservations: number;
    };
    assert.equal(summary14.deletedChatMessages, 1);
    assert.ok(summary14.deletedOperationalLogs >= 1);
    assert.equal(summary14.purgedWithdrawnMembers, 0);
    assert.equal(summary14.deletedNameReservations, 0);

    // At +90 days: withdrawn PII, 90d reports/deletions, and name reservations are purged
    clock.set(addDays('2026-11-01T00:00:00.000Z', 90));
    const sweep90 = await scheduler.runJobNow('retention_sweep');
    assert.equal(sweep90.skipped, false);
    const summary90 = sweep90.result as {
      deletedContentReports: number;
      deletedModerationDeletions: number;
      deletedNameReservations: number;
      purgedWithdrawnMembers: number;
    };
    assert.equal(summary90.deletedContentReports, 1);
    assert.equal(summary90.deletedModerationDeletions, 1);
    assert.equal(summary90.deletedNameReservations, 2);
    assert.equal(summary90.purgedWithdrawnMembers, 1);

    // Freed loginId and nickname can now be registered again
    const reused = auth.signup({
      loginId: 'Alice_Retain',
      nickname: '앨리스보존',
      password: 'Password!23',
    });
    assert.equal(reused.member.loginId, 'Alice_Retain');

    const status = scheduler.getStatus().retention_sweep;
    assert.equal(status.runCount, 2);
    assert.equal(status.errorCount, 0);
    assert.equal(status.lastError, null);
    assert.equal(status.lastSucceededAt, clock.now().toISOString());
    assert.equal(status.intervalMs, DEFAULT_RETENTION_INTERVAL_MS);
  } finally {
    await scheduler.stop();
    db.close();
    rmSync(backupDir, { recursive: true, force: true });
  }
});

test('WorldScheduler creates daily VACUUM INTO backups, rotates >7d backups, and ensures missing today backup without overwriting existing', async () => {
  const rootDir = mkdtempSync(join(tmpdir(), 'tw-sched-backup-'));
  const dataDir = join(rootDir, 'data');
  const backupDir = join(rootDir, 'backups');
  const clock = new FakeClock('2026-11-01T02:00:00.000Z');
  const db = new WorldDatabase({ dataDir });
  const auth = new AuthService(db, clock);
  const retentionService = new RetentionService(db, clock);
  const discoveryService = new DiscoveryService(db, { clock, autoSeed: false });

  try {
    auth.signup({
      loginId: 'BackupUser',
      nickname: '백업유저',
      password: 'Password!23',
    });

    // 1. Start with missing today's backup -> ensureDailyBackupOnStart creates world-20261101.db
    const firstScheduler = new WorldScheduler({
      retentionService,
      discoveryService,
      backupDir,
      clock,
      runRetentionOnStart: false,
      ensureDailyBackupOnStart: true,
      runGithubObservationOnStart: false,
    });
    assert.equal(firstScheduler.getStatus().daily_backup.intervalMs, DEFAULT_BACKUP_INTERVAL_MS);
    assert.equal(firstScheduler.getStatus().github_oss_observation.intervalMs, DEFAULT_GITHUB_OBSERVATION_INTERVAL_MS);

    firstScheduler.start();
    assert.equal(firstScheduler.isRunning(), true);
    await firstScheduler.stop();
    assert.equal(firstScheduler.isRunning(), false);

    const day1File = join(backupDir, 'world-20261101.db');
    assert.equal(existsSync(day1File), true);

    // Verify the backup is a valid SQLite database containing the signed-up user
    const checkDb = new WorldDatabase({ dbPath: day1File });
    try {
      const row = checkDb.db
        .prepare("SELECT login_id FROM members WHERE login_id_key = 'backupuser'")
        .get() as { login_id: string } | undefined;
      assert.equal(row?.login_id, 'BackupUser');
    } finally {
      checkDb.close();
    }

    // 2. If today's backup already exists, ensureDailyBackupOnStart must NOT overwrite it
    const sentinelMarker = Buffer.from('existing-backup-sentinel');
    writeFileSync(day1File, sentinelMarker);

    let createCalls = 0;
    const origCreateDailyBackup = retentionService.createDailyBackup.bind(retentionService);
    const wrappedRetention = Object.assign(
      Object.create(Object.getPrototypeOf(retentionService)) as RetentionService,
      retentionService,
      {
        createDailyBackup(dir: string) {
          createCalls += 1;
          return origCreateDailyBackup(dir);
        },
      },
    );

    const secondScheduler = new WorldScheduler({
      retentionService: wrappedRetention,
      discoveryService,
      backupDir,
      clock,
      runRetentionOnStart: false,
      ensureDailyBackupOnStart: true,
      runGithubObservationOnStart: false,
    });
    secondScheduler.start();
    await secondScheduler.stop();

    assert.equal(createCalls, 0);
    assert.deepEqual(readFileSync(day1File), sentinelMarker);

    // 3. Advance 8 days -> creating today's backup rotates backups older than 7 days
    clock.set('2026-11-09T02:00:00.000Z');
    const day9Run = await firstScheduler.runJobNow('daily_backup');
    assert.equal(day9Run.skipped, false);
    const day9Result = day9Run.result as { fileName: string; prunedFiles: string[] };
    assert.equal(day9Result.fileName, 'world-20261109.db');
    assert.ok(day9Result.prunedFiles.includes('world-20261101.db'));
    assert.deepEqual(readdirSync(backupDir), ['world-20261109.db']);
  } finally {
    db.close();
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test('WorldScheduler in-flight guard skips concurrent duplicate runs and stop() awaits active jobs cleanly', async () => {
  const clock = new FakeClock('2026-11-28T00:00:00.000Z');
  const db = new WorldDatabase({ dbPath: ':memory:' });
  const backupDir = mkdtempSync(join(tmpdir(), 'tw-sched-guard-'));
  const retentionService = new RetentionService(db, clock);

  let releaseFetch: (() => void) | null = null;
  let fetchStarted = false;
  let fetchFinished = false;
  const fetchGate = new Promise<void>(resolve => {
    releaseFetch = resolve;
  });

  const githubClient = new GitHubClient({
    clock,
    fetchImpl: async url => {
      const parsed = new URL(String(url));
      if (parsed.pathname === '/search/repositories') {
        fetchStarted = true;
        await fetchGate;
        fetchFinished = true;
        return makeJsonResponse(200, { total_count: 0, incomplete_results: false, items: [] });
      }
      return makeJsonResponse(200, { total_count: 0, incomplete_results: false, items: [] });
    },
  });
  const discoveryService = new DiscoveryService(db, {
    githubClient,
    clock,
    autoSeed: false,
  });

  const scheduler = new WorldScheduler({
    retentionService,
    discoveryService,
    backupDir,
    clock,
    retentionIntervalMs: 60_000,
    backupIntervalMs: 60_000,
    githubObservationIntervalMs: 60_000,
    runRetentionOnStart: false,
    ensureDailyBackupOnStart: false,
    runGithubObservationOnStart: false,
  });

  try {
    // Sync job in-flight guard: two concurrent runJobNow('retention_sweep') -> second skipped
    const [ret1, ret2] = await Promise.all([
      scheduler.runJobNow('retention_sweep'),
      scheduler.runJobNow('retention_sweep'),
    ]);
    assert.equal(ret1.skipped, false);
    assert.equal(ret2.skipped, true);
    assert.equal(scheduler.getStatus().retention_sweep.runCount, 1);

    // Async slow job: start() idempotency, concurrent duplicate skip, and stop() awaits completion
    scheduler.start();
    scheduler.start();
    assert.equal(scheduler.isRunning(), true);

    const firstRunPromise = scheduler.runJobNow('github_oss_observation');
    while (!fetchStarted) {
      await delay(5);
    }
    assert.equal(scheduler.getStatus().github_oss_observation.running, true);

    const duplicateRun = await scheduler.runJobNow('github_oss_observation');
    assert.equal(duplicateRun.skipped, true);

    let stopResolved = false;
    const stopPromise = scheduler.stop().then(() => {
      stopResolved = true;
    });
    await delay(20);
    assert.equal(stopResolved, false, 'stop() must wait for in-flight github_oss_observation job');
    assert.equal(fetchFinished, false);

    releaseFetch!();
    await stopPromise;
    const firstResult = await firstRunPromise;

    assert.equal(stopResolved, true);
    assert.equal(fetchFinished, true);
    assert.equal(firstResult.skipped, false);
    assert.equal(scheduler.isRunning(), false);
    assert.equal(scheduler.getStatus().github_oss_observation.running, false);
    assert.equal(scheduler.getStatus().github_oss_observation.runCount, 1);

    // Idempotent second stop()
    await scheduler.stop();

    // Periodic interval ticks fire automatically and stop() prevents any subsequent ticks
    const periodicScheduler = new WorldScheduler({
      retentionService,
      discoveryService,
      backupDir,
      clock,
      retentionIntervalMs: 15,
      backupIntervalMs: 60_000,
      githubObservationIntervalMs: 60_000,
      runRetentionOnStart: false,
      ensureDailyBackupOnStart: false,
      runGithubObservationOnStart: false,
    });
    periodicScheduler.start();
    await delay(55);
    await periodicScheduler.stop();
    const runsAtStop = periodicScheduler.getStatus().retention_sweep.runCount;
    assert.ok(runsAtStop >= 2, `Expected >=2 periodic ticks, got ${runsAtStop}`);
    await delay(40);
    assert.equal(periodicScheduler.getStatus().retention_sweep.runCount, runsAtStop);
  } finally {
    await scheduler.stop();
    db.close();
    rmSync(backupDir, { recursive: true, force: true });
  }
});

test('WorldScheduler isolates job errors, calls onError, updates status, and protects returned status snapshots', async () => {
  const clock = new FakeClock('2026-11-28T03:00:00.000Z');
  const db = new WorldDatabase({ dbPath: ':memory:' });
  const backupDir = mkdtempSync(join(tmpdir(), 'tw-sched-err-'));
  const realRetention = new RetentionService(db, clock);
  const discoveryService = new DiscoveryService(db, {
    githubClient: new GitHubClient({
      clock,
      fetchImpl: async () =>
        makeJsonResponse(200, { total_count: 0, incomplete_results: false, items: [] }),
    }),
    clock,
    autoSeed: false,
  });

  const faultyRetention = Object.assign(
    Object.create(Object.getPrototypeOf(realRetention)) as RetentionService,
    realRetention,
    {
      runRetentionSweep() {
        throw new Error('simulated retention failure');
      },
    },
  );

  const errorEvents: Array<{ jobName: ScheduledJobName; message: string }> = [];
  const scheduler = new WorldScheduler({
    retentionService: faultyRetention,
    discoveryService,
    backupDir,
    clock,
    runRetentionOnStart: true,
    ensureDailyBackupOnStart: true,
    runGithubObservationOnStart: false,
    onError(jobName, err) {
      errorEvents.push({
        jobName,
        message: err instanceof Error ? err.message : String(err),
      });
      throw new Error('error callback must also be isolated');
    },
  });

  try {
    scheduler.start();
    await scheduler.stop();

    const status = scheduler.getStatus();
    assert.equal(errorEvents.length, 1);
    assert.equal(errorEvents[0]?.jobName, 'retention_sweep');
    assert.equal(errorEvents[0]?.message, 'simulated retention failure');

    assert.equal(status.retention_sweep.runCount, 1);
    assert.equal(status.retention_sweep.errorCount, 1);
    assert.equal(status.retention_sweep.lastError, 'simulated retention failure');
    assert.equal(status.retention_sweep.lastSucceededAt, null);
    assert.equal(status.retention_sweep.running, false);

    // Other jobs stay healthy even when retention_sweep fails
    assert.equal(status.daily_backup.runCount, 1);
    assert.equal(status.daily_backup.errorCount, 0);
    assert.equal(status.daily_backup.lastError, null);
    assert.ok(status.daily_backup.lastSucceededAt);

    const ghResult = await scheduler.runJobNow('github_oss_observation');
    assert.equal(ghResult.skipped, false);
    assert.equal(scheduler.getStatus().github_oss_observation.errorCount, 0);
    assert.equal(scheduler.getStatus().github_oss_observation.runCount, 1);

    // Snapshot isolation: mutating returned status object does not affect internal state
    const snapshot = scheduler.getStatus();
    snapshot.daily_backup.runCount = 999;
    if (snapshot.daily_backup.lastSummary) {
      snapshot.daily_backup.lastSummary.fileName = 'tampered.db';
    }
    const freshSnapshot = scheduler.getStatus();
    assert.equal(freshSnapshot.daily_backup.runCount, 1);
    assert.equal(freshSnapshot.daily_backup.lastSummary?.fileName, 'world-20261128.db');
  } finally {
    await scheduler.stop();
    db.close();
    rmSync(backupDir, { recursive: true, force: true });
  }
});

test('DiscoveryService.observeTrackedRepos() records star trends across >24h & ETag 304, and handles 403/429 & network failures gracefully', async () => {
  const prevGhToken = process.env.GH_TOKEN;
  const prevGithubToken = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = 'ghp_must_never_be_sent';
  process.env.GH_TOKEN = 'gho_must_never_be_sent';

  const clock = new FakeClock('2026-11-20T00:00:00.000Z');
  const db = new WorldDatabase({ dbPath: ':memory:' });
  const calls: RecordedFetchCall[] = [];

  type FetchMode = 'day0' | 'day2_304' | 'day3_growth' | 'rate_limit_429' | 'network_error';
  let mode: FetchMode = 'day0';

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const parsed = new URL(url);
    const headers = normalizeHeaders(init?.headers);
    assert.equal(headers.authorization, undefined, 'Authorization header must NEVER be sent');
    calls.push({ url, path: parsed.pathname, headers });

    if (mode === 'network_error') {
      throw new Error('simulated ECONNREFUSED');
    }
    if (mode === 'rate_limit_429') {
      return makeJsonResponse(
        429,
        { message: 'API rate limit exceeded' },
        { 'retry-after': '120', 'x-ratelimit-remaining': '0' },
      );
    }

    if (parsed.pathname === '/search/repositories') {
      if (mode === 'day2_304') {
        assert.equal(headers['if-none-match'], '"repos-etag-v1"');
        return makeJsonResponse(
          304,
          null,
          { etag: '"repos-etag-v1"', 'x-ratelimit-remaining': '57' },
        );
      }

      const starsAlpha = mode === 'day3_growth' ? 145 : 120;
      const etag = mode === 'day3_growth' ? '"repos-etag-v2"' : '"repos-etag-v1"';
      return makeJsonResponse(
        200,
        {
          total_count: 2,
          incomplete_results: false,
          items: [
            {
              full_name: 'oss-lab/alpha-cli',
              html_url: 'https://github.com/oss-lab/alpha-cli',
              language: 'TypeScript',
              topics: ['cli'],
              license: { spdx_id: 'MIT' },
              stargazers_count: starsAlpha,
              created_at: '2026-06-01T00:00:00.000Z',
              pushed_at: '2026-11-19T12:00:00.000Z',
            },
            {
              full_name: 'oss-lab/beta-zero',
              html_url: 'https://github.com/oss-lab/beta-zero',
              language: 'Rust',
              topics: ['tui'],
              license: { spdx_id: 'Apache-2.0' },
              stargazers_count: 0,
              created_at: '2026-08-01T00:00:00.000Z',
              pushed_at: '2026-11-18T12:00:00.000Z',
            },
          ],
        },
        { etag, 'x-ratelimit-remaining': '59' },
      );
    }

    if (parsed.pathname === '/search/issues') {
      if (mode === 'day2_304') {
        assert.equal(headers['if-none-match'], '"issues-etag-v1"');
        return makeJsonResponse(
          304,
          null,
          { etag: '"issues-etag-v1"', 'x-ratelimit-remaining': '56' },
        );
      }
      return makeJsonResponse(
        200,
        {
          total_count: 1,
          incomplete_results: false,
          items: [
            {
              number: 12,
              title: 'Support unicode width',
              body: 'Improve CJK width alignment',
              state: 'open',
              html_url: 'https://github.com/oss-lab/alpha-cli/issues/12',
              repository_url: 'https://api.github.com/repos/oss-lab/alpha-cli',
              labels: [{ name: 'good first issue' }],
              assignees: [],
              updated_at: '2026-11-19T10:00:00.000Z',
            },
          ],
        },
        { etag: '"issues-etag-v1"', 'x-ratelimit-remaining': '58' },
      );
    }

    return makeJsonResponse(404, { message: 'Not Found' });
  };

  try {
    const githubClient = new GitHubClient({ fetchImpl, clock });
    const service = new DiscoveryService(db, {
      githubClient,
      clock,
      autoSeed: false,
    });

    // 1. Day 0 observation (200 OK): 2 repos (including 0-star repo) + 1 issue; trend7d still 미분류 (1 point)
    const obsDay0 = await service.observeTrackedRepos({ repoLimit: 10, issueLimit: 10 });
    assert.equal(obsDay0.dataOrigin, 'live_github');
    assert.equal(obsDay0.stale, false);
    assert.equal(obsDay0.fallbackErrorCode, null);
    assert.equal(obsDay0.rateLimited, false);
    assert.equal(obsDay0.observedRepos, 2);
    assert.equal(obsDay0.observedIssues, 1);
    assert.equal(obsDay0.recordedObservations, 2);

    const popularDay0 = await service.listPopularRepos();
    assert.equal(popularDay0.items[0]?.trend7d, null);
    assert.equal(popularDay0.items[0]?.trend7dLabel, '미분류');

    // 2. Day 2 observation (+48h, ETag 304 Not Modified): still records observations -> trend7d becomes classified (0)
    clock.advanceHours(48);
    mode = 'day2_304';
    const obsDay2 = await service.observeTrackedRepos({ repoLimit: 10, issueLimit: 10 });
    assert.equal(obsDay2.dataOrigin, 'live_github');
    assert.equal(obsDay2.stale, false);
    assert.equal(obsDay2.observedRepos, 2);
    assert.equal(obsDay2.observedIssues, 1);
    assert.equal(obsDay2.recordedObservations, 2);

    const popularDay2 = await service.listPopularRepos();
    assert.equal(popularDay2.items[0]?.fullName, 'oss-lab/alpha-cli');
    assert.equal(popularDay2.items[0]?.trend7d, 0);
    assert.equal(popularDay2.items[0]?.trend7dLabel, '7일 +0');
    assert.equal(popularDay2.items[0]?.trendObservationCount, 2);
    assert.equal(popularDay2.items[1]?.fullName, 'oss-lab/beta-zero');
    assert.equal(popularDay2.items[1]?.trend7d, 0);

    // 3. Day 3 observation (+24h, 200 OK with +25 stars): trend7d classifies as +25
    clock.advanceHours(24);
    mode = 'day3_growth';
    const obsDay3 = await service.observeTrackedRepos({ repoLimit: 10, issueLimit: 10 });
    assert.equal(obsDay3.stale, false);
    assert.equal(obsDay3.recordedObservations, 2);

    const popularDay3 = await service.listPopularRepos();
    assert.equal(popularDay3.items[0]?.starsCount, 145);
    assert.equal(popularDay3.items[0]?.trend7d, 25);
    assert.equal(popularDay3.items[0]?.trend7dLabel, '7일 +25');
    assert.equal(popularDay3.items[0]?.trendObservationCount, 3);

    const obsRows = db.db
      .prepare("SELECT COUNT(*) AS cnt FROM repo_star_observations WHERE full_name = 'oss-lab/alpha-cli'")
      .get() as { cnt: number };
    assert.equal(obsRows.cnt, 3);

    // 4. 429 rate limit: returns stale=true, rateLimited=true, skips /search/issues in same cycle!
    clock.advanceHours(6);
    mode = 'rate_limit_429';
    const callsBeforeRateLimit = calls.length;
    const obsRateLimited = await service.observeTrackedRepos({ repoLimit: 10, issueLimit: 10 });
    assert.equal(obsRateLimited.stale, true);
    assert.equal(obsRateLimited.fallbackErrorCode, 'RATE_LIMITED');
    assert.equal(obsRateLimited.rateLimited, true);
    assert.equal(obsRateLimited.recordedObservations, 0);
    const rateLimitCalls = calls.slice(callsBeforeRateLimit);
    assert.equal(rateLimitCalls.length, 1, 'Must skip /search/issues after /search/repositories hits RATE_LIMITED');
    assert.equal(rateLimitCalls[0]?.path, '/search/repositories');
    assert.equal(githubClient.isInCooldown(), true);

    // 5. After cooldown expires, network error returns stale=true with EXTERNAL_UNAVAILABLE gracefully
    clock.advanceSeconds(121);
    assert.equal(githubClient.isInCooldown(), false);
    mode = 'network_error';
    const obsNetworkErr = await service.observeTrackedRepos({ repoLimit: 10, issueLimit: 10 });
    assert.equal(obsNetworkErr.stale, true);
    assert.equal(obsNetworkErr.fallbackErrorCode, 'EXTERNAL_UNAVAILABLE');
    assert.equal(obsNetworkErr.rateLimited, false);
    assert.equal(obsNetworkErr.recordedObservations, 0);

    // 6. Cold DB (no fallback rows) hitting HTTP 403 rate limit still catches gracefully & skips /search/issues
    const coldDb = new WorldDatabase({ dbPath: ':memory:' });
    try {
      let coldCalls = 0;
      const coldClient = new GitHubClient({
        clock,
        fetchImpl: async () => {
          coldCalls += 1;
          return makeJsonResponse(
            403,
            { message: 'secondary rate limit' },
            { 'x-ratelimit-remaining': '0', 'retry-after': '60' },
          );
        },
      });
      const coldService = new DiscoveryService(coldDb, {
        githubClient: coldClient,
        clock,
        autoSeed: false,
      });
      const coldRes = await coldService.observeTrackedRepos();
      assert.equal(coldRes.stale, true);
      assert.equal(coldRes.fallbackErrorCode, 'RATE_LIMITED');
      assert.equal(coldRes.rateLimited, true);
      assert.equal(coldRes.observedRepos, 0);
      assert.equal(coldRes.observedIssues, 0);
      assert.equal(coldRes.recordedObservations, 0);
      assert.equal(coldCalls, 1);
    } finally {
      coldDb.close();
    }
  } finally {
    if (prevGithubToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = prevGithubToken;
    if (prevGhToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = prevGhToken;
    db.close();
  }
});
