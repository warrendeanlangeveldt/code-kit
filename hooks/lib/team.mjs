// Teams (docs/specs/16-teams.md): several people in one repository, each with their own agents. This
// file holds the team's part of the config (TEAM-1) and who the developer at this machine is.
import { recordRoot, record, statePath } from './record.mjs';
import { spawnSync } from 'node:child_process';
import { runTree } from './processtree.mjs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { matchesAny } from './glob.mjs';
import { providerAdapterOf } from './adapters/index.mjs';
import {
  isHandle,
  isStoryId,
  discussionActivity,
  intentOf,
  laneOfBranch,
  storyOfBranch,
  touchesOf,
  withStaleness,
  workingDaysBetween,
  BOARD_FIELDS,
  boardChanges,
  boardValues,
} from './teamfacts.mjs';

export {
  isHandle,
  isStoryId,
  discussionActivity,
  intentOf,
  laneOfBranch,
  storyOfBranch,
  touchesOf,
  withStaleness,
  workingDaysBetween,
};

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** An intent's number, as the provider keeps it. */
export const isIntentId = (n) => Number.isInteger(n) && n > 0;

/** What's wrong with `team` and the lanes' `owners`, as the config's other problems are worded. */
export function teamProblems(c) {
  const p = [];
  const t = c.team;
  if (t !== undefined) {
    if (!isObj(t)) return ['"team" must be an object'];
    if (!isHandle(t.techLead)) p.push('"team.techLead" must be the tech lead\'s GitHub handle');
    if (t.staleDays !== undefined && !(Number.isInteger(t.staleDays) && t.staleDays >= 1))
      p.push('"team.staleDays" must be a whole number of working days, 1 or more');
    if (
      t.board !== undefined &&
      !(
        isObj(t.board) &&
        typeof t.board.owner === 'string' &&
        t.board.owner.trim() &&
        Number.isInteger(t.board.number) &&
        t.board.number > 0
      )
    )
      p.push(
        '"team.board" must be { "owner": "<user or organisation>", "number": <the Project\'s number> }',
      );
    if (t.intents !== undefined && !(typeof t.intents === 'string' && t.intents.trim()))
      p.push('"team.intents" must name the discussion category intents go in');
    const adapter = providerAdapterOf(t.provider);
    if (
      t.provider !== undefined &&
      t.provider !== 'github' &&
      !(adapter && !adapter.problem) &&
      !(
        isObj(t.provider) &&
        !adapter &&
        typeof t.provider.command === 'string' &&
        t.provider.command.trim() &&
        (t.provider.fallback === undefined || t.provider.fallback === 'github')
      )
    )
      p.push(
        '"team.provider" must be "github" or { "command": "<the provider\'s command>", "fallback"?: "github" }, or a hosted provider in preview: { "<its name>": "<its https address>" }',
      );
    if (t.report !== undefined && typeof t.report !== 'boolean')
      p.push('"team.report" must be true or false');
  }
  for (const [name, lane] of Object.entries(isObj(c.lanes) ? c.lanes : {})) {
    if (!isObj(lane) || lane.owners === undefined) continue;
    if (!(Array.isArray(lane.owners) && lane.owners.length && lane.owners.every(isHandle)))
      p.push(`lanes.${name}.owners must list GitHub handles`);
    else if (t === undefined) p.push(`lanes.${name}.owners needs "team", with its tech lead`);
  }
  return p;
}

/**
 * The team, with its defaults, or null for a project that isn't a team's: { techLead, staleDays,
 * provider: 'github' | { command }, owners: { lane: [handles] } }.
 */
export function teamOf(raw) {
  if (!isObj(raw?.team)) return null;
  // HUBR-6: a hosted provider's adapter runs as a command, with GitHub as its fallback.
  const adapter = providerAdapterOf(raw.team.provider);
  const hosted = adapter && !adapter.problem ? adapter : null;
  return {
    techLead: raw.team.techLead,
    staleDays: raw.team.staleDays ?? 3,
    // HUBR-7: a hosted provider keeps intents; Discussions only when the team mirrors them there.
    intents: raw.team.intents ?? (hosted ? null : 'Intents'),
    board: raw.team.board ?? null,
    // HUBR-4: whether the project reports its facts to a provider that isn't GitHub.
    report: raw.team.report !== false,
    provider: hosted
      ? {
          command: hosted.adapter.command(hosted.url),
          fallback: 'github',
          adapter: hosted.adapter.key,
          url: hosted.url,
          name: hosted.adapter.label,
        }
      : (raw.team.provider ?? 'github'),
    owners: Object.fromEntries(
      Object.entries(raw.lanes ?? {})
        .filter(([, l]) => Array.isArray(l?.owners))
        .map(([name, l]) => [name, l.owners]),
    ),
  };
}

const WHOAMI_HOURS = 12;

/**
 * The developer at this machine, by their GitHub handle (`gh api user`), cached in the main checkout
 * for 12 hours so a hook doesn't ask GitHub on every call. Null when gh isn't installed or signed in.
 */
