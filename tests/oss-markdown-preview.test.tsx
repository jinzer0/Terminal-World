import assert from 'node:assert/strict';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createElement } from 'react';
import { render, renderToString } from 'ink';
import { FakeClock } from '../src/core/clock.js';
import { DiscoveryService } from '../src/core/discovery-service.js';
import { ServiceError } from '../src/core/errors.js';
import { GitHubClient } from '../src/discovery/github-client.js';
import { WorldDatabase } from '../src/store/sqlite/database.js';
import { MarkdownLineView } from '../src/tui/components/MarkdownPreview.js';
import { displayWidth, resolveDesignTokens } from '../src/tui/design/tokens.js';
import {
  buildRawMarkdownLines,
  formatTableRowText,
  parseInlineSpans,
  parseMarkdownToLines,
} from '../src/tui/markdown/parser.js';
import { OssDiscoveryScreen } from '../src/tui/screens/OssDiscoveryScreen.js';

interface MockResponse {
  status: number;
  headers?: Record<string, string>;
  body?: unknown;
}

async function startMockServer(
  handler: (path: string, query: URLSearchParams, headers: http.IncomingHttpHeaders) => MockResponse,
): Promise<{
  baseUrl: string;
  requests: Array<{ path: string; headers: http.IncomingHttpHeaders }>;
  close: () => Promise<void>;
}> {
  const requests: Array<{ path: string; headers: http.IncomingHttpHeaders }> = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    requests.push({ path: url.pathname, headers: { ...req.headers } });
    const outcome = handler(url.pathname, url.searchParams, req.headers);
    res.writeHead(outcome.status, {
      'Content-Type': 'application/json; charset=utf-8',
      ...(outcome.headers ?? {}),
    });
    if (outcome.status === 304 || outcome.body === undefined) {
      res.end();
    } else {
      res.end(JSON.stringify(outcome.body));
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    requests,
    close: () => new Promise<void>((resolve, reject) => server.close(err => (err ? reject(err) : resolve()))),
  };
}

test('Markdown parser: renders GFM headings, checklists, code blocks, CJK tables, and strips ANSI escapes', () => {
  const md = [
    '# \x1b[31m안전 제목\x1b[0m',
    '',
    '> 인용문 with **굵게** and `code`',
    '',
    '```ts',
    'const x = 1;',
    '```',
    '',
    '| 항목 | 상태 |',
    '| --- | --- |',
    '| 한글테스트 | 통과 |',
    '',
    '- [x] 완료 작업',
    '- [ ] 남은 작업',
  ].join('\n');

  const lines = parseMarkdownToLines(md, 60);
  const h1 = lines.find(l => l.kind === 'h1');
  assert.ok(h1 && h1.kind === 'h1');
  assert.equal(h1.text, '안전 제목');
  assert.ok(!h1.text.includes('\x1b'));

  const codeHeader = lines.find(l => l.kind === 'code-header');
  assert.ok(codeHeader && codeHeader.kind === 'code-header');
  assert.equal(codeHeader.lang, 'ts');
  assert.equal(codeHeader.lineCount, 1);

  // Table rows have identical displayWidth across header and body rows even with CJK
  const tableRows = lines.filter(l => l.kind === 'table-row');
  assert.equal(tableRows.length, 2);
  const headerRendered = formatTableRowText(tableRows[0]!.cells, tableRows[0]!.colWidths, false);
  const bodyRendered = formatTableRowText(tableRows[1]!.cells, tableRows[1]!.colWidths, false);
  assert.equal(displayWidth(headerRendered), displayWidth(bodyRendered));

  // NO_COLOR ASCII table fallback
  const asciiLines = parseMarkdownToLines('| A | B |\n| --- | --- |\n| 1 | 2 |', 40, { noColor: true });
  const topBorder = asciiLines.find(l => l.kind === 'table-border');
  assert.ok(topBorder && topBorder.kind === 'table-border');
  assert.ok(topBorder.text.startsWith('+'));

  // Checklist prefixes
  const spanLines = lines.filter(l => l.kind === 'spans');
  assert.ok(spanLines.some(l => l.prefix?.includes('☑')));
  assert.ok(spanLines.some(l => l.prefix?.includes('☐')));

  // Inline image/link badges
  const inline = parseInlineSpans('![CI](https://example.com/ci.svg) [문서](https://example.com)');
  assert.equal(inline[0]?.kind, 'badge');
  assert.equal(inline[0]?.text, '[IMG: CI]');
  assert.equal(inline[2]?.kind, 'link');
  assert.equal(inline[2]?.text, '문서');

  // Raw lines preserve markdown syntax without ANSI
  const raw = buildRawMarkdownLines('# \x1b[31mHi\x1b[0m\n- [x] ok', 40);
  assert.equal(raw[0]?.kind, 'raw');
  assert.equal(raw[0]?.text, '# Hi');
  assert.equal(raw[1]?.kind, 'raw');
  if (raw[1]?.kind === 'raw') {
    assert.equal(raw[1].text, '- [x] ok');
  }
});

