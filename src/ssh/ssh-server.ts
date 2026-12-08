import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { Component, createElement, type ErrorInfo, type ReactNode } from 'react';
import { Box, render, Text, type Instance as InkInstance } from 'ink';
import ssh2, { type Connection, type PseudoTtyInfo, type Server, type ServerChannel, type Session } from 'ssh2';
import type { AuthService } from '../core/auth-service.js';
import { SystemClock, type Clock } from '../core/clock.js';
import type { GuestbookService } from '../core/guestbook-service.js';
import type { ProfileService } from '../core/profile-service.js';
import { WorldApp, type WorldAppProps } from '../tui/WorldApp.js';
import { TuiMouseRoot } from '../tui/design/pointer.js';
import { createTerminalInput, type TerminalStream } from '../ui/terminal-input.js';

const { Server: Ssh2Server, utils: ssh2Utils } = ssh2;

export const SSH_HOST_KEY_FILENAME = 'ssh_host_ed25519.key';
export const DEFAULT_MAX_CONCURRENT_SESSIONS = 50;
export const DEFAULT_MAX_SESSIONS_PER_IP = 5;
export const DEFAULT_CONNECTION_RATE_LIMIT_PER_MINUTE = 30;

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_SWEEP_INTERVAL = 64;

export type SshRejectionReason = 'rate_limit' | 'max_sessions' | 'max_sessions_per_ip';

export interface SshRejectionEvent {
  reason: SshRejectionReason;
  remoteIp: string;
  activeSessions: number;
  ipSessions: number;
}

export interface SshServerStats {
  activeSessions: number;
  rejectedRateLimit: number;
  rejectedMaxSessions: number;
  rejectedMaxSessionsPerIp: number;
}

export interface SshPtyStdout extends Writable {
  isTTY: boolean;
  columns: number;
  rows: number;
  getColorDepth?: () => number;
  hasColors?: (count?: number) => boolean;
}

export interface SshSessionRenderContext {
  sessionId: string;
  remoteIp: string;
  onExit: () => void;
  stdout: SshPtyStdout;
}

export interface SshServerOptions {
  dataDir: string;
  host?: string;
  port?: number;
  mouse?: boolean;
  authService: AuthService;
  profileService: ProfileService;
  guestbookService: GuestbookService;
  worldAppProps?: Partial<Omit<WorldAppProps, 'authService' | 'profileService' | 'guestbookService' | 'onExit'>>;
  renderSession?: (context: SshSessionRenderContext) => ReactNode;
  onSessionError?: (sessionId: string, error: unknown) => void;
  maxConcurrentSessions?: number;
  maxSessionsPerIp?: number;
  connectionRateLimitPerMinute?: number;
  clock?: Clock;
  onConnectionRejected?: (event: SshRejectionEvent) => void;
}

export interface RunningSshServer {
  server: Server;
  host: string;
  port: number;
  hostKeyPath: string;
  activeSessions: () => number;
  activeSessionsByIp: (ip: string) => number;
  stats: () => SshServerStats;
  close: () => Promise<void>;
}

/**
 * Ensures `<dataDir>/ssh_host_ed25519.key` exists with strict 0o600 permissions and returns its PEM.
 */
export function ensureSshHostKey(dataDir: string): { keyPath: string; privateKeyPem: string } {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const keyPath = join(dataDir, SSH_HOST_KEY_FILENAME);

  if (existsSync(keyPath)) {
    chmodSync(keyPath, 0o600);
    const existing = readFileSync(keyPath, 'utf8');
    const parsed = ssh2Utils.parseKey(existing);
    if (!(parsed instanceof Error)) {
      return { keyPath, privateKeyPem: existing };
    }
  }

  const generated = ssh2Utils.generateKeyPairSync('ed25519');
  writeFileSync(keyPath, generated.private, { encoding: 'utf8', mode: 0o600 });
  chmodSync(keyPath, 0o600);
  return { keyPath, privateKeyPem: generated.private };
}

export interface SessionErrorBoundaryProps {
  sessionId: string;
  onError?: (error: unknown) => void;
  onExit: () => void;
  children: ReactNode;
}

interface SessionErrorBoundaryState {
  error: Error | null;
}

/**
 * Isolates a single SSH PTY React tree so a render crash never tears down the server or other clients.
 */
