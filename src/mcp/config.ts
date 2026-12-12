import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_BRIDGE_URL } from '../cli-cmd/client.js';

export type McpConfigFormat = 'codex' | 'codex-toml' | 'claude-json';

export interface McpConfigOptions {
  format?: McpConfigFormat;
  name?: string;
  serverUrl?: string;
  credentialsPath?: string;
  http?: boolean;
  mcpUrl?: string;
  bearerTokenEnvVar?: string;
  cliEntryPath?: string;
  nodePath?: string;
}

export const DEFAULT_MCP_HTTP_URL = 'http://127.0.0.1:4311/mcp';

function resolveDefaultCliEntryPath(): string {
  const thisFile = fileURLToPath(import.meta.url);
  // src/mcp/config.ts or dist/mcp/config.js -> ../cli.js
  return resolve(dirname(thisFile), '..', 'cli.js');
}

function shellQuote(arg: string): string {
  if (/^[a-zA-Z0-9_./:@=-]+$/.test(arg)) {
    return arg;
  }
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

export function formatMcpConfig(options: McpConfigOptions = {}): string {
  const format: McpConfigFormat = options.format ?? 'codex';
  const name = options.name?.trim() || 'terminal-world';
  const serverUrl = options.serverUrl?.trim() || DEFAULT_BRIDGE_URL;
  const credentialsPath = options.credentialsPath?.trim();
  const mcpUrl = options.mcpUrl?.trim() || DEFAULT_MCP_HTTP_URL;
  const bearerTokenEnvVar = options.bearerTokenEnvVar?.trim();
  const cliEntryPath = options.cliEntryPath?.trim() || resolveDefaultCliEntryPath();
  const nodePath = options.nodePath?.trim() || 'node';

  const stdioArgs = [cliEntryPath, 'mcp', '--server', serverUrl];
  if (credentialsPath) {
    stdioArgs.push('--credentials', credentialsPath);
  }

  if (format === 'codex') {
    if (options.http) {
      const parts = ['codex', 'mcp', 'add', shellQuote(name), '--url', shellQuote(mcpUrl)];
      if (bearerTokenEnvVar) {
        parts.push('--bearer-token-env-var', shellQuote(bearerTokenEnvVar));
      }
      return `${parts.join(' ')}\n`;
    }
    const parts = [
      'codex',
      'mcp',
      'add',
      shellQuote(name),
      '--',
      shellQuote(nodePath),
      ...stdioArgs.map(shellQuote),
    ];
    return `${parts.join(' ')}\n`;
  }

  if (format === 'codex-toml') {
    if (options.http) {
      const lines = [
        `[mcp_servers.${name}]`,
        `url = ${tomlString(mcpUrl)}`,
      ];
      if (bearerTokenEnvVar) {
        lines.push(`bearer_token_env_var = ${tomlString(bearerTokenEnvVar)}`);
      }
      return `${lines.join('\n')}\n`;
    }
    const argsToml = stdioArgs.map(tomlString).join(', ');
    const lines = [
      `[mcp_servers.${name}]`,
      `command = ${tomlString(nodePath)}`,
      `args = [${argsToml}]`,
    ];
    return `${lines.join('\n')}\n`;
  }

  if (format === 'claude-json') {
    const entry = options.http
      ? {
          url: mcpUrl,
          ...(bearerTokenEnvVar ? { headers: { Authorization: `Bearer \${${bearerTokenEnvVar}}` } } : {}),
        }
      : {
          command: nodePath,
          args: stdioArgs,
        };
    return `${JSON.stringify({ mcpServers: { [name]: entry } }, null, 2)}\n`;
  }

  throw new Error(`지원하지 않는 MCP 설정 포맷입니다: ${String(format)} (codex | codex-toml | claude-json)`);
}

export function buildMcpHelpText(): string {
  return [
    'Terminal-World MCP 서버 (stdio 기본 / Streamable HTTP 지원)',
    '',
    '사용법:',
    '  terminal-world mcp [--server <url>] [--credentials <path>]',
    '  terminal-world mcp config [--format codex|codex-toml|claude-json] [--name <name>]',
    '                            [--server <url>] [--credentials <path>] [--node-path <path>]',
    '                            [--http] [--mcp-url <url>] [--bearer-token-env-var <ENV>]',
    '',
    '옵션:',
    `  --server <url>                 로컬 브릿지 주소 (기본 ${DEFAULT_BRIDGE_URL})`,
    '  --credentials <path>           자격 파일 경로 (기본 ~/.config/terminal-world/credentials.json)',
    '  --format <fmt>                 config 출력 포맷: codex | codex-toml | claude-json (기본 codex)',
    '  --node-path <path>             stdio 설정에 사용할 Node.js 실행 파일 경로 (기본 node)',
    '  --http                         Streamable HTTP(--mcp-http) 기준 설정 출력',
    `  --mcp-url <url>                Streamable HTTP 엔드포인트 (기본 ${DEFAULT_MCP_HTTP_URL})`,
    '  --bearer-token-env-var <ENV>   HTTP Authorization Bearer 토큰 환경변수명',
    '',
    'Codex 빠른 연결 예시:',
    '  1) 서버 기동: terminal-world serve --bridge-port 4310',
    '  2) 등록 명령 확인: terminal-world mcp config --format codex',
    '  3) Codex에서 auth_start_approval -> CLI auth approve <CODE> -> auth_complete_approval',
    '',
  ].join('\n');
}
