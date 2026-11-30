import { parseText } from '../service/validation.js';
import { CommunityError, type Input } from './service.js';

type Repo = { full_name: string; html_url: string; description: string | null; language: string | null; stargazers_count: number; created_at: string; pushed_at: string; license: { spdx_id: string } | null };
type Issue = { html_url: string; title: string; number: number; state: string; body: string | null; repository_url?: string; labels: { name: string }[]; assignees: { login: string }[]; updated_at: string };
type Search<T> = { items: T[]; incomplete_results: boolean; total_count: number };
type Cached = { at: number; data: unknown };
type Trend = { days: number; minimum: number; observe: (repo: string, stars: number, at: number, window: number) => number | null };
const licenses = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'MPL-2.0', 'GPL-2.0', 'GPL-3.0', 'LGPL-2.1', 'LGPL-3.0', 'AGPL-3.0', 'ISC', 'Unlicense', '0BSD', 'EPL-2.0', 'BSL-1.0', 'Zlib']);
const source = 'https://api.github.com';
const cacheTtl = 5 * 60_000;
function query(value: unknown) {
  if (value === undefined || value === '') return '';
  const result = parseText('title', value);
  if (!/^[\p{L}\p{N}+#._ /-]+$/u.test(result)) throw new CommunityError('INVALID_INPUT', '검색에는 문자·숫자·공백과 일반 기술 이름을 사용해 주세요.');
  return result.trim();
}

// External strings are rendered as data and cannot emit terminal control sequences.
function clean(value: string) { return value.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu, ''); }
function describe(repo: Repo, checkedAt: number, newerDays?: number) {
  return { name: repo.full_name, url: repo.html_url, description: clean(repo.description ?? ''), language: repo.language,
    stars: repo.stargazers_count, license: repo.license?.spdx_id ?? null, createdAt: repo.created_at, checkedAt,
    scale: repo.stargazers_count < 1_000 ? '소규모 · 0–999 stars' : repo.stargazers_count < 10_000 ? '중규모 · 1,000–9,999 stars' : '10,000+ stars',
    newer: newerDays === undefined ? '미분류' : checkedAt - Date.parse(repo.created_at) <= newerDays * 86_400_000,
    trending: '미분류',
  };
}
function detail(issue: Issue, checkedAt: number, repo: string) {
  return { repository: repo, title: clean(issue.title), number: issue.number, url: issue.html_url, status: issue.state,
    labels: issue.labels.map(label => clean(label.name)), assignees: issue.assignees.map(user => user.login),
    updatedAt: issue.updated_at, checkedAt, body: clean(issue.body ?? '').slice(0, 9_000),
    linkedPullRequest: '미확인',
  };
}
function demoExplanation(item: ReturnType<typeof detail>) {
  if (!item.body.trim()) return { mode: '설명 없음', source: item.url };
  const summary = item.body.split('\n').map(line => line.trim()).find(line => line && !line.startsWith('<!--') && !line.startsWith('#'));
  if (!summary) return { mode: '설명 없음', source: item.url };
  return {
    mode: '데모 설명 · 원문 발췌와 고정 안내',
    summary: summary.slice(0, 300),
    background: item.labels.length ? '관련 라벨: ' + item.labels.join(', ') : '이슈 본문과 저장소의 기여 안내를 먼저 확인하세요.',
    reason: '선택한 저장소의 공개 이슈입니다. 배정·연결된 PR·기여 가능 여부는 원문에서 확인하세요.',
    source: item.url, checkedAt: item.checkedAt,
  };
}

export class GitHubDiscovery {
  private readonly cache = new Map<string, Cached>();
  constructor(readonly request = fetch, readonly clock = Date.now, readonly newerDays?: number, readonly trend?: Trend) {}

  private async get<T>(path: string) {
    const cached = this.cache.get(path);
    const now = this.clock();
    if (cached && now - cached.at < cacheTtl) return { data: cached.data as T, at: cached.at, stale: false };
    try {
      const response = await this.request(source + path, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'terminal-world' },
        redirect: 'error', signal: AbortSignal.timeout(9_000),
      });
      if (response.status === 404 || response.status === 410) throw new CommunityError('GITHUB_NOT_FOUND', 'GitHub에서 삭제됐거나 공개 조회할 수 없어요.');
      if (response.status === 403 || response.status === 429) throw new CommunityError('GITHUB_LIMIT', 'GitHub 공개 API 조회 한도에 도달했어요.');
      if (!response.ok) throw new CommunityError('GITHUB_UNAVAILABLE', 'GitHub에 연결할 수 없어요.');
      const data = await response.json() as T;
      if (this.cache.size >= 100) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(path, { data, at: now });
      return { data, at: now, stale: false };
    } catch (error) {
      if (error instanceof CommunityError && error.code === 'GITHUB_NOT_FOUND') throw error;
      if (cached) return { data: cached.data as T, at: cached.at, stale: true };
      throw error instanceof CommunityError ? error : new CommunityError('GITHUB_UNAVAILABLE', 'GitHub 공개 자료를 확인하지 못했어요.');
    }
  }

  async search(input: Input) {
    const language = query(input.language);
    const topic = query(input.topic);
    const keyword = query(input.query);
    const popular = input.view === 'popular';
    const repoQuery = ['is:public', 'fork:false', 'archived:false', popular ? 'stars:>0' : language || topic ? 'stars:0..9999' : 'stars:50..9999',
      'license:mit,apache-2.0,bsd-3-clause,mpl-2.0,gpl-3.0',
      language ? 'language:"' + language + '"' : '', topic ? 'topic:' + topic.replaceAll(' ', '-') : '',
      popular ? keyword : '',
    ].filter(Boolean).join(' ');
    const endpoint = (q: string, sort: string) => this.get<Search<Repo>>('/search/repositories?q=' + encodeURIComponent(q) + '&sort=' + sort + '&per_page=20');
    const found = await endpoint(repoQuery, 'stars');
    const newer = !popular && this.newerDays
      ? await endpoint(repoQuery.replace('stars:50..9999', 'stars:0..9999') + ' created:>=' + new Date(found.at - this.newerDays * 86_400_000).toISOString().slice(0, 10), 'updated').catch(() => undefined)
      : undefined;
    const raw = new Map([...found.data.items, ...(newer?.data.items ?? [])].map(repo => [repo.full_name, repo]));
    const repos = [...raw.values()].filter(repo => repo.license && licenses.has(repo.license.spdx_id)).map(repo => {
      const metrics = describe(repo, found.at, this.newerDays);
      const history = this.trend;
      const prior = history?.observe(metrics.name, metrics.stars, found.at, history.days * 86_400_000);
      return { ...metrics, trending: prior == null || !history ? '미분류' : metrics.stars - prior >= history.minimum,
        trendBasis: prior == null || !history ? null : { days: history.days, minimum: history.minimum, gained: metrics.stars - prior },
      };
    });
    if (popular || repos.length === 0) return { items: repos, nextCursor: null, checkedAt: found.at, stale: found.stale, partial: found.data.incomplete_results };
    const candidates = repos.slice().sort((a, b) => Number(b.newer === true) + Number(b.trending === true) - Number(a.newer === true) - Number(a.trending === true)).slice(0, 8);
    const issueQuery = ['is:issue', 'is:open', ...candidates.map(repo => 'repo:' + repo.name), keyword].filter(Boolean).join(' ');
    const issues = await this.get<Search<Issue>>('/search/issues?q=' + encodeURIComponent(issueQuery) + '&sort=updated&per_page=20');
    return { items: issues.data.items.filter(issue => issue.state === 'open').map(issue => {
      const repo = candidates.find(candidate => issue.repository_url === source + '/repos/' + candidate.name);
      return { ...detail(issue, issues.at, repo?.name ?? ''), selection: repo ? [repo.scale, repo.license, repo.newer === true ? '설정 기준 신생' : '', repo.trending === true ? '관측 창의 스타 증가 기준 충족' : ''].filter(Boolean) : [], trendBasis: repo?.trendBasis ?? null };
    }), nextCursor: null, checkedAt: Math.min(found.at, issues.at), stale: found.stale || issues.stale || Boolean(newer?.stale), partial: found.data.incomplete_results || issues.data.incomplete_results || Boolean(this.newerDays && !newer) };
  }

  async issue(input: Input) {
    const repo = typeof input.repository === 'string' ? input.repository : '';
    const number = Number(input.number);
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split('/').some(part => part === '.' || part === '..') || !Number.isSafeInteger(number) || number < 1)
      throw new CommunityError('INVALID_INPUT', '소유자/저장소와 양의 이슈 번호를 입력해 주세요.');
    const base = '/repos/' + repo.split('/').map(encodeURIComponent).join('/');
    const verified = await this.get<Repo>(base);
    if (!verified.data.license || !licenses.has(verified.data.license.spdx_id)) throw new CommunityError('UNVERIFIED_LICENSE', '공개 오픈소스 라이선스를 확인하지 못했어요.');
    const found = await this.get<Issue & { pull_request?: object }>(base + '/issues/' + number);
    if (found.data.pull_request) throw new CommunityError('GITHUB_NOT_FOUND', '이슈 번호를 확인해 주세요.');
    const item = detail(found.data, found.at, verified.data.full_name);
    return { ...item, stale: found.stale || verified.stale, explanation: demoExplanation(item) };
  }
}