export class SessionErrorBoundary extends Component<SessionErrorBoundaryProps, SessionErrorBoundaryState> {
  override state: SessionErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): SessionErrorBoundaryState {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }

  override componentDidCatch(error: Error, _info: ErrorInfo): void {
    this.props.onError?.(error);
  }

  override render(): ReactNode {
    if (this.state.error) {
      return createElement(
        Box,
        { flexDirection: 'column', padding: 1, borderStyle: 'round', borderColor: 'red' },
        createElement(
          Text,
          { bold: true, color: 'red' },
          '세션 화면 오류가 발생했습니다 (다른 접속에는 영향을 주지 않습니다)',
        ),
        createElement(Text, null, this.state.error.message),
        createElement(Text, { color: 'gray' }, '세션을 다시 연결하거나 Ctrl+C로 종료해 주세요.'),
      );
    }
    return this.props.children;
  }
}

function createPtyStdout(channel: ServerChannel, initialCols: number, initialRows: number): SshPtyStdout {
  // Raw SSH channels have no kernel PTY ONLCR line discipline.
  // Convert bare LF (\n) to CRLF (\r\n) across chunk boundaries so lines start at column 0.
  let prevEndedWithCr = false;

  const stream = new Writable({
    write(chunk, encoding, callback) {
      if (channel.writable) {
        const text = Buffer.isBuffer(chunk)
          ? chunk.toString('utf8')
          : typeof chunk === 'string'
            ? chunk
            : Buffer.from(chunk, encoding).toString('utf8');

        if (text.length > 0) {
          let normalized: string;
          if (!text.includes('\n')) {
            normalized = text;
          } else if (prevEndedWithCr && text[0] === '\n') {
            normalized = '\n' + text.slice(1).replace(/(?<!\r)\n/g, '\r\n');
          } else {
            normalized = text.replace(/(?<!\r)\n/g, '\r\n');
          }
          prevEndedWithCr = text.charCodeAt(text.length - 1) === 13; // '\r'
          channel.write(normalized);
        }
      }
      callback();
    },
  }) as SshPtyStdout;
  stream.isTTY = true;
  stream.columns = initialCols;
  stream.rows = initialRows;
  stream.getColorDepth = () => 24;
  stream.hasColors = () => true;
  return stream;
}

function createPtyInputSource(): TerminalStream {
  const source = new PassThrough() as TerminalStream;
  Object.defineProperty(source, 'isTTY', { value: true });
  Object.defineProperty(source, 'isRaw', { value: true });
  source.setRawMode = () => source;
  source.ref = () => source;
  source.unref = () => source;
  return source;
}

