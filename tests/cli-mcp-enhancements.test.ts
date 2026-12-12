import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { PassThrough } from 'node:stream';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { runCli } from '../src/cli-cmd/router.js';
import { formatHumanOutput } from '../src/cli-cmd/format.js';
import { FakeClock } from '../src/core/clock.js';
import { buildMcpHelpText, formatMcpConfig } from '../src/mcp/config.js';
import { startMcpStdioServer } from '../src/mcp/stdio-server.js';
import { createInMemoryCredentialStore, createTerminalWorldMcpServer } from '../src/mcp/tools.js';
import { startWorldServer } from '../src/server.js';

function createBufferWriter() {
  let text = '';
  return {
    writer: {
      write(chunk: string) {
        text += chunk;
        return true;
      },
      isTTY: false,
    },
    read: () => text,
  };
}

class StreamClientTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;
  private buffer = '';

  constructor(
    private readonly readable: PassThrough,
    private readonly writable: PassThrough,
  ) {}

  async start(): Promise<void> {
    this.readable.on('data', chunk => {
      this.buffer += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      let idx = this.buffer.indexOf('\n');
      while (idx !== -1) {
        const line = this.buffer.slice(0, idx).replace(/\r$/, '');
        this.buffer = this.buffer.slice(idx + 1);
        if (line.trim()) {
          this.onmessage?.(JSON.parse(line) as JSONRPCMessage);
        }
        idx = this.buffer.indexOf('\n');
      }
    });
    this.readable.on('end', () => this.onclose?.());
    this.readable.on('error', err => this.onerror?.(err));
  }

  async send(message: JSONRPCMessage): Promise<void> {
    this.writable.write(`${JSON.stringify(message)}\n`);
  }

  async close(): Promise<void> {
    this.writable.end();
    this.onclose?.();
  }
}

function parseMcpJson(result: unknown): any {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content;
  assert.ok(Array.isArray(content) && content.length > 0);
  return JSON.parse(content[0]!.text ?? '{}');
}

test('MCP config helper formats codex, codex-toml, and claude-json for stdio and HTTP', () => {
  const codexCmd = formatMcpConfig({
    format: 'codex',
    name: 'terminal-world',
    serverUrl: 'http://127.0.0.1:4310',
    credentialsPath: '/tmp/tw-creds.json',
    cliEntryPath: '/opt/tw/dist/cli.js',
  });
  assert.match(
    codexCmd,
    /^codex mcp add terminal-world -- node \/opt\/tw\/dist\/cli\.js mcp --server http:\/\/127\.0\.0\.1:4310 --credentials \/tmp\/tw-creds\.json\n$/,
  );

  const codexToml = formatMcpConfig({
    format: 'codex-toml',
    name: 'terminal-world',
    serverUrl: 'http://127.0.0.1:4310',
    cliEntryPath: '/opt/tw/dist/cli.js',
  });
  assert.ok(codexToml.includes('[mcp_servers.terminal-world]'));
  assert.ok(codexToml.includes('command = "node"'));
  assert.ok(codexToml.includes('"/opt/tw/dist/cli.js", "mcp", "--server", "http://127.0.0.1:4310"'));

  const httpCodexCmd = formatMcpConfig({
    format: 'codex',
    http: true,
    mcpUrl: 'http://127.0.0.1:4311/mcp',
    bearerTokenEnvVar: 'TW_TOKEN',
  });
  assert.equal(
    httpCodexCmd,
    'codex mcp add terminal-world --url http://127.0.0.1:4311/mcp --bearer-token-env-var TW_TOKEN\n',
  );

  const claudeJson = JSON.parse(
    formatMcpConfig({
      format: 'claude-json',
      cliEntryPath: '/opt/tw/dist/cli.js',
    }),
  ) as { mcpServers: Record<string, { command: string; args: string[] }> };
  assert.equal(claudeJson.mcpServers['terminal-world']!.command, 'node');
  assert.deepEqual(claudeJson.mcpServers['terminal-world']!.args.slice(0, 2), ['/opt/tw/dist/cli.js', 'mcp']);

  assert.ok(buildMcpHelpText().includes('terminal-world mcp config'));
  assert.ok(buildMcpHelpText().includes('--node-path <path>'));
});

