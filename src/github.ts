import { DAY } from './db.ts';

export interface Repo {
  id: string;
  nameWithOwner: string;
  description: string | null;
  createdAt: string;
  stargazerCount: number;
  forkCount: number;
  primaryLanguage: { name: string } | null;
}

const FIELDS = 'id nameWithOwner description createdAt stargazerCount forkCount primaryLanguage { name }';
const PAGE = 100;

async function graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is not set');
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'user-agent': 'repo-radar' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`GitHub GraphQL HTTP ${res.status}`);
  const body = (await res.json()) as { data?: T; errors?: { type?: string; message: string }[] };
  // Deleted or private repos come back as null plus NOT_FOUND; anything else means the round is not trustworthy.
  const fatal = body.errors?.find((e) => e.type !== 'NOT_FOUND');
  if (fatal || !body.data) throw new Error(`GitHub GraphQL: ${fatal?.message ?? 'no data'}`);
  return body.data;
}

/** Most-starred repos matching a search, up to `pages` * 100. */
async function search(q: string, pages: number): Promise<Repo[]> {
  const found: Repo[] = [];
  let after: string | null = null;
  for (let i = 0; i < pages; i++) {
    const data: { search: { nodes: Repo[]; pageInfo: { hasNextPage: boolean; endCursor: string } } } = await graphql(
      `query($q: String!, $after: String) {
        search(query: $q, type: REPOSITORY, first: ${PAGE}, after: $after) {
          nodes { ... on Repository { ${FIELDS} } } pageInfo { hasNextPage endCursor }
        }
      }`,
      { q: `${q} sort:stars-desc`, after },
    );
    found.push(...data.search.nodes);
    if (!data.search.pageInfo.hasNextPage) break;
    after = data.search.pageInfo.endCursor;
  }
  return found;
}

/** Older repos that are surging. GitHub has no API for this, so read the trending pages. */
async function trending(): Promise<Repo[]> {
  const names = new Set<string>();
  for (const since of ['daily', 'weekly', 'monthly']) {
    const res = await fetch(`https://github.com/trending?since=${since}`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`trending ${since} HTTP ${res.status}`);
    for (const m of (await res.text()).matchAll(/href="\/([\w.-]+\/[\w.-]+)\/stargazers"/g)) names.add(m[1]!);
  }
  if (names.size === 0) throw new Error('trending page had no repos, its markup probably changed');
  // Names match [\w.-]+/[\w.-]+ only, so they are safe to inline.
  const fields = [...names].map((full, i) => {
    const [owner, name] = full.split('/');
    return `r${i}: repository(owner: "${owner}", name: "${name}") { ${FIELDS} }`;
  });
  const data = await graphql<Record<string, Repo | null>>(`{ ${fields.join('\n')} }`);
  return Object.values(data).filter((r) => r !== null);
}

/** Repos worth watching right now. A broken trending page only costs us the older repos. */
export async function findCandidates(now: number): Promise<Repo[]> {
  const day = (daysAgo: number) => new Date(now - daysAgo * DAY).toISOString().slice(0, 10);
  const [rookies, young, surging] = await Promise.all([
    search(`created:>${day(30)}`, 3),
    search(`created:${day(365)}..${day(30)}`, 1),
    trending().catch((e: unknown) => {
      console.warn('trending skipped:', e instanceof Error ? e.message : e);
      return [];
    }),
  ]);
  return [...new Map([...rookies, ...young, ...surging].map((r) => [r.id, r])).values()];
}

/** Current state of already known repos. Deleted ones are dropped. */
export async function fetchByIds(ids: string[]): Promise<Repo[]> {
  const found: Repo[] = [];
  for (let i = 0; i < ids.length; i += PAGE) {
    const data = await graphql<{ nodes: (Repo | null)[] }>(
      `query($ids: [ID!]!) { nodes(ids: $ids) { ... on Repository { ${FIELDS} } } }`,
      { ids: ids.slice(i, i + PAGE) },
    );
    found.push(...data.nodes.filter((r) => r !== null));
  }
  return found;
}

/** What a model needs to describe a repo: metadata, folder sizes and the start of the README. */
export async function describe(repo: string): Promise<string> {
  const get = async (path: string, accept = 'application/vnd.github+json') => {
    const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
      headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, 'user-agent': 'repo-radar', accept },
      signal: AbortSignal.timeout(30_000),
    });
    // An empty repo has no tree and some repos have no README; the rest is still enough to go on.
    if (res.status === 404 || res.status === 409) return null;
    if (!res.ok) throw new Error(`GitHub HTTP ${res.status} for ${repo}${path}`);
    return res;
  };
  const [meta, langs, tree, readme] = await Promise.all([
    get(''), get('/languages'), get('/git/trees/HEAD?recursive=1'), get('/readme', 'application/vnd.github.raw+json'),
  ]);
  if (!meta) throw new Error(`${repo} is gone`);
  const m = (await meta.json()) as { description: string | null; topics?: string[]; license: { spdx_id: string } | null };
  const folders = new Map<string, number>();
  for (const f of ((await tree?.json()) as { tree: { type: string; path: string }[] } | undefined)?.tree ?? []) {
    if (f.type !== 'blob') continue;
    const dir = f.path.split('/').slice(0, -1).slice(0, 2).join('/') || f.path;
    folders.set(dir, (folders.get(dir) ?? 0) + 1);
  }
  const text = ((await readme?.text()) ?? '')
    .replace(/<[^>]*>|!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\]\(http[^)]*\)/g, ']')
    .replace(/^\s*\n/gm, '');
  return [
    `repo: ${repo}`,
    `description: ${m.description}`,
    `topics: ${m.topics?.join(', ')}`,
    `license: ${m.license?.spdx_id}`,
    `languages in bytes: ${JSON.stringify((await langs?.json()) ?? {}).slice(0, 400)}`,
    `folders and file counts: ${[...folders].map(([d, c]) => `${d}(${c})`).join(' ').slice(0, 2000)}`,
    `readme:\n${text.slice(0, 5000)}`,
  ].join('\n');
}