test('Markdown preview preserves the last cell after inline code at the wrap boundary', () => {
  const tokens = resolveDesignTokens('dark', { noColor: true });
  const lines = parseMarkdownToLines('한글 `abc` and `xyz`!next', 16);
  const rendered = lines.map(line =>
    renderToString(createElement(MarkdownLineView, { line, tokens }), { columns: 16 }),
  );
  assert.deepEqual(rendered, ['한글 abc and xyz', '!next']);
});

test('Markdown parser consumes linked images as badges without swallowing adjacent links', () => {
  assert.deepEqual(parseInlineSpans('[![CI](img)](url)[![](img)](url) [문서](docs)'), [
    { kind: 'badge', text: '[IMG: CI]' },
    { kind: 'badge', text: '[IMG: image]' },
    { kind: 'text', text: ' ' },
    { kind: 'link', text: '문서' },
  ]);
});

test('DiscoveryService: fetches & caches live README.md (Base64 + ETag 304) and handles 404', async () => {
  const clock = new FakeClock('2026-12-01T00:00:00.000Z');
  const readmeBody = '# demo-repo\n\n한글 README 본문입니다.';
  const encoded = Buffer.from(readmeBody, 'utf8').toString('base64');

  const mock = await startMockServer((path, _q, headers) => {
    if (path === '/repos/acme/demo-repo/readme') {
      if (headers['if-none-match'] === '"readme-v1"') {
        return { status: 304, headers: { etag: '"readme-v1"' } };
      }
      return {
        status: 200,
        headers: { etag: '"readme-v1"' },
        body: {
          name: 'README.md',
          path: 'README.md',
          encoding: 'base64',
          content: `${encoded.slice(0, 12)}\n${encoded.slice(12)}`,
          size: Buffer.byteLength(readmeBody, 'utf8'),
          html_url: 'https://github.com/acme/demo-repo/blob/main/README.md',
        },
      };
    }
    return { status: 404, body: { message: 'Not Found' } };
  });

  const db = new WorldDatabase({ dbPath: ':memory:' });
  try {
    const service = new DiscoveryService(db, {
      githubClient: new GitHubClient({ baseUrl: mock.baseUrl, clock }),
      clock,
      autoSeed: true,
    });

    const first = await service.getRepoReadme('acme/demo-repo');
    assert.equal(first.stale, false);
    assert.equal(first.readme.dataOrigin, 'live_github');
    assert.equal(first.readme.contentMarkdown, readmeBody);
    assert.equal(first.readme.fileName, 'README.md');

    // Advance past 30-min TTL -> sends If-None-Match and receives 304 Not Modified
    clock.advanceMs(31 * 60 * 1000);
    const second = await service.getRepoReadme('acme/demo-repo');
    assert.equal(second.stale, false);
    assert.equal(second.readme.contentMarkdown, readmeBody);
    assert.equal(mock.requests.length, 2);
    assert.equal(mock.requests[1]?.headers['if-none-match'], '"readme-v1"');

    // Missing README returns NOT_FOUND
    await assert.rejects(
      () => service.getRepoReadme('acme/no-readme'),
      (err: unknown) => err instanceof ServiceError && err.code === 'NOT_FOUND',
    );
  } finally {
    db.close();
    await mock.close();
  }
});