export function whoami(root, now = Date.now()) {
  const file = join(recordRoot(root), statePath(root, 'whoami.json'));
  try {
    const cached = JSON.parse(readFileSync(file, 'utf8'));
    if (isHandle(cached.login) && now - Date.parse(cached.at) < WHOAMI_HOURS * 3600_000)
      return cached.login;
  } catch {
    // not cached yet, or unreadable: ask GitHub
  }
  const ran = spawnSync('gh', ['api', 'user', '-q', '.login'], {
    encoding: 'utf8',
    timeout: 10_000,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const login = ran.status === 0 ? ran.stdout.trim() : '';
  if (!isHandle(login)) return null;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ login, at: new Date(now).toISOString() }) + '\n');
  } catch {
    // a read-only checkout: ask again next time
  }
  return login;
}

// --- the provider (TEAM-2) ----------------------------------------------------------------------------
//
// The core talks to the team through one interface: whoami, claim(story, lease, intent), release(story),
// state() and intend(about, touches), report(snapshot) (HUBR-1) and standards() (STD-6: an
// organisation's standards and this project's waivers, `{ standards, waivers, version }`). A provider
// that checks drift says in its state what holds a merge (`mergeHolds`) and lists its open `findings`
// (HUBR-9); GitHub's checks none, so it holds nothing. The GitHub
// provider is built in; any other is a command named in the config, called with the operation's name
// and its input as JSON on stdin, answering JSON.

const CLAIMS = 'refs/code-kit/claims';
/** HUBR-7: what an intent waits on while the hosted provider that keeps intents is down. */
const KEPT =
  "This team's intents are kept by its hosted provider, which can't be reached: raise or settle it again when it's back, or set team.intents to mirror intents to a GitHub Discussions category.";
const SEEN = 'refs/code-kit/seen-claims';
const STATE_SECONDS = 60;

/** A claim's ref message: the claim as JSON. Unreadable ones are left out. */
function claimOf(message) {
  try {
    const c = JSON.parse(message);
    return isStoryId(c.story) && isHandle(c.by)
      ? {
          story: c.story,
          by: c.by,
          at: c.at,
          lease: Array.isArray(c.lease) ? c.lease : [],
          // HUBR-2: the intent the story carries out, when its claim names one.
          ...(isIntentId(c.intent) ? { intent: c.intent } : {}),
        }
      : null;
  } catch {
    return null;
  }
}

/**
 * The provider for this project's team: GitHub's, or the config's command. A command with
 * `fallback: "github"` (a hosted provider, such as code-kit hub) hands each operation it
 * can't reach to the GitHub provider, so claims are still checked while it's down (TEAM-8).
 */
export function teamProvider(root, team) {
  if (team.provider === 'github') return githubProvider(root, team);
  const command = commandProvider(root, team, team.provider.command);
  if (team.provider.fallback !== 'github') return command;
  const github = githubProvider(root, team);
  const down = (r) => Boolean(r?.unreachable) || r?.reachable === false;
  const either =
    (op) =>
    (...args) => {
      const r = command[op](...args);
      if (!down(r) && r !== null) return r;
      const g = github[op](...args);
      if (op !== 'state' || !g) return g;
      // The state says it came through GitHub, and why, for the band; kept so, so the hooks, `next` and
      // the queue reading it later know the provider didn't answer (HUBR-9: no drift was checked).
      const fell = { ...g, fallback: r?.why ?? "The team provider can't be reached." };
      writeCache(root, fell);
      return fell;
    };
  // A claim taken while the provider was down lives only on GitHub; one the provider doesn't know is
  // released there too, so it can't outlive its story (a merged story's claim, stuck and going stale).
  const eitherRelease = (story, opts) => {
    const r = either('release')(story, opts);
    if (!r?.ok || r.released) return r;
    const g = github.release(story, opts);
    return g?.ok && g.released ? g : r;
  };
  return {
    ...Object.fromEntries(
      [
        'whoami',
        'claim',
        'state',
        'intend',
        'settle',
        'reassign',
        'intent',
        'since',
        'report',
        'standards',
      ].map((op) => [op, either(op)]),
    ),
    release: eitherRelease,
    forget: () => (command.forget(), github.forget()),
  };
}

