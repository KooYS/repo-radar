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
    headers: { authorization: `Bearer ${token}`, 'user-agent': 'trending-repos' },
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

/** Stars given since `since`, per repo name, for the 300 repos that got the most. Read from ClickHouse's public copy of GitHub's event stream. */
async function starredSince(since: number): Promise<[string, number][]> {
  // A stalled feed would count too few stars, so it returns nothing when its newest event is over a day old.
  const sql = `SELECT repo_name, uniq(actor_login) AS gain FROM github_events
    WHERE event_type = 'WatchEvent' AND created_at > fromUnixTimestamp(${Math.floor(since / 1000)})
      AND (SELECT max(created_at) FROM github_events WHERE created_at > now() - INTERVAL 2 DAY) > now() - INTERVAL 1 DAY
    GROUP BY repo_name ORDER BY gain DESC LIMIT 300 FORMAT TSV`;
  const res = await fetch('https://play.clickhouse.com/?user=play', { method: 'POST', body: sql, signal: AbortSignal.timeout(90_000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`ClickHouse HTTP ${res.status}: ${text.slice(0, 200)}`);
  // Names go into a query below, so anything that is not a plain owner/name is dropped.
  const rows = [...text.matchAll(/^([\w.-]+\/[\w.-]+)\t(\d+)$/gm)].map((m): [string, number] => [m[1]!, Number(m[2])]);
  if (rows.length === 0) throw new Error('ClickHouse has no recent events');
  return rows;
}

export interface Surging {
  repo: Repo;
  /** Stars received in the window. */
  gain: number;
}

/** The repos that got the most stars since `since`. Deleted ones are dropped, renamed ones are added up. */
export async function findSurging(since: number): Promise<Surging[]> {
  const rows = await starredSince(since);
  const found = new Map<string, Surging>();
  for (let i = 0; i < rows.length; i += PAGE) {
    const batch = rows.slice(i, i + PAGE);
    const fields = batch.map(([full], n) => {
      const [owner, name] = full.split('/');
      return `r${n}: repository(owner: "${owner}", name: "${name}") { ${FIELDS} }`;
    });
    const data = await graphql<Record<string, Repo | null>>(`{ ${fields.join('\n')} }`);
    batch.forEach(([, gain], n) => {
      const repo = data[`r${n}`];
      if (repo) found.set(repo.id, { repo, gain: gain + (found.get(repo.id)?.gain ?? 0) });
    });
  }
  return [...found.values()];
}

/** The most-starred repos created since `since`. */
export const findRookies = (since: number) => search(`created:>${new Date(since).toISOString().slice(0, 10)}`, 3);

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

async function get(repo: string, path: string, accept = 'application/vnd.github+json') {
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, 'user-agent': 'trending-repos', accept },
    signal: AbortSignal.timeout(30_000),
  });
  // An empty repo has no tree and some repos have no README; the rest is still enough to go on.
  if (res.status === 404 || res.status === 409) return null;
  if (!res.ok) throw new Error(`GitHub HTTP ${res.status} for ${repo}${path}`);
  return res;
}

/** README text without markup. Long image descriptions stay: some READMEs explain the project only in a banner. */
export const plain = (markdown: string) =>
  markdown
    .replace(/<img\b[^>]*?\balt=(?:"([^"]{30,})"|'([^']{30,})')[^>]*>/g, (_, a?: string, b?: string) => `${a ?? b}\n`)
    .replace(/!\[([^\]]{30,})\]\([^)]*\)/g, '$1\n')
    .replace(/<!--[\s\S]*?-->|<[^>]*>|!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\]\(http[^)]*\)/g, ']')
    .replace(/^\s*\n/gm, '');

/** The start of the README, or nothing if there is none. */
export const readme = async (repo: string, length: number) =>
  plain((await (await get(repo, '/readme', 'application/vnd.github.raw+json'))?.text()) ?? '').slice(0, length);

/** What a model needs to describe a repo: metadata, folder sizes and the start of the README. */
export async function describe(repo: string): Promise<string> {
  const [meta, langs, tree, text] = await Promise.all([
    get(repo, ''), get(repo, '/languages'), get(repo, '/git/trees/HEAD?recursive=1'), readme(repo, 5000),
  ]);
  if (!meta) throw new Error(`${repo} is gone`);
  const m = (await meta.json()) as { description: string | null; topics?: string[]; license: { spdx_id: string } | null };
  const folders = new Map<string, number>();
  for (const f of ((await tree?.json()) as { tree: { type: string; path: string }[] } | undefined)?.tree ?? []) {
    if (f.type !== 'blob') continue;
    const dir = f.path.split('/').slice(0, -1).slice(0, 2).join('/') || f.path;
    folders.set(dir, (folders.get(dir) ?? 0) + 1);
  }
  return [
    `repo: ${repo}`,
    `description: ${m.description}`,
    `topics: ${m.topics?.join(', ')}`,
    `license: ${m.license?.spdx_id}`,
    `languages in bytes: ${JSON.stringify((await langs?.json()) ?? {}).slice(0, 400)}`,
    `folders and file counts: ${[...folders].map(([d, c]) => `${d}(${c})`).join(' ').slice(0, 2000)}`,
    `readme:\n${text}`,
  ].join('\n');
}