test('DiscoveryService: searches and fetches live PR details with diff stats and ETag 304', async () => {
  const clock = new FakeClock('2026-12-01T00:00:00.000Z');
  let changed = false;
  const mock = await startMockServer((path, _q, headers) => {
    if (path === '/search/issues') {
      if (changed && headers['if-none-match'] === '"prs-v1"') {
        return { status: 304 };
      }
      return {
        status: 200,
        headers: { etag: '"prs-v1"' },
        body: {
          total_count: 1,
          items: [
            {
              number: 77,
              title: 'feat: markdown preview',
              body: '## Summary\n- [x] Added preview',
              state: 'open',
              draft: false,
              html_url: 'https://github.com/acme/demo-repo/pull/77',
              repository_url: 'https://api.github.com/repos/acme/demo-repo',
              labels: [{ name: 'tui' }],
              user: { login: 'dev-kim' },
              pull_request: { url: 'https://api.github.com/repos/acme/demo-repo/pulls/77' },
              updated_at: '2026-12-01T00:00:00.000Z',
            },
          ],
        },
      };
    }
    if (path === '/repos/acme/demo-repo/pulls/77') {
      if (!changed && headers['if-none-match'] === '"pr77-v1"') {
        return { status: 304, headers: { etag: '"pr77-v1"' } };
      }
      return {
        status: 200,
        headers: changed ? undefined : { etag: '"pr77-v1"' },
        body: {
          number: 77,
          title: 'feat: markdown preview',
          body: '## Summary\n- [x] Added preview\n\n```ts\nconst ok = true;\n```',
          state: 'open',
          draft: false,
          merged: false,
          html_url: 'https://github.com/acme/demo-repo/pull/77',
          labels: [{ name: 'tui' }],
          user: { login: 'dev-kim' },
          base: { ref: 'main' },
          head: { ref: 'feat/md-preview' },
          additions: changed ? 150 : 120,
          deletions: 15,
          changed_files: 4,
          updated_at: '2026-12-01T00:00:00.000Z',
        },
      };
    }
    return { status: 404 };
  });

  const db = new WorldDatabase({ dbPath: ':memory:' });
  try {
    const service = new DiscoveryService(db, {
      githubClient: new GitHubClient({ baseUrl: mock.baseUrl, clock }),
      clock,
      autoSeed: true,
    });

    const list = await service.searchPullRequests({ query: 'markdown' });
    assert.equal(list.dataOrigin, 'live_github');
    assert.equal(list.items.length, 1);
    assert.equal(list.items[0]?.id, 'acme/demo-repo#77');

    const detail = await service.getPullRequestDetail('acme/demo-repo#77');
    assert.equal(detail.stale, false);
    assert.equal(detail.pullRequest.baseRef, 'main');
    assert.equal(detail.pullRequest.headRef, 'feat/md-preview');
    assert.equal(detail.pullRequest.additions, 120);
    assert.equal(detail.pullRequest.deletions, 15);
    assert.equal(detail.pullRequest.changedFiles, 4);

    // A list refresh must not extend the ten-minute detail TTL.
    clock.advanceMs(10 * 60 * 1000);
    await service.searchPullRequests({ query: 'markdown', forceRefresh: true });
    const detail304 = await service.getPullRequestDetail('acme/demo-repo#77');
    assert.equal(detail304.stale, false);
    assert.equal(detail304.pullRequest.additions, 120);
    assert.equal(mock.requests[3]?.headers['if-none-match'], '"pr77-v1"');
    assert.equal(detail304.pullRequest.checkedAt, clock.now().toISOString());

    // Only the detail 304 renews freshness, even after a list 304.
    changed = true;
    clock.advanceMs(9 * 60 * 1000);
    await service.searchPullRequests({ query: 'markdown', forceRefresh: true });
    assert.equal(mock.requests[4]?.headers['if-none-match'], '"prs-v1"');
    const cached = await service.getPullRequestDetail('acme/demo-repo#77');
    assert.equal(cached.pullRequest.checkedAt, detail304.pullRequest.checkedAt);
    assert.equal(mock.requests.length, 5);

    clock.advanceMs(60 * 1000);
    const updated = await service.getPullRequestDetail('acme/demo-repo#77');
    assert.equal(mock.requests[5]?.headers['if-none-match'], '"pr77-v1"');
    assert.equal(updated.pullRequest.additions, 150);
    assert.equal(updated.pullRequest.etag, null);
    await service.getPullRequestDetail('acme/demo-repo#77');
    assert.equal(mock.requests.length, 6);
  } finally {
    db.close();
    await mock.close();
  }
});