function githubProvider(root, team) {
  const run = (cmd, args, opts = {}) =>
    spawnSync(cmd, args, {
      cwd: root,
      encoding: 'utf8',
      timeout: 30_000,
      stdio: [opts.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      ...opts,
    });
  const git = (args, opts) => run('git', args, opts);
  const ok = (r) => r.status === 0;
  const gh = (args, input) => {
    const r = run('gh', args, input === undefined ? {} : { input });
    return ok(r) ? r.stdout : null;
  };
  /** A GraphQL call through gh; `repo` adds the repository as $owner and $name. Null on failure. */
  const graphql = (query, vars = {}, repo = false) => {
    const args = ['api', 'graphql', '-f', `query=${query}`];
    if (repo) args.push('-F', 'owner={owner}', '-F', 'name={repo}');
    for (const [k, v] of Object.entries(vars))
      args.push(typeof v === 'number' ? '-F' : '-f', `${k}=${v}`);
    const out = gh(args);
    try {
      return out === null ? null : (JSON.parse(out).data ?? null);
    } catch {
      return null;
    }
  };
  /**
   * The repository's discussions, the Intents category among its categories: null when unreadable.
   * HUBR-7: a team whose hosted provider keeps its intents, and that mirrors none to Discussions, has
   * none here to read (`kept`).
   */
  const discussions = () => {
    if (!team.intents)
      return { repoId: null, enabled: false, category: null, intents: [], kept: true };
    const d = graphql(
      `
        query ($owner: String!, $name: String!) {
          repository(owner: $owner, name: $name) {
            id
            hasDiscussionsEnabled
            discussionCategories(first: 50) {
              nodes {
                id
                name
              }
            }
            discussions(first: 50, orderBy: { field: UPDATED_AT, direction: DESC }) {
              nodes {
                id
                number
                title
                body
                url
                createdAt
                closed
                closedAt
                stateReason
                author {
                  login
                }
                category {
                  name
                }
              }
            }
          }
        }
      `,
      {},
      true,
    );
    const repo = d?.repository;
    if (!repo) return null;
    const category =
      repo.discussionCategories.nodes.find(
        (c) => c.name.toLowerCase() === team.intents.toLowerCase(),
      ) ?? null;
    return {
      repoId: repo.id,
      enabled: repo.hasDiscussionsEnabled,
      category,
      intents: repo.discussions.nodes.filter((n) => n.category?.name === category?.name),
    };
  };
  const noCategory = (found) =>
    found.enabled
      ? `This repository has no "${team.intents}" discussion category, and GitHub doesn't let a tool create one. Add it once in the repository's Settings › Discussions (an "Open-ended discussion" category named ${team.intents}), then raise the intent again.`
      : `Discussions are off for this repository. Turn them on in its Settings › Features, add a "${team.intents}" category, then raise the intent again.`;
  /** Fetch every claim on the shared repository, or null when it can't be reached. */
  const fetchClaims = () => {
    const fetched = git(['fetch', '--prune', '--quiet', 'origin', `+${CLAIMS}/*:${SEEN}/*`]);
    if (!ok(fetched)) return null;
    const listed = git([
      'for-each-ref',
      '--format=%(objectname)%00%(contents)%1e',
      `${SEEN}/`,
    ]).stdout;
    return listed
      .split('\x1e')
      .map((r) => r.replace(/^\n/, ''))
      .filter(Boolean)
      .map((r) => {
        const [sha, message] = r.split('\0');
        const claim = claimOf(message.trim());
        return claim ? { ...claim, sha } : null;
      })
      .filter(Boolean);
  };
  const unreachable = (why) => ({ ok: false, unreachable: true, why });
  const notReached = () =>
    unreachable("The shared repository (origin) can't be reached, so claims can't be checked.");
  /** Push `sha` to a claim's ref only if the ref is still `expect` ('' for not there yet). */
  const pushClaim = (story, sha, expect) =>
    git([
      'push',
      '--quiet',
      `--force-with-lease=${CLAIMS}/${story}:${expect}`,
      'origin',
      sha ? `${sha}:${CLAIMS}/${story}` : `:${CLAIMS}/${story}`,
    ]);
  const me = () => whoami(root);
  /**
   * TEAM-6: commits on the shared repository's branches since `at`, by the person who made them (their
   * GitHub handle from a noreply address, otherwise their name): [{ at, by, kind: 'pushed', text }].
   */
  const pushesSince = (at) => {
    if (!ok(git(['fetch', '--prune', '--quiet', 'origin']))) return [];
    const out = [];
    const branches = git(['for-each-ref', '--format=%(refname:lstrip=3)', 'refs/remotes/origin/'])
      .stdout.split('\n')
      .filter((b) => b && b !== 'HEAD');
    // A branch's own commits, not the default branch's it started from.
    const head = git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).stdout.trim();
    const main = head
      ? head.replace(/^origin\//, '')
      : branches.includes('main')
        ? 'main'
        : 'master';
    for (const branch of branches) {
      const log = git([
        'log',
        `refs/remotes/origin/${branch}`,
        ...(branch !== main && branches.includes(main)
          ? ['--not', `refs/remotes/origin/${main}`]
          : []),
        '--no-merges',
        `--since=@${Math.floor(at / 1000)}`,
        '--format=%ae%x00%an%x00%ct',
      ]).stdout;
      const byPerson = new Map();
      for (const line of log.split('\n').filter(Boolean)) {
        const [email, name, unix] = line.split('\0');
        // git's --since is to the second; the last read may have been later in the same second.
        if (Number(unix) * 1000 <= at) continue;
        const who = email.match(/^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/)?.[1] ?? name;
        const seen = byPerson.get(who) ?? { n: 0, at: 0 };
        byPerson.set(who, { n: seen.n + 1, at: Math.max(seen.at, Number(unix) * 1000) });
      }
      for (const [who, { n, at: when }] of byPerson)
        out.push({
          at: when,
          by: who,
          kind: 'pushed',
          text: `pushed ${n} commit${n === 1 ? '' : 's'} to ${branch}`,
        });
    }
    return out;
  };

  const provider = {
    whoami: () => ({ login: me() }),
    /** `intent`: the intent the story carries out (HUBR-2); a claim again keeps the one it has. */
    claim(story, lease = [], intent = null) {
      if (!isStoryId(story)) return { ok: false, why: `"${story}" isn't a story id.` };
      const by = me();
      if (!by) return { ok: false, why: 'Sign in to GitHub first (gh auth login).' };
      const claims = fetchClaims();
      if (!claims) return notReached();
      const held = claims.find((c) => c.story === story);
      if (held && held.by !== by) return { ok: false, holder: held };
      const at = new Date().toISOString();
      const email = `${by}@users.noreply.github.com`;
      const env = {
        ...process.env,
        GIT_AUTHOR_NAME: by,
        GIT_AUTHOR_EMAIL: email,
        GIT_COMMITTER_NAME: by,
        GIT_COMMITTER_EMAIL: email,
      };
      const tree = git(['mktree'], { input: '' }).stdout.trim();
      // A lease only grows while the story is open: a claim again adds to it.
      lease = [...new Set([...(held?.lease ?? []), ...lease])];
      const named = isIntentId(intent) ? intent : (held?.intent ?? null);
      const claim = { story, by, at, lease, ...(named ? { intent: named } : {}) };
      const sha = git(['commit-tree', tree, '-m', JSON.stringify(claim)], { env }).stdout.trim();
      const pushed = pushClaim(story, sha, held?.sha ?? '');
      if (!ok(pushed)) {
        // Someone claimed it between our fetch and push: say who.
        const now = fetchClaims();
        const holder = now?.find((c) => c.story === story);
        return holder && holder.by !== by ? { ok: false, holder } : notReached();
      }
      provider.forget();
      return { ok: true, claim };
    },
    /** `merged`: the story merged, so its claim ends whoever releases it. */
    release(story, { merged = false } = {}) {
      const by = me();
      const claims = fetchClaims();
      if (!claims) return notReached();
      const held = claims.find((c) => c.story === story);
      if (!held) return { ok: true, released: false };
      if (!merged && held.by !== by && by !== team.techLead)
        return {
          ok: false,
          holder: held,
          why: `${story} is ${held.by}'s claim: only they or the tech lead (${team.techLead}) can release it.`,
        };
      if (!ok(pushClaim(story, '', held.sha))) return notReached();
      provider.forget();
      return { ok: true, released: true, claim: held };
    },
    state({ fresh = false } = {}) {
      const cached = readCache(root);
      if (!fresh && cached && Date.now() - Date.parse(cached.at) < STATE_SECONDS * 1000)
        return cached;
      const claims = fetchClaims();
      // TEAM-9: when each story's branch was last pushed, from the shared repository's branches.
      const pushed = new Map();
      if (claims && ok(git(['fetch', '--prune', '--quiet', 'origin']))) {
        const refs = git([
          'for-each-ref',
          '--format=%(refname:lstrip=3) %(committerdate:unix)',
          'refs/remotes/origin/',
        ]).stdout;
        for (const line of refs.split('\n').filter(Boolean)) {
          const [branch, unix] = line.split(' ');
          const story = storyOfBranch(branch);
          if (story) pushed.set(story, Math.max(pushed.get(story) ?? 0, Number(unix) * 1000));
        }
      }
      const found = discussions();
      const intents = found ? found.intents.filter((n) => !n.closed) : null;
      const pulls = JSON.parse(
        gh([
          'pr',
          'list',
          '--state',
          'open',
          '--json',
          'number,title,author,headRefName,isDraft,updatedAt,url',
        ]) ?? 'null',
      );
      const who = me();
      const state = {
        at: new Date().toISOString(),
        reachable: Boolean(claims),
        github: Boolean(intents && pulls),
        me: who,
        // What coordinates the team, for the Team pane: GitHub itself, through refs and discussions.
        provider: {
          name: 'GitHub',
          live: false,
          detail: team.intents
            ? `claims are refs on origin, intents are discussions in "${team.intents}"`
            : 'claims are refs on origin; intents wait for the hosted provider',
        },
        // TEAM-13: what the team still needs set up for its claims and intents to work.
        setup: [
          ...(who ? [] : ["gh isn't signed in on this machine: run gh auth login."]),
          ...(claims ? [] : ["The shared repository (origin) can't be reached."]),
          ...(found && !found.category && !found.kept
            ? [noCategory(found).replace(/, then raise the intent again\.$/, '.')]
            : []),
        ],
        techLead: team.techLead,
        owners: team.owners,
        staleDays: team.staleDays,
        claims: claims
          ? claims.map(({ sha, ...c }) => withStaleness(c, pushed.get(c.story), team.staleDays))
          : (cached?.claims ?? []),
        intents: intents ? intents.map(intentOf) : (cached?.intents ?? []),
        pulls: pulls
          ? pulls.map((p) => ({
              number: p.number,
              title: p.title,
              by: p.author?.login ?? null,
              branch: p.headRefName,
              draft: p.isDraft,
              updated: p.updatedAt,
              url: p.url,
            }))
          : (cached?.pulls ?? []),
      };
      writeCache(root, state);
      return state;
    },
    intend(about, touches = []) {
      const by = me();
      if (!by) return { ok: false, why: 'Sign in to GitHub first (gh auth login).' };
      const found = discussions();
      if (!found) return unreachable("GitHub can't be reached, so the intent wasn't raised.");
      if (found.kept) return unreachable(KEPT);
      if (!found.category) return { ok: false, why: noCategory(found) };
      const body = `${touches.length ? `Touches: ${touches.join(', ')}\n\n` : ''}Raised with code-kit by @${by} before any code, so the team sees it first. The tech lead agrees, drops or marks it a duplicate here.`;
      const made = graphql(
        `
          mutation ($repo: ID!, $category: ID!, $title: String!, $body: String!) {
            createDiscussion(
              input: { repositoryId: $repo, categoryId: $category, title: $title, body: $body }
            ) {
              discussion {
                number
                url
              }
            }
          }
        `,
        { repo: found.repoId, category: found.category.id, title: about, body },
      );
      const d = made?.createDiscussion?.discussion;
      if (!d) return unreachable("GitHub refused the discussion, so the intent wasn't raised.");
      provider.forget();
      return { ok: true, intent: { id: d.number, by, about, touches, url: d.url, state: 'open' } };
    },
    /** TEAM-9: the tech lead hands a claim, with its lease, to someone else. */
    reassign(story, to) {
      const by = me();
      if (by !== team.techLead)
        return { ok: false, why: `Only the tech lead (${team.techLead}) reassigns a claim.` };
      if (!isHandle(to)) return { ok: false, why: `"${to}" isn't a GitHub handle.` };
      const claims = fetchClaims();
      if (!claims) return notReached();
      const held = claims.find((c) => c.story === story);
      if (!held) return { ok: false, why: `${story} isn't claimed.` };
      const at = new Date().toISOString();
      const email = `${by}@users.noreply.github.com`;
      const env = {
        ...process.env,
        GIT_AUTHOR_NAME: by,
        GIT_AUTHOR_EMAIL: email,
        GIT_COMMITTER_NAME: by,
        GIT_COMMITTER_EMAIL: email,
      };
      const tree = git(['mktree'], { input: '' }).stdout.trim();
      const message = JSON.stringify({
        story,
        by: to,
        at,
        lease: held.lease,
        ...(held.intent ? { intent: held.intent } : {}),
      });
      const sha = git(['commit-tree', tree, '-m', message], { env }).stdout.trim();
      if (!ok(pushClaim(story, sha, held.sha))) return notReached();
      provider.forget();
      return { ok: true, from: held.by, to };
    },
    /**
     * TEAM-6: what happened since `at` (ms), from the repository's activity on GitHub: [{ at, by, kind,
     * text }], oldest first. Kinds: pushed, branched, opened, merged, closed, reviewed, intended,
     * agreed, dropped. Null when GitHub can't be read.
     */
    since(at) {
      const raw = gh(['api', 'repos/{owner}/{repo}/events?per_page=100']);
      if (raw === null) return null;
      let events;
      try {
        events = JSON.parse(raw);
      } catch {
        return null;
      }
      // The pull requests themselves, for what GitHub's trimmed events leave out.
      const listed = JSON.parse(
        gh([
          'pr',
          'list',
          '--state',
          'all',
          '--limit',
          '100',
          '--json',
          'number,title,isDraft,mergedAt',
        ]) ?? '[]',
      );
      const pulls = Object.fromEntries(
        listed.map((x) => [
          x.number,
          { title: x.title, draft: x.isDraft, merged: Boolean(x.mergedAt) },
        ]),
      );
      // Pushes from git itself: GitHub's feed publishes them late, if at all, and without counts.
      const pushes = pushesSince(at);
      const found = discussions();
      return [
        ...activityOf(
          events.filter((e) => e.type !== 'PushEvent'),
          at,
          pulls,
        ),
        ...pushes,
        ...discussionActivity(found?.intents ?? [], at, team.techLead),
      ].sort((a, b) => a.at - b.at);
    },
    /** TEAM-10: one intent with its comments, for its decision record; null when unreadable. */
    intent(id) {
      if (!team.intents) return null;
      const d = graphql(
        `
          query ($owner: String!, $name: String!, $number: Int!) {
            repository(owner: $owner, name: $name) {
              discussion(number: $number) {
                number
                title
                body
                url
                createdAt
                closed
                closedAt
                stateReason
                author {
                  login
                }
                category {
                  name
                }
                comments(last: 20) {
                  nodes {
                    author {
                      login
                    }
                    body
                  }
                }
              }
            }
          }
        `,
        { number: Number(id) },
        true,
      );
      if (!d) return null;
      const found = d.repository?.discussion;
      if (!found || found.category?.name?.toLowerCase() !== team.intents.toLowerCase())
        return { missing: true };
      return { ...found, comments: found.comments?.nodes ?? found.comments ?? [] };
    },
    /** TEAM-5: the tech lead agrees an intent (resolved), drops it (outdated) or marks it a duplicate. */
    settle(id, outcome, why = '') {
      if (!team.intents) return unreachable(KEPT);
      const by = me();
      if (by !== team.techLead)
        return {
          ok: false,
          why: `Only the tech lead (${team.techLead}) agrees or drops an intent.`,
        };
      const d = graphql(
        `
          query ($owner: String!, $name: String!, $number: Int!) {
            repository(owner: $owner, name: $name) {
              discussion(number: $number) {
                id
                closed
                category {
                  name
                }
              }
            }
          }
        `,
        { number: Number(id) },
        true,
      );
      if (!d) return unreachable("GitHub can't be reached, so the intent wasn't settled.");
      const found = d.repository?.discussion;
      if (!found || found.category?.name?.toLowerCase() !== team.intents.toLowerCase())
        return { ok: false, why: `There's no intent #${id} in ${team.intents}.` };
      if (found.closed) return { ok: false, why: `Intent #${id} is already settled.` };
      const words = { agreed: 'Agreed', dropped: 'Dropped', duplicate: 'Marked a duplicate' }[
        outcome
      ];
      const said = `${words} by @${by}, the tech lead${why ? `: ${why}` : '.'}`;
      const reason = { agreed: 'RESOLVED', dropped: 'OUTDATED', duplicate: 'DUPLICATE' }[outcome];
      const commented = graphql(
        `
          mutation ($id: ID!, $body: String!) {
            addDiscussionComment(input: { discussionId: $id, body: $body }) {
              comment {
                id
              }
            }
          }
        `,
        { id: found.id, body: said },
      );
      const closed = graphql(
        `
          mutation ($id: ID!, $reason: DiscussionCloseReason!) {
            closeDiscussion(input: { discussionId: $id, reason: $reason }) {
              discussion {
                number
              }
            }
          }
        `,
        { id: found.id, reason },
      );
      if (!commented || !closed)
        return unreachable("GitHub can't be reached, so the intent wasn't settled.");
      provider.forget();
      return { ok: true, id: Number(id), outcome };
    },
    // HUBR-1: the free team mode has no server to report to; nothing is written anywhere.
    report: () => ({ ok: true, sent: false }),
    // STD-6: an organisation's standards come from a provider that keeps them; GitHub keeps none.
    standards: () => ({ ok: true, standards: [], waivers: [] }),
    forget: () => writeCache(root, null),
  };
  return provider;
}

function commandProvider(root, team, command) {
  const call = (op, input = {}) => {
    const r = runTree(`${command} ${op}`, {
      cwd: root,
      encoding: 'utf8',
      timeout: 30_000,
      input: JSON.stringify({ ...input, team }),
    });
    if (r.status !== 0)
      return {
        ok: false,
        unreachable: true,
        why: `The team provider (${command}) failed: ${(r.stderr || r.stdout || '').trim().split('\n')[0] || `exit ${r.status}`}`,
      };
    try {
      return JSON.parse(r.stdout);
    } catch {
      return {
        ok: false,
        unreachable: true,
        why: `The team provider (${command}) didn't answer JSON.`,
      };
    }
  };
  return {
    whoami: () => call('whoami'),
    claim: (story, lease = [], intent = null) =>
      call('claim', { story, lease, ...(isIntentId(intent) ? { intent } : {}) }),
    release: (story, { merged = false } = {}) => call('release', { story, merged }),
    state: ({ fresh = false } = {}) => {
      const s = call('state', { fresh });
      return s.unreachable
        ? { ...(readCache(root) ?? {}), reachable: false, why: s.why }
        : (writeCache(root, s), s);
    },
    intend: (about, touches = []) => call('intend', { about, touches }),
    settle: (id, outcome, why = '') => call('settle', { id, outcome, why }),
    reassign: (story, to) => call('reassign', { story, to }),
    intent: (id) => {
      const r = call('intent', { id });
      return r.unreachable ? null : r;
    },
    since: (at) => {
      const r = call('since', { at });
      return Array.isArray(r) ? r : null;
    },
    // HUBR-1: the project's facts, on stdin as the operation's input.
    report: (snapshot) => call('report', { snapshot }),
    // STD-6: the organisation's standards and the waivers it granted this project.
    standards: () => call('standards'),
    forget: () => writeCache(root, null),
  };
}

/** The team's state as last read, for the hooks and the mod between polls. */
/**
 * TEAM-1: the claimed stories whose branch has merged into `base`, by the merge commits' subjects
 * ("Merge web/st-12 into main", "Merge pull request #4 from owner/web/st-12"): their claims outlived their merge and end now. A commit that only
 * mentions a story doesn't end its claim.
 */
export function mergedClaims(root, claims, base) {
  if (!claims?.length) return [];
  const log = spawnSync('git', ['-C', root, 'log', base, '--merges', '--format=%s'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (log.status !== 0) return [];
  const merged = new Set(
    [...log.stdout.matchAll(/[\w.-]+\/(st-\d+)(?![\w-])/gi)].map((m) => m[1].toUpperCase()),
  );
  return claims.map((c) => c.story).filter((story) => merged.has(String(story).toUpperCase()));
}

export function readCache(root) {
  try {
    const s = JSON.parse(
      readFileSync(join(recordRoot(root), statePath(root, 'team.json')), 'utf8'),
    );
    return s && typeof s.at === 'string' ? s : null;
  } catch {
    return null;
  }
}

function writeCache(root, state) {
  try {
    mkdirSync(join(recordRoot(root), record(root).state), { recursive: true });
    writeFileSync(
      join(recordRoot(root), statePath(root, 'team.json')),
      JSON.stringify(state, null, 2) + '\n',
    );
  } catch {
    // a read-only checkout: read fresh next time
  }
}

// --- the rules (TEAM-1, TEAM-4) -----------------------------------------------------------------------

/** The lane that owns a file, by its paths. */
const laneOf = (rel, config) =>
  Object.keys(config.lanes).find((name) => {
    const { paths, exclude = [] } = config.lanes[name];
    return matchesAny(rel, paths) && !matchesAny(rel, exclude);
  }) ?? null;

/** The project's own lead paths: the plan, specs and contracts, without the kit's `.claude/**`. */
const techLeadPaths = (config) => config.lead.paths.filter((p) => p !== '.claude/**' && p !== '*');

/**
 * Why this person's agent may not write `rel`, as a team, or null. `actor` is the hooks' actor, `branch`
 * the checkout's branch, `me` the developer's handle, `state` the provider's last-read state. Only what
 * the config says is checked when the shared repository can't be reached (TEAM-8).
 */
export function teamRefusal({ actor, rel, branch, config, me, state }) {
  const team = teamOf(config);
  if (!team || !me) return null;
  const intend = `code-kit intend "<what you'd change, and why>" --touches ${rel}`;
  if (actor.kind === 'lead' && me !== team.techLead && matchesAny(rel, techLeadPaths(config)))
    return `${rel} is the tech lead's (${team.techLead}): the plan, specs and contracts change only in their sessions, so the team agrees a change before code is built on it. Raise it as an intent instead: ${intend}`;
  const owners = actor.kind === 'lane' ? team.owners[actor.lane] : null;
  if (owners && !owners.includes(me))
    return `The ${actor.lane} lane is ${owners.join(' and ')}'s, so agents in your session don't work it. Leave this story for them, or ask the tech lead (${team.techLead}) to change the lane's owners.`;
  if (!state || state.reachable === false) return null;
  const story = storyOfBranch(branch);
  const theirs = state.claims.find((c) => c.story === story && c.by !== me);
  const staleNote = (c) =>
    c.stale
      ? ` It's stale: nothing on it since ${String(c.active).slice(0, 10)}, so the tech lead may reassign it.`
      : '';
  if (theirs)
    return `${story} is ${theirs.by}'s claim, so this branch is their work. Ask ${theirs.by} or the tech lead (${team.techLead}) to release it before you work on it.${staleNote(theirs)}`;
  const fileLane = laneOf(rel, config);
  if (fileLane && team.owners[fileLane]?.includes(me)) return null;
  const leased = state.claims.find(
    (c) => c.by !== me && c.story !== story && c.lease.length && matchesAny(rel, c.lease),
  );
  if (leased)
    return `${rel} is leased by ${leased.by} for ${leased.story}, which is changing it now. Ask ${leased.by}, wait for ${leased.story} to merge, or raise what you need as an intent: ${intend}${staleNote(leased)}`;
  return null;
}

/**
 * TEAM-6: GitHub's repository events since `at` (ms) as plain sentences: [{ at, by, kind, text }],
 * oldest first. Events code-kit doesn't speak about (stars, forks, wiki edits) are left out.
 */
export function activityOf(events, at, pulls = {}) {
  const out = [];
  for (const e of Array.isArray(events) ? events : []) {
    const when = Date.parse(e.created_at);
    if (!(when > at)) continue;
    const by = e.actor?.login ?? 'someone';
    const p = e.payload ?? {};
    const add = (kind, text) => out.push({ at: when, by, kind, text });
    if (e.type === 'PushEvent' && String(p.ref).startsWith('refs/heads/')) {
      // GitHub's events no longer always carry the commit count: say it only when they do.
      const n = p.size ?? p.commits?.length ?? null;
      add(
        'pushed',
        `pushed ${n === null ? '' : `${n} commit${n === 1 ? '' : 's'} `}to ${p.ref.slice(11)}`,
      );
    } else if (e.type === 'CreateEvent' && p.ref_type === 'branch')
      add('branched', `started ${p.ref}`);
    else if (e.type === 'PullRequestEvent') {
      // GitHub's events are trimmed to the pull request's number and branches; its title, draft and
      // merged come from the pull requests themselves (`pulls`, by number), where the event lacks them.
      const pr = p.pull_request ?? {};
      const known = pulls[pr.number ?? p.number] ?? {};
      const title = pr.title ?? known.title;
      const name = `#${pr.number ?? p.number}${title ? ` ${title}` : ''}`;
      const draft = pr.draft ?? known.draft;
      const merged = pr.merged ?? known.merged;
      if (p.action === 'opened' || p.action === 'reopened')
        add('opened', `opened ${draft ? 'draft ' : ''}pull request ${name}`);
      else if (p.action === 'closed' && merged) add('merged', `merged ${name}`);
      else if (p.action === 'closed') add('closed', `closed ${name} without merging`);
      else if (p.action === 'ready_for_review') add('opened', `marked ${name} ready for review`);
    } else if (e.type === 'PullRequestReviewEvent') {
      const pr = p.pull_request ?? {};
      const title = pr.title ?? pulls[pr.number]?.title;
      const state = String(p.review?.state ?? '').toLowerCase();
      const how =
        state === 'approved'
          ? 'approved'
          : state === 'changes_requested'
            ? 'asked for changes on'
            : 'reviewed';
      add('reviewed', `${how} #${pr.number}${title ? ` ${title}` : ''}`);
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Claims taken and released between two reads: [{ by, kind: 'claimed'|'released', text }]. */
export function claimChanges(before = [], now = []) {
  const key = (c) => `${c.story}|${c.by}`;
  const was = new Map(before.map((c) => [key(c), c]));
  const is = new Map(now.map((c) => [key(c), c]));
  return [
    ...now
      .filter((c) => !was.has(key(c)))
      .map((c) => ({
        at: Date.parse(c.at),
        by: c.by,
        kind: 'claimed',
        text: `claimed ${c.story}`,
      })),
    ...before
      .filter((c) => !is.has(key(c)))
      .map((c) => ({
        at: Date.now(),
        by: c.by,
        kind: 'released',
        text: `${c.story} is no longer claimed by them`,
      })),
  ];
}

// --- the board (TEAM-12) -------------------------------------------------------------------------------

/**
 * TEAM-12: mirror the plan's stories onto the team's GitHub Project as draft items with text fields
 * (Lane, Claimed by, Stale, State), creating the fields and items it needs and editing only what
 * changed since the last sync. `stories` are the plan's, `claims` the team's. The board is a view:
 * claims stay refs. Returns { ok, created, edited } or { ok: false, why }.
 */
export function syncBoard(root, team, stories, claims) {
  const { owner, number } = team.board;
  const run = (args) =>
    spawnSync('gh', ['project', ...args], {
      cwd: root,
      encoding: 'utf8',
      timeout: 30_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const json = (args) => {
    const r = run([...args, '--format', 'json']);
    if (r.status !== 0) throw new Error((r.stderr || r.stdout || '').trim());
    return JSON.parse(r.stdout || 'null');
  };
  const at = ['--owner', owner];
  let cache = {};
  try {
    cache = JSON.parse(readFileSync(join(recordRoot(root), statePath(root, 'board.json')), 'utf8'));
  } catch {
    // first sync on this machine
  }
  const key = `${owner}/${number}`;
  if (cache.board !== key) cache = { board: key, items: {} };
  const save = () => {
    mkdirSync(join(recordRoot(root), record(root).state), { recursive: true });
    writeFileSync(
      join(recordRoot(root), statePath(root, 'board.json')),
      JSON.stringify(cache, null, 2) + '\n',
    );
  };
  let created = 0;
  let edited = 0;
  try {
    const project = json(['view', String(number), ...at]);
    const fields = new Map(
      (json(['field-list', String(number), ...at]).fields ?? []).map((f) => [f.name, f.id]),
    );
    for (const name of BOARD_FIELDS)
      if (!fields.has(name))
        fields.set(
          name,
          json(['field-create', String(number), ...at, '--name', name, '--data-type', 'TEXT']).id,
        );
    // Items made before this machine's cache: found by their story id, so nothing is doubled.
    if (stories.some((s) => !cache.items[s.id])) {
      for (const item of json(['item-list', String(number), ...at, '--limit', '1000']).items ??
        []) {
        const id = String(item.title ?? item.content?.title ?? '').split(' ')[0];
        // gh gives each item's field values under the field's name in lower case: what's there already
        // isn't written again.
        if (isStoryId(id) && !cache.items[id])
          cache.items[id] = {
            id: item.id,
            values: Object.fromEntries(
              BOARD_FIELDS.map((f) => [f, String(item[f.toLowerCase()] ?? '')]),
            ),
          };
      }
    }
    const byStory = new Map(claims.map((c) => [c.story, c]));
    for (const s of stories) {
      const now = boardValues(s, byStory.get(s.id));
      if (!cache.items[s.id]) {
        const item = json([
          'item-create',
          String(number),
          ...at,
          '--title',
          `${s.id} ${s.title ?? ''}`.trim(),
          '--body',
          s.requirements?.length ? `Requirements: ${s.requirements.join(', ')}` : '',
        ]);
        cache.items[s.id] = { id: item.id, values: {} };
        created += 1;
      }
      const entry = cache.items[s.id];
      for (const [field, value] of boardChanges(entry.values, now)) {
        const r = run([
          'item-edit',
          '--id',
          entry.id,
          '--project-id',
          project.id,
          '--field-id',
          fields.get(field),
          ...(value ? ['--text', value] : ['--clear']),
        ]);
        if (r.status !== 0) throw new Error((r.stderr || r.stdout || '').trim());
        entry.values[field] = value;
        edited += 1;
      }
      save();
    }
  } catch (e) {
    save();
    const why = String(e.message || e);
    return {
      ok: false,
      why:
        /scope|project/i.test(why) && /token|scope|permission|auth/i.test(why)
          ? 'Your gh sign-in needs the project permission to write to the board: run gh auth refresh -s project, then sync again.'
          : `The board couldn't be synced: ${why.split('\n')[0]}`,
    };
  }
  return { ok: true, created, edited };
}