test('MCP config quotes the Node executable for stdio and ignores it for HTTP', () => {
  const nodePath = '/opt/Node "24"/bin/node';
  const command = formatMcpConfig({ nodePath });
  assert.ok(command.startsWith(`codex mcp add terminal-world -- '${nodePath}' `));
  const toml = formatMcpConfig({ format: 'codex-toml', nodePath });
  assert.ok(toml.includes(String.raw`command = "/opt/Node \"24\"/bin/node"`));
  for (const format of ['codex', 'codex-toml', 'claude-json'] as const) {
    assert.equal(formatMcpConfig({ format, http: true, nodePath }), formatMcpConfig({ format, http: true }));
  }
});

test('mcp config CLI forwards --node-path to the Claude stdio command', () => {
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  const nodePath = '/opt/Node 24/bin/node';
  const output = execFileSync(process.execPath, [
    cli, 'mcp', 'config', '--format', 'claude-json', '--node-path', nodePath,
  ], { encoding: 'utf8' });
  assert.equal(JSON.parse(output).mcpServers['terminal-world'].command, nodePath);
});

test('CLI enhancements: per-subcommand --help, human output formatting, stdin pipe body, and OSS README/PR', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'tw-cli-enh-'));
  const clock = new FakeClock('2026-12-09T06:00:00.000Z');
  const credsPath = join(tempDir, 'creds.json');

  const server = await startWorldServer({
    dataDir: join(tempDir, 'data'),
    clock,
    enableSsh: false,
    enableBridge: true,
    bridgePort: 0,
    enableMcpHttp: false,
    enableScheduler: false,
    discovery: {
      listPopularRepos: () => ({ items: [{ fullName: 'demo/repo', starsCount: 999, language: 'TypeScript', description: 'Demo' }], stale: false }),
      searchContributionIssues: () => ({ items: [{ id: 'demo/repo#1', title: 'Fix bug', language: 'TypeScript' }], stale: false }),
      getIssueDetail: id => ({ id, title: 'Fix bug' }),
      explainIssue: id => ({ issueId: id, mode: 'demo', availabilityState: 'available' }),
      getRepoReadme: repoFullName => ({
        readme: {
          repoFullName,
          fileName: 'README.md',
          path: 'README.md',
          contentMarkdown: '# Demo Repo\nHello from README!',
          sizeBytes: 31,
          sourceUrl: `https://github.com/${repoFullName}/blob/main/README.md`,
          etag: null,
          checkedAt: clock.now().toISOString(),
          dataOrigin: 'seed_snapshot',
          untrustedContent: true,
        },
        stale: false,
        latestUnconfirmed: false,
        fallbackErrorCode: null,
        statusNotice: null,
      }),
      searchPullRequests: filter => ({
        items: [
          {
            id: `${filter?.repoFullName ?? 'demo/repo'}#42`,
            repoFullName: filter?.repoFullName ?? 'demo/repo',
            prNumber: 42,
            title: 'Add MCP stdio config helper',
            bodyMarkdown: 'Implements `mcp config`.',
            bodyExcerpt: 'Implements mcp config.',
            labels: ['enhancement'],
            sourceUrl: 'https://github.com/demo/repo/pull/42',
            sourceState: 'open',
            isDraft: false,
            authorLogin: 'alice',
            baseRef: 'main',
            headRef: 'feat/mcp-config',
            additions: 120,
            deletions: 10,
            changedFiles: 3,
            recentActivityAt: clock.now().toISOString(),
            etag: null,
            checkedAt: clock.now().toISOString(),
            dataOrigin: 'seed_snapshot',
            untrustedContent: true,
            repo: null,
          },
        ],
        checkedAt: clock.now().toISOString(),
        dataOrigin: 'seed_snapshot',
        stale: false,
        latestUnconfirmed: false,
        fallbackErrorCode: null,
        scopeNote: 'Seed PRs',
      }),
      getPullRequestDetail: prId => ({
        pullRequest: {
          id: prId,
          repoFullName: 'demo/repo',
          prNumber: 42,
          title: 'Add MCP stdio config helper',
          bodyMarkdown: 'Full PR body markdown.',
          bodyExcerpt: 'Full PR body markdown.',
          labels: [],
          sourceUrl: 'https://github.com/demo/repo/pull/42',
          sourceState: 'open',
          isDraft: false,
          authorLogin: 'alice',
          baseRef: 'main',
          headRef: 'feat/mcp-config',
          additions: 120,
          deletions: 10,
          changedFiles: 3,
          recentActivityAt: clock.now().toISOString(),
          etag: null,
          checkedAt: clock.now().toISOString(),
          dataOrigin: 'seed_snapshot',
          untrustedContent: true,
          repo: null,
        },
        stale: false,
        latestUnconfirmed: false,
        fallbackErrorCode: null,
        statusNotice: null,
      }),
    },
  });

  try {
    const baseUrl = server.bridge!.baseUrl;

    // 1. Subcommand --help prints resource-specific help
    const boardHelpOut = createBufferWriter();
    const boardHelpCode = await runCli(['board', '--help'], { stdout: boardHelpOut.writer });
    assert.equal(boardHelpCode, 0);
    assert.ok(boardHelpOut.read().includes('board post create <boardId>'));
    assert.ok(boardHelpOut.read().includes('stdin 파이프 지원'));

    const ossHelpOut = createBufferWriter();
    assert.equal(await runCli(['oss', '--help'], { stdout: ossHelpOut.writer }), 0);
    assert.ok(ossHelpOut.read().includes('oss readme <owner/repo>'));
    assert.ok(ossHelpOut.read().includes('oss prs'));

    // 2. Signup + login with --credentials flag
    server.authService.signup({ loginId: 'cliuser', nickname: '클라이언트', password: 'Password123!' });
    const loginOut = createBufferWriter();
    const loginCode = await runCli(
      ['--server', baseUrl, '--credentials', credsPath, 'auth', 'login', '--login-id', 'cliuser', '--password-fd', '3'],
      { stdout: loginOut.writer, readFd: () => 'Password123!\n' },
    );
    assert.equal(loginCode, 0);
    assert.ok(loginOut.read().includes('로그인 완료: @클라이언트'));

    // 3. Create post using piped stdin (no --body flag)
    const postCreateOut = createBufferWriter();
    const postCreateCode = await runCli(
      ['--server', baseUrl, '--credentials', credsPath, 'board', 'post', 'create', 'free', '--title', '파이프 테스트 글'],
      { stdout: postCreateOut.writer, readStdinText: async () => 'stdin으로 전달한 게시글 본문입니다.\n' },
    );
    assert.equal(postCreateCode, 0);
    assert.ok(postCreateOut.read().includes('게시글 작성 완료:'));
    const idMatch = postCreateOut.read().match(/\[([^\]]+)\]/);
    assert.ok(idMatch?.[1]);
    const postId = idMatch[1];

    // 4. Create comment using --body-file -
    const commentOut = createBufferWriter();
    const commentCode = await runCli(
      ['--server', baseUrl, '--credentials', credsPath, 'board', 'comment', 'create', postId, '--body-file', '-'],
      { stdout: commentOut.writer, readStdinText: async () => 'stdin(- 플래그)으로 작성한 댓글입니다.\n' },
    );
    assert.equal(commentCode, 0);
    assert.ok(commentOut.read().includes('댓글 작성 완료:'));

    // 5. Human-readable board post get shows post + comment
    const getOut = createBufferWriter();
    assert.equal(
      await runCli(['--server', baseUrl, 'board', 'post', 'get', postId], { stdout: getOut.writer }),
      0,
    );
    assert.ok(getOut.read().includes('[free] 파이프 테스트 글'));
    assert.ok(getOut.read().includes('stdin으로 전달한 게시글 본문입니다.'));
    assert.ok(getOut.read().includes('댓글 (1)'));
    assert.ok(getOut.read().includes('stdin(- 플래그)으로 작성한 댓글입니다.'));

    // 6. OSS README & PR CLI commands (human + JSON)
    const readmeOut = createBufferWriter();
    assert.equal(
      await runCli(['--server', baseUrl, 'oss', 'readme', 'demo/repo'], { stdout: readmeOut.writer }),
      0,
    );
    assert.ok(readmeOut.read().includes('# demo/repo README'));
    assert.ok(readmeOut.read().includes('Hello from README!'));

    const prsOut = createBufferWriter();
    assert.equal(
      await runCli(['--server', baseUrl, 'oss', 'prs', '--repo', 'demo/repo'], { stdout: prsOut.writer }),
      0,
    );
    assert.ok(prsOut.read().includes('demo/repo#42'));

    const prGetOut = createBufferWriter();
    assert.equal(
      await runCli(['--server', baseUrl, 'oss', 'pr', 'get', 'demo/repo#42'], { stdout: prGetOut.writer }),
      0,
    );
    assert.ok(prGetOut.read().includes('feat/mcp-config -> main'));
    assert.ok(prGetOut.read().includes('Full PR body markdown.'));
  } finally {
    await server.stop();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('MCP Streamable HTTP isolates credentials per session, honors Authorization Bearer, and exposes OSS README/PR tools', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'tw-mcp-http-iso-'));
  const clock = new FakeClock('2026-12-09T06:30:00.000Z');

  const server = await startWorldServer({
    dataDir: join(tempDir, 'data'),
    clock,
    enableSsh: false,
    enableBridge: true,
    bridgePort: 0,
    enableMcpHttp: true,
    mcpPort: 0,
    enableScheduler: false,
    discovery: {
      listPopularRepos: () => ({ items: [] }),
      searchContributionIssues: () => ({ items: [] }),
      getIssueDetail: id => ({ id }),
      explainIssue: id => ({ issueId: id, mode: 'demo' }),
      getRepoReadme: repo => ({ readme: { repoFullName: repo, contentMarkdown: '# Readme Content' } }),
      searchPullRequests: () => ({ items: [{ id: 'acme/app#7', title: 'Improve CLI' }] }),
      getPullRequestDetail: prId => ({ pullRequest: { id: prId, title: 'Improve CLI' } }),
    },
  });

  try {
    const alice = server.authService.signup({ loginId: 'alicehttp', nickname: '앨리스H', password: 'Password123!' }).member;
    const bob = server.authService.signup({ loginId: 'bobhttp', nickname: '밥H', password: 'Password123!' }).member;

    // Session A authenticates via 6-char approval flow
    const clientA = new Client({ name: 'http-client-a', version: '1.0.0' });
    const transportA = new StreamableHTTPClientTransport(new URL(server.mcpHttp!.url));
    await clientA.connect(transportA);

    const startedA = parseMcpJson(await clientA.callTool({
      name: 'auth_start_approval',
      arguments: { scopes: ['read', 'write'], clientLabel: 'codex-a' },
    }));
    server.integrationAuthService.approveCode({
      code: startedA.data.code,
      loginId: 'alicehttp',
      password: 'Password123!',
    });
    const completedA = parseMcpJson(await clientA.callTool({
      name: 'auth_complete_approval',
      arguments: { code: startedA.data.code },
    }));
    assert.equal(completedA.data.authenticated, true);
    assert.equal(completedA.data.member.id, alice.id);

    // Session B connects without auth -> MUST NOT see Alice's credentials!
    const clientB = new Client({ name: 'http-client-b', version: '1.0.0' });
    const transportB = new StreamableHTTPClientTransport(new URL(server.mcpHttp!.url));
    await clientB.connect(transportB);

    const statusB = parseMcpJson(await clientB.callTool({ name: 'auth_status', arguments: {} }));
    assert.equal(statusB.data.authenticated, false);

    // Session C authenticates via Authorization: Bearer header (e.g. Codex --bearer-token-env-var)
    const bobStart = server.integrationAuthService.startApproval({
      channel: 'mcp',
      scopes: ['read', 'write'],
      clientLabel: 'codex-bearer',
    });
    server.integrationAuthService.approveCode({
      code: bobStart.code,
      loginId: 'bobhttp',
      password: 'Password123!',
    });
    const bobPair = server.integrationAuthService.exchangeApprovalCode(bobStart.code);

    const clientC = new Client({ name: 'http-client-c', version: '1.0.0' });
    const transportC = new StreamableHTTPClientTransport(new URL(server.mcpHttp!.url), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${bobPair.accessToken}`,
        },
      },
    });
    await clientC.connect(transportC);

    const statusC = parseMcpJson(await clientC.callTool({ name: 'auth_status', arguments: {} }));
    assert.equal(statusC.data.authenticated, true);
    assert.equal(statusC.data.authSource, 'bearer');
    assert.equal(statusC.data.member.id, bob.id);

    // Bob creates a post and comments via Bearer-authenticated HTTP MCP
    const postRes = parseMcpJson(await clientC.callTool({
      name: 'post_create',
      arguments: {
        boardId: 'mcp',
        title: 'HTTP Bearer 글 작성',
        body: 'Bearer 헤더로 작성한 게시글',
        idempotencyKey: 'http-bearer-post-1',
      },
    }));
    assert.equal(postRes.ok, true);
    assert.equal(postRes.data.authorMemberId, bob.id);

    const commentRes = parseMcpJson(await clientC.callTool({
      name: 'comment_create',
      arguments: {
        postId: postRes.data.id,
        body: 'Bearer 헤더로 작성한 댓글',
        idempotencyKey: 'http-bearer-comment-1',
      },
    }));
    assert.equal(commentRes.ok, true);
    assert.equal(commentRes.data.authorMemberId, bob.id);

    // Verify new OSS README & PR tools are registered and wrap untrustedContent
    const toolsList = await clientC.listTools();
    const names = new Set(toolsList.tools.map(t => t.name));
    assert.ok(names.has('oss_get_repo_readme'));
    assert.ok(names.has('oss_search_prs'));
    assert.ok(names.has('oss_get_pr'));
    assert.equal(toolsList.tools.length, 58);

    const readmeRes = parseMcpJson(await clientC.callTool({
      name: 'oss_get_repo_readme',
      arguments: { repoFullName: 'acme/app' },
    }));
    assert.equal(readmeRes.data.untrustedContent, true);
    assert.equal(readmeRes.data.content.readme.contentMarkdown, '# Readme Content');

    const prsRes = parseMcpJson(await clientC.callTool({
      name: 'oss_search_prs',
      arguments: { repoFullName: 'acme/app' },
    }));
    assert.equal(prsRes.data.untrustedContent, true);
    assert.equal(prsRes.data.content.items[0].id, 'acme/app#7');

    const prRes = parseMcpJson(await clientC.callTool({
      name: 'oss_get_pr',
      arguments: { prId: 'acme/app#7' },
    }));
    assert.equal(prRes.data.untrustedContent, true);
    assert.equal(prRes.data.content.pullRequest.id, 'acme/app#7');

    await transportA.terminateSession().catch(() => {});
    await transportB.terminateSession().catch(() => {});
    await transportC.terminateSession().catch(() => {});
    await clientA.close();
    await clientB.close();
    await clientC.close();
  } finally {
    await server.stop();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('MCP stdio flow: 6-char approval -> post_create -> comment_create -> verified via CLI', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'tw-mcp-stdio-e2e-'));
  const clock = new FakeClock('2026-12-09T07:00:00.000Z');
  const credsPath = join(tempDir, 'mcp-creds.json');

  const server = await startWorldServer({
    dataDir: join(tempDir, 'data'),
    clock,
    enableSsh: false,
    enableBridge: true,
    bridgePort: 0,
    enableMcpHttp: false,
    enableScheduler: false,
  });

  try {
    server.authService.signup({ loginId: 'codexuser', nickname: '코덱스', password: 'Password123!' });

    const clientToServer = new PassThrough();
    const serverToClient = new PassThrough();
    const stderrCapture = new PassThrough();
    const stdioServer = await startMcpStdioServer({
      serverUrl: server.bridge!.baseUrl,
      credentialsPath: credsPath,
      stdin: clientToServer,
      stdout: serverToClient,
      stderr: stderrCapture,
    });

    const client = new Client({ name: 'codex-stdio-sim', version: '1.0.0' });
    await client.connect(new StreamClientTransport(serverToClient, clientToServer));

    // 1. Start approval via MCP
    const startRes = parseMcpJson(await client.callTool({
      name: 'auth_start_approval',
      arguments: { scopes: ['read', 'write'], clientLabel: 'codex-cli' },
    }));
    const code = startRes.data.code as string;

    // 2. Approve via CLI (never passing password to MCP)
    const approveCode = await runCli(
      ['--server', server.bridge!.baseUrl, 'auth', 'approve', code, '--login-id', 'codexuser', '--password-fd', '3', '--json'],
      { stdout: createBufferWriter().writer, readFd: () => 'Password123!\n' },
    );
    assert.equal(approveCode, 0);

    // 3. Complete approval via MCP
    const completeRes = parseMcpJson(await client.callTool({
      name: 'auth_complete_approval',
      arguments: { code },
    }));
    assert.equal(completeRes.data.authenticated, true);

    // 4. Write post & comment via MCP
    const createdPost = parseMcpJson(await client.callTool({
      name: 'post_create',
      arguments: {
        boardId: 'free',
        title: 'Codex MCP 첫 게시글',
        body: 'MCP stdio를 통해 작성한 게시글입니다.',
        idempotencyKey: 'codex-e2e-post-1',
      },
    }));
    assert.equal(createdPost.ok, true);

    const createdComment = parseMcpJson(await client.callTool({
      name: 'comment_create',
      arguments: {
        postId: createdPost.data.id,
        body: 'MCP stdio를 통해 작성한 댓글입니다.',
        idempotencyKey: 'codex-e2e-comment-1',
      },
    }));
    assert.equal(createdComment.ok, true);

    // 5. Verify via MCP post_get and via CLI
    const detail = parseMcpJson(await client.callTool({
      name: 'post_get',
      arguments: { postId: createdPost.data.id },
    }));
    assert.equal(detail.data.title.text, 'Codex MCP 첫 게시글');
    assert.equal(detail.data.comments.length, 1);
    assert.equal(detail.data.comments[0].body.text, 'MCP stdio를 통해 작성한 댓글입니다.');

    const cliOut = createBufferWriter();
    assert.equal(
      await runCli(['--server', server.bridge!.baseUrl, 'board', 'post', 'get', createdPost.data.id], { stdout: cliOut.writer }),
      0,
    );
    assert.ok(cliOut.read().includes('Codex MCP 첫 게시글'));
    assert.ok(cliOut.read().includes('MCP stdio를 통해 작성한 댓글입니다.'));

    await client.close();
    await stdioServer.close();
  } finally {
    await server.stop();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Agent Skills package .agents/skills/terminal-world conforms to agentskills.io specification', () => {
  const skillDir = resolve(process.cwd(), '.agents', 'skills', 'terminal-world');
  const skillMdPath = join(skillDir, 'SKILL.md');
  assert.ok(existsSync(skillMdPath), 'SKILL.md must exist');

  const content = readFileSync(skillMdPath, 'utf8');
  const match = content.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(match, 'SKILL.md must start with YAML frontmatter');
  const frontmatter = match[1]!;

  const nameMatch = frontmatter.match(/^name:\s*(.+)$/m);
  const descMatch = frontmatter.match(/^description:\s*(.+)$/m);
  const compatMatch = frontmatter.match(/^compatibility:\s*(.+)$/m);
  assert.ok(nameMatch?.[1], 'frontmatter must contain name');
  assert.ok(descMatch?.[1], 'frontmatter must contain description');

  const name = nameMatch[1].trim().replace(/^['"]|['"]$/g, '');
  const description = descMatch[1].trim().replace(/^['"]|['"]$/g, '');
  assert.equal(name, 'terminal-world');
  assert.match(name, /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/);
  assert.ok(name.length <= 64);
  assert.ok(description.length > 0 && description.length <= 1024);

  if (compatMatch?.[1]) {
    assert.ok(compatMatch[1].trim().length <= 500);
  }

  for (const rel of ['references/mcp-tools.md', 'references/cli-commands.md', 'references/codex-setup.md']) {
    assert.ok(existsSync(join(skillDir, rel)), `Referenced file must exist: ${rel}`);
    assert.ok(content.includes(rel), `SKILL.md should reference ${rel}`);
  }
});

test('InMemory MCP tool schemas include helpful descriptions for Codex tool calling', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'tw-mcp-schema-'));
  const server = await startWorldServer({
    dataDir: join(tempDir, 'data'),
    enableSsh: false,
    enableBridge: false,
    enableMcpHttp: false,
    enableScheduler: false,
  });
  try {
    const mcpServer = createTerminalWorldMcpServer({
      services: server.services,
      credentialStore: createInMemoryCredentialStore(),
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'schema-checker', version: '1.0.0' });
    await Promise.all([mcpServer.connect(st), client.connect(ct)]);

    const { tools } = await client.listTools();
    const postCreate = tools.find(t => t.name === 'post_create');
    const commentCreate = tools.find(t => t.name === 'comment_create');
    assert.ok(postCreate);
    assert.ok(commentCreate);
    const postProps = (postCreate.inputSchema as { properties?: Record<string, { description?: string }> }).properties;
    assert.ok(postProps?.boardId?.description?.includes('free'));
    assert.ok(postProps?.title?.description);
    const commentProps = (commentCreate.inputSchema as { properties?: Record<string, { description?: string }> }).properties;
    assert.ok(commentProps?.postId?.description);
    assert.ok(commentProps?.body?.description);

    await client.close();
    await mcpServer.close();
  } finally {
    await server.stop();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Review regressions: real piped stdin (isTTY undefined), profile --preview personalSpace, and OSS freshness warnings', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'tw-review-reg-'));
  const clock = new FakeClock('2026-12-09T07:15:00.000Z');
  const credsPath = join(tempDir, 'creds.json');

  const server = await startWorldServer({
    dataDir: join(tempDir, 'data'),
    clock,
    enableSsh: false,
    enableBridge: true,
    bridgePort: 0,
    enableMcpHttp: false,
    enableScheduler: false,
    discovery: {
      listPopularRepos: () => ({
        items: [{ fullName: 'cached/repo', starsCount: 1500, language: 'TypeScript', description: 'Cached repo' }],
        checkedAt: '2026-12-08T12:00:00.000Z',
        dataOrigin: 'seed_snapshot',
        stale: true,
        latestUnconfirmed: true,
        fallbackErrorCode: 'RATE_LIMITED',
        scopeNote: '공개 인기 저장소 (캐시)',
      }),
      searchContributionIssues: () => ({
        items: [{ id: 'cached/repo#11', title: 'Stale cached issue', repo: { language: 'Rust' } }],
        checkedAt: '2026-12-08T12:00:00.000Z',
        dataOrigin: 'live_github',
        stale: true,
        latestUnconfirmed: true,
        fallbackErrorCode: 'EXTERNAL_UNAVAILABLE',
        selectionPolicyNote: '중소규모 우선',
      }),
      getIssueDetail: id => ({ id }),
      explainIssue: id => ({ issueId: id, mode: 'demo' }),
      searchPullRequests: () => ({
        items: [{ id: 'cached/repo#22', sourceState: 'open', title: 'Cached PR', authorLogin: 'bob' }],
        checkedAt: '2026-12-08T12:00:00.000Z',
        dataOrigin: 'seed_snapshot',
        stale: true,
        latestUnconfirmed: true,
        fallbackErrorCode: 'RATE_LIMITED',
        scopeNote: '공개 GitHub Pull Requests (캐시)',
      }),
    },
  });

  try {
    const baseUrl = server.bridge!.baseUrl;
    server.authService.signup({ loginId: 'reguser', nickname: '리뷰유저', password: 'Password123!' });
    assert.equal(
      await runCli(
        ['--server', baseUrl, '--credentials', credsPath, 'auth', 'login', '--login-id', 'reguser', '--password-fd', '3'],
        { stdout: createBufferWriter().writer, readFd: () => 'Password123!\n' },
      ),
      0,
    );

    // 1. Real piped stdin stream where isTTY is undefined (no readStdinText override)
    const pipedStdin = new PassThrough();
    assert.equal((pipedStdin as { isTTY?: boolean }).isTTY, undefined);
    pipedStdin.end('실제 파이프 stdin(isTTY=undefined) 본문입니다.\n');

    const postOut = createBufferWriter();
    const postCode = await runCli(
      ['--server', baseUrl, '--credentials', credsPath, 'board', 'post', 'create', 'free', '--title', '파이프 회귀 테스트'],
      { stdout: postOut.writer, stdin: pipedStdin },
    );
    assert.equal(postCode, 0);
    assert.ok(postOut.read().includes('게시글 작성 완료:'));

    // 2. Profile --preview renders personalSpace.colorTheme, personalSpace.asciiArt, and changedFields
    const previewOut = createBufferWriter();
    const previewCode = await runCli(
      [
        '--server',
        baseUrl,
        '--credentials',
        credsPath,
        'profile',
        'edit',
        '--theme',
        'amber',
        '--ascii',
        ' /\\_/\\\n( o.o )',
        '--preview',
      ],
      { stdout: previewOut.writer },
    );
    assert.equal(previewCode, 0);
    assert.ok(previewOut.read().includes('[미리보기 - 미저장] @리뷰유저 (테마: amber)'));
    assert.ok(previewOut.read().includes('( o.o )'));
    assert.ok(previewOut.read().includes('변경 예정:'));

    // 3. OSS popular / issues / prs human output preserves dataOrigin, checkedAt, and latestUnconfirmed warnings
    const popularOut = createBufferWriter();
    assert.equal(await runCli(['--server', baseUrl, 'oss', 'popular'], { stdout: popularOut.writer }), 0);
    assert.ok(popularOut.read().includes('seed_snapshot'));
    assert.ok(popularOut.read().includes('2026-12-08T12:00:00.000Z'));
    assert.ok(popularOut.read().includes('현재 상태 미확인'));
    assert.ok(popularOut.read().includes('RATE_LIMITED'));

    const issuesOut = createBufferWriter();
    assert.equal(await runCli(['--server', baseUrl, 'oss', 'issues'], { stdout: issuesOut.writer }), 0);
    assert.ok(issuesOut.read().includes('live_github'));
    assert.ok(issuesOut.read().includes('2026-12-08T12:00:00.000Z'));
    assert.ok(issuesOut.read().includes('현재 상태 미확인'));
    assert.ok(issuesOut.read().includes('(Rust)'));

    const prsOut = createBufferWriter();
    assert.equal(await runCli(['--server', baseUrl, 'oss', 'prs'], { stdout: prsOut.writer }), 0);
    assert.ok(prsOut.read().includes('seed_snapshot'));
    assert.ok(prsOut.read().includes('2026-12-08T12:00:00.000Z'));
    assert.ok(prsOut.read().includes('현재 상태 미확인'));
  } finally {
    await server.stop();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Formatter regressions: ANSI sanitization, explain evidence fields, lobby online/away split, and notice publicationState', () => {
  // 1. ANSI/OSC escape sequences are stripped from remote README/PR/issue output
  const readmeText = formatHumanOutput('oss', 'readme', {
    readme: {
      repoFullName: 'evil/repo',
      checkedAt: '2026-12-09T07:00:00.000Z',
      dataOrigin: 'live_github',
      contentMarkdown: '# Title\n\x1b[31mRED\x1b[0m\x1b]52;c;Zm9v\x07safe-line',
    },
    stale: false,
  });
  assert.ok(!readmeText.includes('\x1b'));
  assert.ok(readmeText.includes('REDsafe-line'));

  // 2. oss issue explain preserves backgroundKnowledge, recommendationReason, and evidenceLinks
  const explainText = formatHumanOutput('oss', 'issue explain', {
    issue: { id: 'demo/repo#7', dataOrigin: 'live_github', checkedAt: '2026-12-09T07:00:00.000Z' },
    explanation: {
      issueId: 'demo/repo#7',
      mode: 'demo',
      availabilityState: 'available',
      demoAuthoredAt: '2026-12-01T00:00:00.000Z',
      sourceCheckedAt: '2026-12-09T07:00:00.000Z',
      summary: '요약 문장입니다.',
      backgroundKnowledge: 'TypeScript ESM 기초',
      recommendationReason: '재현 단계가 명확한 좋은 첫 이슈입니다.',
      evidenceLinks: ['https://github.com/demo/repo/issues/7'],
      disclaimer: '원문 확인 필요',
    },
    stale: false,
    latestUnconfirmed: false,
  });
  assert.ok(explainText.includes('요약: 요약 문장입니다.'));
  assert.ok(explainText.includes('필요 배경지식: TypeScript ESM 기초'));
  assert.ok(explainText.includes('추천 이유: 재현 단계가 명확한 좋은 첫 이슈입니다.'));
  assert.ok(explainText.includes('https://github.com/demo/repo/issues/7'));

  // 3. world lobby distinguishes awayCount from onlineCount
  const lobbyText = formatHumanOutput('world', 'lobby', {
    presence: {
      onlineMembers: [],
      awayMembers: [{ nickname: '자리비움유저' }],
      members: [{ nickname: '자리비움유저' }],
      onlineCount: 0,
      awayCount: 1,
      guestCount: 2,
    },
    notices: [],
  });
  assert.ok(lobbyText.includes('온라인 회원 0명 · 자리비움 1명 · 게스트 2명'));
  assert.ok(lobbyText.includes('자리비움: @자리비움유저'));

  // 4. notice list and notice get use publicationState
  const noticeListText = formatHumanOutput('notice', 'list', {
    items: [
      { id: 'n1', publicationState: 'published', title: '진행 중 공지' },
      { id: 'n2', publicationState: 'ended', title: '종료된 공지' },
    ],
  });
  assert.ok(noticeListText.includes('(published) 진행 중 공지'));
  assert.ok(noticeListText.includes('(ended) 종료된 공지'));

  const noticeGetText = formatHumanOutput('notice', 'get', {
    id: 'n2',
    publicationState: 'ended',
    title: '종료된 공지',
    body: '본문',
  });
  assert.ok(noticeGetText.includes('(ended)'));
});