test('OssDiscoveryScreen: previews repo README and PR Markdown, toggles Preview/Raw with v, and omits 원문 재검증', async () => {
  const clock = new FakeClock('2026-11-28T00:00:00.000Z');
  const mock = await startMockServer(() => ({ status: 503, body: { message: 'offline' } }));
  const db = new WorldDatabase({ dbPath: ':memory:' });
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode() { return this; },
    ref() { return this; },
    unref() { return this; },
  });
  let frame = '';
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 124, rows: 34 });
  stdout.on('data', chunk => {
    frame += String(chunk).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
  });
  const stderr = new PassThrough();
  stderr.resume();

  try {
    const service = new DiscoveryService(db, {
      githubClient: new GitHubClient({ baseUrl: mock.baseUrl, clock }),
      clock,
      autoSeed: true,
    });

    const instance = render(
      createElement(OssDiscoveryScreen, {
        discoveryService: service,
        initialTab: 'popular',
        width: 124,
        height: 34,
        onBack: () => {},
      }),
      {
        stdin: stdin as unknown as NodeJS.ReadStream,
        stdout: stdout as unknown as NodeJS.WriteStream,
        stderr: stderr as unknown as NodeJS.WriteStream,
        exitOnCtrlC: false,
        patchConsole: false,
      },
    );

    await delay(80);
    await instance.waitUntilRenderFlush();
    assert.ok(frame.includes('인기 저장소'));
    assert.ok(frame.includes('PR 탐색'));
    assert.ok(frame.includes('core-systems/tiny-sqlite-engine'));

    // Open README.md preview for first popular repo (core-systems/tiny-sqlite-engine)
    frame = '';
    stdin.write('\r');
    await delay(80);
    await instance.waitUntilRenderFlush();
    assert.ok(frame.includes('README.md'));
    assert.ok(frame.includes('MD Preview'));
    assert.ok(frame.includes('tiny-sqlite-engine'));
    // Confirm '원문 재검증' button is omitted as requested
    assert.ok(!frame.includes('원문 재검증'));

    // Toggle to Raw MD with 'v'
    frame = '';
    stdin.write('v');
    await delay(60);
    await instance.waitUntilRenderFlush();
    assert.ok(frame.includes('Raw MD'));
    assert.ok(frame.includes('# tiny-sqlite-engine'));

    // Esc back to list, switch to tab '3' (PR 탐색), and open first PR detail
    stdin.write('\x1b');
    await delay(50);
    frame = '';
    stdin.write('3');
    await delay(80);
    await instance.waitUntilRenderFlush();
    assert.ok(frame.includes('hanbit-oss/term-lint#48'));

    frame = '';
    stdin.write('\r');
    await delay(80);
    await instance.waitUntilRenderFlush();
    assert.ok(frame.includes('main ← feat/gfm-table-width'));
    assert.ok(frame.includes('+342 / -48'));
    assert.ok(!frame.includes('원문 재검증'));

    instance.unmount();
    await instance.waitUntilExit();
  } finally {
    stdin.destroy();
    stdout.destroy();
    stderr.destroy();
    db.close();
    await mock.close();
  }
});