function resolvePositiveIntLimit(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be an integer >= 1`);
  }
  return value;
}

function terminateRejectedClient(client: Connection): void {
  try {
    client.end();
  } catch {
    // ignore disconnect errors
  }
  // Ensure uncooperative TCP sockets cannot linger and block shutdown.
  const sock = (client as unknown as { _sock?: { destroyed?: boolean; destroy?: () => void } })._sock;
  if (sock && !sock.destroyed) {
    const timer = setTimeout(() => {
      try {
        if (!sock.destroyed) sock.destroy?.();
      } catch {
        // ignore
      }
    }, 100);
    timer.unref?.();
  }
}

function pruneTimestamps(timestamps: number[], cutoffMs: number): number[] {
  return timestamps.filter(ts => ts > cutoffMs);
}

export async function startSshServer(options: SshServerOptions): Promise<RunningSshServer> {
  const maxConcurrentSessions = resolvePositiveIntLimit(
    options.maxConcurrentSessions,
    DEFAULT_MAX_CONCURRENT_SESSIONS,
    'maxConcurrentSessions',
  );
  const maxSessionsPerIp = resolvePositiveIntLimit(
    options.maxSessionsPerIp,
    DEFAULT_MAX_SESSIONS_PER_IP,
    'maxSessionsPerIp',
  );
  const connectionRateLimitPerMinute = resolvePositiveIntLimit(
    options.connectionRateLimitPerMinute,
    DEFAULT_CONNECTION_RATE_LIMIT_PER_MINUTE,
    'connectionRateLimitPerMinute',
  );
  const clock = options.clock ?? new SystemClock();

  const { keyPath, privateKeyPem } = ensureSshHostKey(options.dataDir);
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 2222;
  const sessionCleanups = new Set<() => void>();
  const sessionsPerIp = new Map<string, number>();
  const connectionTimestampsByIp = new Map<string, number[]>();
  let rateSweepCounter = 0;
  let rejectedRateLimit = 0;
  let rejectedMaxSessions = 0;
  let rejectedMaxSessionsPerIp = 0;
  let nextSessionSeq = 0;

  const notifyRejected = (event: SshRejectionEvent, errorScope: string) => {
    try {
      options.onConnectionRejected?.(event);
    } catch (err) {
      options.onSessionError?.(errorScope, err);
    }
  };

  const server = new Ssh2Server({ hostKeys: [privateKeyPem] }, (client: Connection, info) => {
    const remoteIp = info.ip || 'unknown';
    // Disable Nagle's algorithm so small incremental ANSI frames flush immediately over SSH.
    (client as unknown as { _sock?: { setNoDelay?: (noDelay?: boolean) => void } })._sock?.setNoDelay?.(true);
    client.on('error', err => {
      options.onSessionError?.(`conn:${remoteIp}`, err);
    });

    const nowMs = clock.now().getTime();
    const cutoffMs = nowMs - RATE_LIMIT_WINDOW_MS;
    const existingTimestamps = connectionTimestampsByIp.get(remoteIp);
    const recentTimestamps = existingTimestamps ? pruneTimestamps(existingTimestamps, cutoffMs) : [];
    if (recentTimestamps.length === 0) {
      connectionTimestampsByIp.delete(remoteIp);
    } else {
      connectionTimestampsByIp.set(remoteIp, recentTimestamps);
    }

    rateSweepCounter += 1;
    if (rateSweepCounter >= RATE_LIMIT_SWEEP_INTERVAL) {
      rateSweepCounter = 0;
      for (const [ip, timestamps] of connectionTimestampsByIp.entries()) {
        const kept = pruneTimestamps(timestamps, cutoffMs);
        if (kept.length === 0) {
          connectionTimestampsByIp.delete(ip);
        } else if (kept.length !== timestamps.length) {
          connectionTimestampsByIp.set(ip, kept);
        }
      }
    }

    if (recentTimestamps.length >= connectionRateLimitPerMinute) {
      rejectedRateLimit += 1;
      notifyRejected(
        {
          reason: 'rate_limit',
          remoteIp,
          activeSessions: sessionCleanups.size,
          ipSessions: sessionsPerIp.get(remoteIp) ?? 0,
        },
        `conn:${remoteIp}`,
      );
      terminateRejectedClient(client);
      return;
    }

    recentTimestamps.push(nowMs);
    connectionTimestampsByIp.set(remoteIp, recentTimestamps);

    client.on('authentication', ctx => {
      // Terminal-World handles guest/login/signup/recovery inside the TUI AuthGateScreen.
      ctx.accept();
    });

    client.on('session', acceptSession => {
      const session: Session = acceptSession();
      const sessionId = `ssh-${++nextSessionSeq}`;
      let pty: Pick<PseudoTtyInfo, 'cols' | 'rows' | 'term'> = {
        cols: 80,
        rows: 24,
        term: 'xterm-256color',
      };
      let stdoutAdapter: SshPtyStdout | null = null;

      session.on('error', (err: unknown) => {
        options.onSessionError?.(sessionId, err);
      });

      session.on('pty', (acceptPty, _rejectPty, ptyInfo) => {
        pty = {
          cols: ptyInfo.cols > 0 ? ptyInfo.cols : 80,
          rows: ptyInfo.rows > 0 ? ptyInfo.rows : 24,
          term: ptyInfo.term || 'xterm-256color',
        };
        acceptPty?.();
      });

      session.on('window-change', (acceptWin, _rejectWin, winInfo) => {
        const nextCols = winInfo.cols > 0 ? winInfo.cols : pty.cols;
        const nextRows = winInfo.rows > 0 ? winInfo.rows : pty.rows;
        pty.cols = nextCols;
        pty.rows = nextRows;
        if (stdoutAdapter) {
          stdoutAdapter.columns = nextCols;
          stdoutAdapter.rows = nextRows;
          stdoutAdapter.emit('resize');
        }
        acceptWin?.();
      });

      session.on('shell', acceptShell => {
        const totalSessions = sessionCleanups.size;
        const ipSessions = sessionsPerIp.get(remoteIp) ?? 0;
        let rejectionReason: SshRejectionReason | null = null;
        if (totalSessions >= maxConcurrentSessions) {
          rejectionReason = 'max_sessions';
          rejectedMaxSessions += 1;
        } else if (ipSessions >= maxSessionsPerIp) {
          rejectionReason = 'max_sessions_per_ip';
          rejectedMaxSessionsPerIp += 1;
        }

        if (rejectionReason) {
          notifyRejected(
            {
              reason: rejectionReason,
              remoteIp,
              activeSessions: totalSessions,
              ipSessions,
            },
            sessionId,
          );
          const rejectedChannel = acceptShell();
          try {
            if (rejectedChannel.writable) {
              rejectedChannel.write('현재 접속 가능 세션 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.\r\n');
            }
            rejectedChannel.exit?.(1);
            rejectedChannel.end();
          } catch {
            // ignore channel close errors during rejection
          }
          terminateRejectedClient(client);
          return;
        }

        const channel = acceptShell();
        const stdout = createPtyStdout(channel, pty.cols, pty.rows);
        stdoutAdapter = stdout;
        const rawSource = createPtyInputSource();

        let cleaned = false;
        let inkInstance: InkInstance | null = null;
        let terminalInput: ReturnType<typeof createTerminalInput> | null = null;
        let activePresenceSessionId: string | null = null;

        const cleanup = () => {
          if (cleaned) return;
          cleaned = true;
          sessionCleanups.delete(cleanup);
          const remaining = (sessionsPerIp.get(remoteIp) ?? 0) - 1;
          if (remaining > 0) {
            sessionsPerIp.set(remoteIp, remaining);
          } else {
            sessionsPerIp.delete(remoteIp);
          }
          client.removeListener('close', cleanup);
          if (activePresenceSessionId && options.worldAppProps?.presenceService) {
            const sid = activePresenceSessionId;
            activePresenceSessionId = null;
            try {
              options.worldAppProps.presenceService.closeSession(sid, {
                mode: 'disconnect',
                reason: 'ssh_disconnect',
              });
            } catch {
              // ignore if already closed
            }
          }
          try {
            inkInstance?.unmount();
          } catch (err) {
            options.onSessionError?.(sessionId, err);
          }
          try {
            terminalInput?.dispose();
          } catch {
            // ignore disposal errors
          }
          try {
            rawSource.destroy();
          } catch {
            // ignore
          }
          try {
            if (!channel.destroyed) {
              channel.exit?.(0);
              channel.end();
            }
          } catch {
            // ignore
          }
          try {
            stdout.destroy();
          } catch {
            // ignore
          }
        };

        sessionCleanups.add(cleanup);
        sessionsPerIp.set(remoteIp, ipSessions + 1);
        client.once('close', cleanup);

        channel.on('error', (err: unknown) => {
          options.onSessionError?.(sessionId, err);
          cleanup();
        });
        channel.once('close', cleanup);
        channel.once('end', () => {
          rawSource.end();
        });
        channel.on('data', (chunk: Buffer | string) => {
          if (!cleaned && rawSource.writable) {
            rawSource.write(chunk);
          }
        });

        const mouseEnabled = options.mouse ?? true;
        terminalInput = createTerminalInput(rawSource, {
          mouse: mouseEnabled,
          onEnd: cleanup,
          onError: err => {
            options.onSessionError?.(sessionId, err);
            cleanup();
          },
        });

        const stderr = new PassThrough();
        stderr.resume();

        const renderTree = () => {
          const inner = options.renderSession
            ? options.renderSession({
                sessionId,
                remoteIp,
                onExit: cleanup,
                stdout,
              })
            : createElement(
                TuiMouseRoot,
                {
                  input: terminalInput!.mouse,
                  enabled: mouseEnabled,
                },
                createElement(WorldApp, {
                  authService: options.authService,
                  profileService: options.profileService,
                  guestbookService: options.guestbookService,
                  ...options.worldAppProps,
                  onSessionOpened: (sid: string | null) => {
                    activePresenceSessionId = sid;
                    options.worldAppProps?.onSessionOpened?.(sid);
                  },
                  onExit: cleanup,
                }),
              );

          return createElement(
            SessionErrorBoundary,
            {
              sessionId,
              onError: err => options.onSessionError?.(sessionId, err),
              onExit: cleanup,
              children: inner,
            },
          );
        };

        try {
          inkInstance = render(renderTree(), {
            stdin: terminalInput.stdin as unknown as NodeJS.ReadStream,
            stdout: stdout as unknown as NodeJS.WriteStream,
            stderr: stderr as unknown as NodeJS.WriteStream,
            interactive: true,
            alternateScreen: true,
            incrementalRendering: true,
            maxFps: 60,
            exitOnCtrlC: false,
            patchConsole: false,
          });
        } catch (err) {
          options.onSessionError?.(sessionId, err);
          try {
            if (channel.writable) {
              channel.write('세션 초기화에 실패했습니다.\r\n');
            }
          } catch {
            // ignore
          }
          cleanup();
        }
      });
    });

    client.once('close', () => {
      // channel close handlers handle per-session cleanup
    });
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(requestedPort, host);
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;

  return {
    server,
    host,
    port: actualPort,
    hostKeyPath: keyPath,
    activeSessions: () => sessionCleanups.size,
    activeSessionsByIp: (ip: string) => sessionsPerIp.get(ip || 'unknown') ?? 0,
    stats: () => ({
      activeSessions: sessionCleanups.size,
      rejectedRateLimit,
      rejectedMaxSessions,
      rejectedMaxSessionsPerIp,
    }),
    close: async () => {
      for (const cleanup of Array.from(sessionCleanups)) {
        cleanup();
      }
      connectionTimestampsByIp.clear();
      sessionsPerIp.clear();
      await new Promise<void>(resolve => {
        server.close(() => resolve());
      });
    },
  };
}
