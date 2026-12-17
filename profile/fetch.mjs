// Reads public GitHub data for the profile cards and saves it to profile/data/github.json.
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const dir = new URL('./', import.meta.url);
const config = JSON.parse(await readFile(new URL('config.json', dir), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('fetch: no GITHUB_TOKEN set, skipping. The cards will use sample data.');
  process.exit(0);
}

async function gql(query, variables = {}) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (!res.ok || body.errors) throw new Error(`GitHub API: ${JSON.stringify(body.errors ?? body)}`);
  return body.data;
}

const login = config.username;

const base = await gql(
  `query($login: String!) {
    user(login: $login) {
      createdAt
      followers { totalCount }
      contributionsCollection {
        contributionYears
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount } }
        }
      }
    }
  }`,
  { login },
);
const user = base.user;

// All-time totals, one contributions query per year.
const totals = { commits: 0, prs: 0, issues: 0 };
for (const year of user.contributionsCollection.contributionYears) {
  const d = await gql(
    `query($login: String!, $from: DateTime!, $to: DateTime!) {
      user(login: $login) {
        contributionsCollection(from: $from, to: $to) {
          totalCommitContributions
          totalPullRequestContributions
          totalIssueContributions
        }
      }
    }`,
    { login, from: `${year}-01-01T00:00:00Z`, to: `${year}-12-31T23:59:59Z` },
  );
  const c = d.user.contributionsCollection;
  totals.commits += c.totalCommitContributions;
  totals.prs += c.totalPullRequestContributions;
  totals.issues += c.totalIssueContributions;
}

// Owned public repos: stars and language sizes (forks excluded).
let stars = 0;
let repoCount = 0;
const languages = {};
let cursor = null;
do {
  const d = await gql(
    `query($login: String!, $cursor: String) {
      user(login: $login) {
        repositories(first: 100, after: $cursor, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false) {
          totalCount
          pageInfo { hasNextPage endCursor }
          nodes {
            stargazerCount
            languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
              edges { size node { name color } }
            }
          }
        }
      }
    }`,
    { login, cursor },
  );
  const r = d.user.repositories;
  repoCount = r.totalCount;
  for (const repo of r.nodes) {
    stars += repo.stargazerCount;
    for (const e of repo.languages.edges) {
      languages[e.node.name] ??= { size: 0, color: e.node.color };
      languages[e.node.name].size += e.size;
    }
  }
  cursor = r.pageInfo.hasNextPage ? r.pageInfo.endCursor : null;
} while (cursor);

const days = user.contributionsCollection.contributionCalendar.weeks.flatMap((w) => w.contributionDays);

const data = {
  fetchedAt: new Date().toISOString(),
  stats: { ...totals, stars, repos: repoCount, followers: user.followers.totalCount },
  languages,
  calendar: {
    total: user.contributionsCollection.contributionCalendar.totalContributions,
    days: days.map((d) => ({ date: d.date, count: d.contributionCount })),
  },
};

await mkdir(new URL('data/', dir), { recursive: true });
await writeFile(new URL('data/github.json', dir), JSON.stringify(data, null, 2));
console.log(`fetch: saved ${days.length} days, ${Object.keys(languages).length} languages, ${repoCount} repos.`);
