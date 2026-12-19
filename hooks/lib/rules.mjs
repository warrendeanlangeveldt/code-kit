// Who may write where, from the project's config. Shared by every hook.
//
// Actors:
// - a lane agent (its agent_type is a lane's "agent") writes only that lane's paths;
// - any other subagent (research, planning, review) is read-only, but for the paths any actor may write
//   (a card or a decision it records, code-kit's own state);
// - the main session in a worktree with a .lane file acts as that lane (a person running a lane);
// - the main session otherwise is the lead, who writes the lead's paths and delegates the rest;
// - a fork of the session (Claude Code's `fork` agent) is the session it was forked from;
// - code-kit's lead engineer (LEAN-13) writes the lead's paths for the lead, from a brief, and does
//   none of the lead's acts: no approving, asking, merging, queueing or pushing a protected branch.
// Protected paths are recorded in the approval log whenever they are committed; only the lead may
// write them without a person's approval.
//
// Approvals live in the project's main checkout, so a lane working in its own worktree sees the ones a
// person gives at the lead's terminal. One for a lane (`<lane>/<name>`) serves that lane only; one
// without a lane serves every actor. A person gives one with a `!` shell command, or, where the config
// sets `approvals.lead` (a person on a phone has no `!`), by saying so in chat for the lead to record
// with `code-kit approve`.
import { decisionScope } from './sessions.mjs';
import { projectOf } from './adapters/claude.mjs';
import {
  active,
  LANE_FILE,
  LAYOUTS,
  record,
  recordRoot,
  reportFile,
  specCheckFile,
  statePath,
} from './record.mjs';
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEPENDENCY_APPROVAL, isDependencyFile } from './dependencies.mjs';
import { globToRegExp, literalPath, matchesAny } from './glob.mjs';
import { CONFIG_FILE } from './config.mjs';
import { movedOnBranch } from './moves.mjs';
import { noteFor } from './standards.mjs';
import { remembered } from './readcache.mjs';
import { isPreviewFile } from './preview.mjs';

export const APPROVAL_LOG = active.approvalLog;
export const APPROVALS_DIR = active.approvals;
export const APPROVAL_MINUTES = 60;
// CARD-7: a request waits until it's answered or dropped, and at most a week, so a forgotten one doesn't linger.
export const REQUEST_DAYS = 7;
// A dependency approval lasts until the lane commits the install it allows (the story may resume
// hours later), and at most a week, so a forgotten one doesn't linger.
export const DEPENDENCY_APPROVAL_DAYS = 7;

/** How long an approval named `name` lasts, in minutes. */
export const approvalMinutes = (name) =>
  String(name).startsWith(DEPENDENCY_APPROVAL)
    ? DEPENDENCY_APPROVAL_DAYS * 24 * 60
    : APPROVAL_MINUTES;

/** How long approvals for `names` last, in words. */
export function approvalLifetime(names) {
  const list = [names].flat();
  return list.every((n) => String(n).startsWith(DEPENDENCY_APPROVAL))
    ? `until the install is committed, at most ${DEPENDENCY_APPROVAL_DAYS} days`
    : `for ${APPROVAL_MINUTES} minutes`;
}
export { LANE_FILE };
const NEVER_WRITABLE = [`${APPROVALS_DIR}/**`, APPROVAL_LOG];
export const CLI = fileURLToPath(new URL('../../bin/code-kit.mjs', import.meta.url));
// Marks an approval the lead recorded from chat, so the log shows how it was given.
export const RELAYED = '(given in chat, recorded by the lead)';
/** Marks an approval the person gave with a button in the code-kit pane (the mod). */
export const PANE = '(approved in the code-kit pane)';
/** Refusals a person's approval would allow, for the mod's band and `code-kit requests`. */
/** Every approval given through code-kit, and every one used up, kept for the history (CARD-6). */

/** The command the lead runs to record approvals a person gave in chat. */
/** Marks an approval the lead granted on its own, within `approvals.delegate`; `rule` names the rule. */
export const delegatedMark = (rule) => `(approved by the lead within the delegated rules: ${rule})`;

/** The command the lead runs to approve `names` itself, within the delegated rules (HELM-3: for a story). */
export const delegateCommand = (names, lane) =>
  `node "${CLI}" approve ${[names].flat().join(' ')}${lane ? ` --lane ${lane}` : ''} --delegated --story <ST-n> --reason "<${
    [names].flat().some((n) => String(n).startsWith(DEPENDENCY_APPROVAL))
      ? 'what the story needs it for, what the project already has, how it fits'
      : 'what the story needs the change for'
  }>"`;

/**
 * HELM-1, WHO-1: whether the lead grants approval `name` itself, by the project's delegated rules. A
 * package is the lead's where dependencies are delegated. WHO-2: a weakened test is the lead's on a lane's
 * branch, where tests are delegated, and the person's on the lead's own: nobody else reviews those.
 */
export function leadDecides(name, config, actor) {
  const rules = config?.approvals?.delegate;
  if (!rules) return false;
  // VIBE-2: under vibe, on the lead's own branches too.
  if (name === 'tests')
    return rules.tests === true && (actor?.kind === 'lane' || rules.own === true);
  if (String(name).startsWith(DEPENDENCY_APPROVAL)) return Boolean(rules.dependencies);
  return (rules.protected ?? []).includes(name);
}

/**
 * WHO-1: whether the lead needs an approval in force to change a file protected by `name` itself. Where
 * the person merges, they review the lead's change in the pull request, so it needs none. Where merges
 * are delegated to the lead nobody else sees it, so what the person keeps (not delegated to the lead)
 * needs the person's approval, as it would from a lane. The kit is the lead's to change either way: the
 * person approved the setup, and code-kit writes most of it.
 */
export const leadNeedsApproval = (name, config) =>
  name !== 'kit' &&
  Boolean(config?.approvals?.delegate?.merge) &&
  !leadDecides(name, config, { kind: 'lead' });

/**
 * Whether code-kit is being set up in `root`: its config is in the checkout, not ignored, and no commit
 * the repository has ever held it. The person approves the setup as init shows it, the specs, standards
 * and design register it protects included, so until the commit that switches code-kit on the lead
 * writes and commits them with no approval of their own. Once any commit has held the config it never
 * is again, even after a commit takes the config away.
 */
export function beforeSetup(root) {
  const git = (...args) => {
    try {
      return execFileSync('git', ['-C', root, ...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch {
      return null;
    }
  };
  if (!existsSync(join(root, CONFIG_FILE))) return false;
  if (git('check-ignore', '-q', CONFIG_FILE) !== null) return false;
  return git('log', '--all', '--format=%H', '-1', '--', CONFIG_FILE) === '';
}

/** HELM-2: whose decision approvals `names` are: the lead's when it may grant every one, else the person's. */
export const decidedBy = (names, config, actor) =>
  [names].flat().every((n) => leadDecides(n, config, actor)) ? 'lead' : 'person';

/**
 * HELM-2: what an actor refused for `names` does next, after the refusal's first line. A lane asks the
 * lead, never the person: with no `!` command where the lead decides. The lead approves its own call
 * on its merits. What the person decides is brought to them by the lead.
 */
export function askHowTo(names, actor, root, config, { allows, need } = {}) {
  const lane = actor?.kind === 'lane' ? actor.lane : undefined;
  const pkg = [names].flat().some((n) => String(n).startsWith(DEPENDENCY_APPROVAL));
  const brief =
    need ??
    (pkg
      ? 'the package, the story and requirement that need it, what the project already has that you checked, and anything lighter that would do'
      : 'the file, the story and requirement that need the change, and what you checked first');
  if (decidedBy(names, config, actor) === 'lead') {
    if (actor?.kind === 'lead')
      return `You decide this as the lead. Approve it only if the story's requirements need it${pkg ? ', nothing the project already depends on does the job, and it fits the principles and the layer it goes in' : ' and it keeps to the spec and the architecture'}:\n  Decided by the lead: ${delegateCommand(names)}`;
    return `The lead decides this, not the person. Hand the lead a change request and stop: ${brief}. The lead approves it, or tells you what to use instead.\n  Decided by the lead: ${delegateCommand(names, lane)}`;
  }
  if (actor?.kind === 'lead')
    return `This is the person's decision: ask them, with what it's for and your recommendation. They approve it with\n${approvalHowTo(names, actor, root, allows, config)}`;
  return `The person decides this, and the lead brings it to them. Hand the lead a change request and stop: ${brief}. Their approval is\n${approvalHowTo(names, actor, root, allows, config)}`;
}

export const relayCommand = (names, lane) =>
  `node "${CLI}" approve ${[names].flat().join(' ')}${lane ? ` --lane ${lane}` : ''} --reason "<the person's words>"`;

/**
 * The commands a person runs to approve `names` for `actor`, and what that allows. For a lane the
 * approval is that lane's; the folder is created here so the command works as written. With
 * `approvals.lead` on, the lead may record it instead, once the person approves in chat.
 */
export function approvalHowTo(names, actor, root, allows = 'these edits', config) {
  const dir = approvalsDir(root);
  const scoped = actor?.kind === 'lane' ? join(dir, actor.lane) : dir;
  try {
    mkdirSync(scoped, { recursive: true });
  } catch {
    // the command then fails visibly for the person, which says the same thing
  }
  const shown = relativeTo(projectDir(), scoped);
  const where = shown.startsWith('..') ? scoped : shown;
  const lines = [names].flat().map((n) => `  ! echo "<what you are approving>" > ${where}/${n}`);
  const whom = actor?.kind === 'lane' ? `the ${actor.lane} lane` : 'any agent';
  const relay = config?.approvals?.lead
    ? `\nOr, if the person approves in chat (no \`!\` on a phone), the lead records their words:\n  ${relayCommand(names, actor?.kind === 'lane' ? actor.lane : undefined)}`
    : '';
  const delegated = config?.approvals?.delegate
    ? `\nOr the lead approves it itself, if it's within the project's delegated rules (the command refuses anything outside them):\n  ${delegateCommand(names, actor?.kind === 'lane' ? actor.lane : undefined)}`
    : '';
  return (
    `${lines.join('\n')}\n` +
    `(a person runs it; the reason is recorded in ${APPROVAL_LOG}, and it allows ${allows} for ${whom}, ${approvalLifetime(names)})${relay}${delegated}`
  );
}

/** Records approvals a person gave in chat: the same files a `!` command writes, marked as relayed. */
export function grantApprovals(root, names, lane, reason, marks = {}, tool = 'claude') {
  const dir = lane ? join(approvalsDir(root), lane) : approvalsDir(root);
  if (record(root) === LAYOUTS.new) {
    for (const path of [dir, ...names.map((n) => join(dir, n))]) {
      if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink())
        throw Error('Remove the symbolic link at ' + path + ' before approving.');
    }
  }
  mkdirSync(dir, { recursive: true });
  const at = new Date().toISOString();
  const files = names.map((name) => {
    const file = join(dir, name);
    writeFileSync(file, `${reason.trim()} ${marks[name] ?? RELAYED}\n`);
    return file;
  });
  // In the neutral layout the committed history also records the decision itself.
  // No file is named here. Only the commit hook can link approval to a file change.
  if (record(root) === LAYOUTS.new) {
    const log = join(recordRoot(root), record(root).approvalLog);
    const grants = names.map((name) =>
      JSON.stringify({
        at,
        tool,
        kind: 'grant',
        approval: name,
        lane: lane ?? null,
        reason: reason.trim() + ' ' + (marks[name] ?? RELAYED),
      }),
    );
    appendFileSync(log, grants.join('\n') + '\n');
  }
  noteGiven(
    root,
    names.map((name) => ({
      at,
      tool,
      name,
      ...(lane ? { lane } : {}),
      reason: `${reason.trim()} ${marks[name] ?? RELAYED}`,
    })),
  );
  return files;
}

const givenFile = (root) =>
  join(mainWorktree(root), statePath(root, 'approvals-given.jsonl'));

function noteGiven(root, entries) {
  try {
    const file = givenFile(root);
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(
      file,
      entries.map((e) => `${JSON.stringify({ tool: 'claude', ...e })}\n`).join(''),
    );
  } catch {
    // the approval stands; only its history misses it
  }
}

/**
 * Why an approval for `name` given to `actor` lately isn't in force any more: used up by an earlier
 * commit, or out of time. A sentence for a refusal, or '' when none was given lately.
 */
export function approvalEnded(root, name, actor, now = Date.now()) {
  const lane = actor?.kind === 'lane' ? actor.lane : null;
  const last = approvalsGiven(root)
    .filter((e) => e.name === name && (!e.lane || e.lane === lane))
    .at(-1);
  if (!last?.at) return '';
  const at = (t) => new Date(t).toTimeString().slice(0, 5);
  const given = Date.parse(last.at);
  if (now - given > 24 * 3600_000) return '';
  if (last.usedAt)
    return ` The ${name} approval given at ${at(given)} was used up at ${at(last.usedAt)} by an earlier commit${last.usedBy ? ` (${last.usedBy})` : ''}, so another is needed.`;
  const ends = given + approvalMinutes(name) * 60_000;
  return now >= ends ? ` The ${name} approval given at ${at(given)} ran out at ${at(ends)}.` : '';
}

/** The approvals given through code-kit (and those used up), oldest first. */
export function approvalsGiven(root) {
  try {
    return readFileSync(givenFile(root), 'utf8')
      .split('\n')
      .filter(Boolean)
      .flatMap((l) => {
        try {
          return [{ tool: 'claude', ...JSON.parse(l) }];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
}

/** `path` with symlinks resolved, even if it doesn't exist yet (macOS /var → /private/var). */
export function realPath(path) {
  let dir = resolve(path);
  const rest = [];
  // basename, not a slice after dirname: dirname('/x') is '/', so slicing past it cut the name's first letter.
  while (!existsSync(dir)) {
    rest.unshift(basename(dir));
    dir = dirname(dir);
  }
  return join(realpathSync(dir), ...rest);
}

/** The session's project: the folder Claude Code was opened in. */
export const projectDir = () => realPath(projectOf());

/** The git worktree that contains `path` (walking up to an existing directory), or null. */
export function worktreeRoot(path) {
  let dir = resolve(path);
  while (!existsSync(dir)) dir = dirname(dir);
  if (statSync(dir).isFile()) dir = dirname(dir);
  try {
    const top = execFileSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return realPath(top.trim());
  } catch {
    return null;
  }
}

/** The project's worktrees: the main checkout plus any `git worktree add` or agent worktrees. */
export function projectWorktrees(project = projectDir()) {
  // READ-3: asked once per read; a copy each time, so no caller changes another's list.
  return [
    ...remembered(`worktrees ${resolve(project)}`, () => {
      try {
        return execFileSync('git', ['-C', project, 'worktree', 'list', '--porcelain'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        })
          .split('\n')
          .filter((l) => l.startsWith('worktree '))
          .map((l) => realPath(l.slice('worktree '.length)));
      } catch {
        return [project];
      }
    }),
  ];
}

/**
 * The project's main checkout: what `mainWorktree(project)` names, from one git call. Listing every
 * worktree and resolving each one's path took seconds in a project with dozens of them, on every hook that
 * only wanted the main checkout's record. A git folder that isn't the main checkout's own `.git` (a
 * separate git dir, a submodule) is asked the long way, so the answer is always the same.
 */
export function mainWorktree(project = projectDir()) {
  return remembered(`main worktree ${resolve(project)}`, () => {
    try {
      const common = execFileSync(
        'git',
        ['-C', project, 'rev-parse', '--path-format=absolute', '--git-common-dir'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      ).trim();
      if (basename(common) === '.git' && existsSync(common)) return realPath(dirname(common));
    } catch {
      // Not a repository: the long way says what it always said.
    }
    return projectWorktrees(project)[0] ?? project;
  });
}

/** The worktree of this project that the session's cwd is in, or null when it is elsewhere. */
export function sessionRoot(input, project = projectDir()) {
  const root = worktreeRoot(input.cwd || project);
  return root && projectWorktrees(project).includes(root) ? root : null;
}

/**
 * Claude Code's fork: a copy of the session's own conversation, working on for it in the background. It
 * isn't another agent, so it's the session it was forked from (the lead, or a person's lane), with the
 * same rights.
 */
export const FORK_AGENT = 'fork';
export const subagentOf = (input) =>
  input.agent?.type && input.agent?.type !== FORK_AGENT ? input.agent?.type : null;

/**
 * LEAN-13: the agent the lead starts for its own work (a contract, a plan or spec edit, shared config,
 * fixes on its own branches, a design comparison), from a brief rather than a copy of its conversation.
 * It's code-kit's (`code-kit:lead-engineer`), or a project's own of that name.
 */
export const LEAD_AGENT = 'lead-engineer';
export const isLeadAgent = (type) => new RegExp(`(^|:)${LEAD_AGENT}$`).test(String(type ?? ''));

/**
 * The checkout whose changes are this actor's own. A subagent works where its cwd is (often its own
 * worktree). The main session owns the checkout it was opened in, even when its shell has wandered
 * into an agent's worktree, whose in-progress edits are that agent's, not the lead's.
 */
export function actorRoot(input, project = projectDir()) {
  if (subagentOf(input)) return sessionRoot(input, project);
  return worktreeRoot(project) ?? project;
}

export const relativeTo = (root, path) =>
  relative(realPath(root), realPath(resolve(root, path)))
    .split('\\')
    .join('/');

export function currentBranch(root) {
  return execFileSync('git', ['-C', root, 'rev-parse', '--abbrev-ref', 'HEAD'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

/**
 * Who is acting: { kind: 'lead' | 'lane' | 'readonly', lane?, helper?, label }. `helper` marks the lead
 * engineer: the lead's paths, none of its acts.
 */
export function actorFor(input, root, config) {
  return { ...roleOf(input, root, config), tool: input.tool ?? 'claude' };
}
function roleOf(input, root, config) {
  // OWN-1: the session it acts in, whose decisions what it's refused become.
  const session = input.session ?? null;
  const agent = subagentOf(input);
  if (agent && isLeadAgent(agent))
    return { kind: 'lead', helper: true, label: `${agent} (the lead's work)`, session };
  if (agent) {
    const lane = Object.keys(config.lanes).find((l) => config.lanes[l].agent === agent);
    return lane
      ? { kind: 'lane', lane, label: `${agent} (${lane} lane)`, session }
      : { kind: 'readonly', label: agent, session };
  }
  const laneFile = join(root, LANE_FILE);
  if (existsSync(laneFile)) {
    const lane = readFileSync(laneFile, 'utf8').trim();
    return { kind: 'lane', lane, label: `${lane} lane worktree`, session };
  }
  return { kind: 'lead', label: 'lead session', session };
}

/** Where approvals live: the main checkout's approvals folder, shared by all of its worktrees. */
const approvalDirs = new Map();
export function approvalsDir(root) {
  if (!approvalDirs.has(root))
    approvalDirs.set(root, join(mainWorktree(root), record(root).approvals));
  return approvalDirs.get(root);
}

function ownedPaths(actor, config) {
  if (actor.kind === 'lead') return config.lead.paths;
  if (actor.kind === 'lane') return config.lanes[actor.lane]?.paths ?? [];
  return [];
}

/** Whether `rel` is the actor's own to write: its paths, or the paths any actor may write. */
export function owns(actor, rel, config) {
  // The paths any actor may write are a read-only agent's too: a card or a decision it records.
  if (matchesAny(rel, config.anyActor)) return true;
  if (actor.kind === 'readonly') return false;
  const excluded = actor.kind === 'lane' ? config.lanes[actor.lane]?.exclude : [];
  return matchesAny(rel, ownedPaths(actor, config)) && !matchesAny(rel, excluded);
}

/** An approval file's { reason, grantedAt } while fresh and explained, else null. */
function inForce(file) {
  // A plain file only: a link can point anywhere, at a file nobody wrote as an approval.
  let mtimeMs;
  try {
    const s = lstatSync(file);
    if (!s.isFile()) return null;
    mtimeMs = s.mtimeMs;
  } catch {
    return null;
  }
  if (Date.now() - mtimeMs >= approvalMinutes(basename(file)) * 60_000) return null;
  const reason = readFileSync(file, 'utf8').trim();
  return reason ? { reason, grantedAt: new Date(mtimeMs).toISOString() } : null;
}

/** The approval in force for `name` and `actor` (the actor's lane's own, or one for everyone), or null. */
export function approval(root, name, actor) {
  const dir = approvalsDir(root);
  const lane = actor?.kind === 'lane' ? inForce(join(dir, actor.lane, name)) : null;
  return lane ?? inForce(join(dir, name));
}

/** Uses up the approval in force for `name` and `actor`: a dependency approval, once its install is committed. */
export function useApproval(root, name, actor) {
  const dir = approvalsDir(root);
  for (const file of [
    ...(actor?.kind === 'lane' ? [join(dir, actor.lane, name)] : []),
    join(dir, name),
  ]) {
    const a = inForce(file);
    if (!a) continue;
    // Kept in the history, and as the answer to the request it was given for, once its file is gone.
    noteGiven(root, [
      {
        at: a.grantedAt,
        name,
        ...(file !== join(dir, name) ? { lane: actor.lane } : {}),
        reason: a.reason,
        usedAt: new Date().toISOString(),
        ...(actor?.tool ? { tool: actor.tool } : {}),
        ...(actor?.label ? { usedBy: actor.label } : {}),
      },
    ]);
    return rmSync(file, { force: true });
  }
}

/** A request's stable id: when it was asked, as the decisions list gives it. Unlike its number in the list, it doesn't move. */
export const requestId = (r) => `R:${r.at}`;
const requestsFile = (root) =>
  join(mainWorktree(root), statePath(root, 'requests.jsonl'));
const sameRequest = (a, b) =>
  a.actor === b.actor &&
  (Object.hasOwn(a, 'leadStream') || Object.hasOwn(b, 'leadStream')
    ? a.leadStream === b.leadStream
    : (a.session ?? null) === (b.session ?? null)) &&
  a.what === b.what &&
  [...a.names].sort().join() === [...b.names].sort().join();

/** Every line of the requests file: the requests, and the drops (`{ drop: true, of }`). */
function requestRecords(root) {
  try {
    return readFileSync(requestsFile(root), 'utf8')
      .split('\n')
      .filter(Boolean)
      .flatMap((l) => {
        try {
          return [{ tool: 'claude', ...JSON.parse(l) }];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
}

/** Every request recorded, oldest first; unreadable lines are skipped. */
export const readRequests = (root) => requestRecords(root).filter((r) => !r.drop);

/** CARD-7: whether a request was dropped (the person dismissed it, or the lead said it's no longer needed). */
// A drop written before drops carried the request's session (code-kit issue #78) matches it whatever its session.
const droppedIn = (drops, r) =>
  drops.some(
    (d) => d.of === r.at && sameRequest('session' in d ? d : { ...d, session: r.session }, r),
  );

/**
 * CARD-7: drops open requests: `which` is a request's id, its number in `openRequests`' order (1 is the
 * newest), or 'all'. By the person (`by: 'person'`, from the pane) or the lead, once nobody needs it.
 */
export function dropRequests(root, which, { by, via = null, reason = null }, now = Date.now()) {
  const open = openRequests(root, now);
  // A request's id (`R:<when it was asked>`, as `requests --json` and `read --json` show it) names the
  // request itself; a number only names a place in the list, which moves when another request comes or goes.
  const byId = String(which).startsWith('R:');
  const picked =
    which === 'all'
      ? open
      : byId
        ? open.filter((r) => requestId(r) === which)
        : [open[Number(which) - 1]].filter(Boolean);
  if (byId && picked.length > 1)
    return {
      ok: false,
      why: `${picked.length} open requests share the id ${which}; nothing was dropped. Drop them by number (code-kit requests lists them).`,
    };
  if (!picked.length)
    return {
      ok: false,
      why: byId
        ? `There's no open request ${which}: it was dropped or answered already, or it never was (code-kit requests lists the open ones).`
        : open.length
          ? `There's no open request ${which}: there are ${open.length} (code-kit requests lists them, newest first).`
          : 'No approval requests are open.',
    };
  const file = requestsFile(root);
  mkdirSync(dirname(file), { recursive: true });
  for (const r of picked)
    appendFileSync(
      file,
      `${JSON.stringify({ drop: true, of: r.at, actor: r.actor, session: r.session ?? null, leadStream: r.leadStream, names: r.names, what: r.what, by, via, reason, at: new Date(now).toISOString() })}\n`,
    );
  return { ok: true, dropped: picked };
}

/**
 * Records that `actor` was refused something the approvals `names` would allow, once: the same
 * actor, names and command or file while one is still open count as one request. Recording never
 * changes the refusal, so any failure here is ignored.
 */
export function recordRequest(root, actor, names, what, why, now = Date.now(), extra = {}) {
  // A read-only agent (a reviewer) is never approved to write: what it changed goes back, not to the
  // person as a request.
  if (actor?.kind === 'readonly') return;
  try {
    const request = {
      tool: actor?.tool ?? 'claude',
      at: new Date(now).toISOString(),
      actor: actor?.label ?? 'unknown',
      ...(actor?.kind === 'lane' ? { lane: actor.lane } : {}),
      ...(actor?.session ? { session: actor.session } : {}),
      ...decisionScope(root, actor?.session),
      names: [names].flat(),
      what: String(what).slice(0, 200),
      why: String(why).slice(0, 300),
      ...extra,
    };
    // The file's commits already made in the second it's asked, which don't answer it.
    const before = commitsFrom(root, request.what, request.at);
    if (before?.length) request.before = before;
    if (openRequests(root, now).some((r) => sameRequest(r, request))) return;
    const file = requestsFile(root);
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify(request)}\n`);
  } catch {
    // the refusal stands either way
  }
}

/**
 * CARD-7: requests nobody has answered yet, newest first: each waits until an approval answers it, its
 * file is committed by someone who could, or it's dropped, and at most REQUEST_DAYS.
 */
export function openRequests(root, now = Date.now()) {
  const open = [];
  const given = approvalsGiven(root);
  const drops = requestRecords(root).filter((r) => r.drop);
  // The newest of the same request speaks for it: an older copy doesn't come back once that's dropped.
  const seen = [];
  for (const r of readRequests(root).reverse()) {
    if (now - Date.parse(r.at) >= REQUEST_DAYS * 24 * 60 * 60_000) continue;
    if (seen.some((o) => sameRequest(o, r))) continue;
    seen.push(r);
    if (droppedIn(drops, r)) continue;
    // From before read-only agents stopped asking: only the lead and the lanes are ever approved.
    if (!r.lane && r.actor !== 'lead session') continue;
    const actor = r.lane ? { kind: 'lane', lane: r.lane } : { kind: 'lead' };
    if (r.names.every((n) => approval(root, n, actor))) continue;
    // Answered already: approved after it was asked (since expired, or used up by the commit it
    // allowed), or the file it named was committed since by someone who could.
    if (r.names.every((n) => grantedSince(root, given, n, r))) continue;
    if (committedSince(root, r)) continue;
    if (installedSince(root, r)) continue;
    open.push(r);
  }
  return open;
}

/** Whether `name` was approved for the request's lane (or for everyone) at or after it was asked. */
function grantedSince(root, given, name, r) {
  const asked = Date.parse(r.at);
  if (
    given.some(
      (g) => g.name === name && (!g.lane || g.lane === r.lane) && Date.parse(g.at) >= asked,
    )
  )
    return true;
  const dir = approvalsDir(root);
  return [...(r.lane ? [join(dir, r.lane, name)] : []), join(dir, name)].some((file) => {
    try {
      return statSync(file).isFile() && statSync(file).mtimeMs >= asked;
    } catch {
      return false;
    }
  });
}

/**
 * CARD-7: whether every package a dependency request named has since been added to a committed
 * manifest, on any branch: the install happened (approved, or run by the person themselves), so it no
 * longer waits.
 */
function installedSince(root, r) {
  if (!r.names.length || !r.names.every((n) => n.startsWith(DEPENDENCY_APPROVAL))) return false;
  return r.names.every((name) => {
    const pkg = name.slice(DEPENDENCY_APPROVAL.length).replaceAll('+', '/');
    try {
      const out = execFileSync(
        'git',
        [
          '-C',
          root,
          'log',
          '--all',
          '-1',
          '--format=%ct',
          `--since=@${Math.floor(Date.parse(r.at) / 1000)}`,
          `-S"${pkg}"`,
          '--',
          ':(glob)**/package.json',
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      );
      return Boolean(out.trim());
    } catch {
      return false;
    }
  });
}

/** The commits of `path`, on any branch, in or after the second `at` falls in; null when it isn't a path. */
function commitsFrom(root, path, at) {
  if (/\s/.test(path) || (!path.includes('/') && !path.includes('.'))) return null;
  // READ-3: asked once per read for each path and time.
  return [...remembered(`commits ${resolve(root)} ${path} ${at}`, () => commitsOf(root, path, at))];
}

function commitsOf(root, path, at) {
  try {
    return execFileSync(
      'git',
      [
        ...['-C', root, 'log', '--all', '--format=%H'],
        `--since=@${Math.floor(Date.parse(at) / 1000)}`,
        ...['--', literalPath(path)],
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    )
      .split('\n')
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Whether the file a request named has been committed, on any branch, since it was asked. Git dates are
 * whole seconds, so the commits already there in the second it was asked (the one before the refused
 * commit) are the request's `before`, and don't answer it.
 */
function committedSince(root, r) {
  const commits = commitsFrom(root, String(r.what), r.at);
  if (!commits) return false;
  const before = new Set(r.before ?? []);
  return commits.some((c) => !before.has(c));
}

/**
 * CARD-6: every approval given, newest first: { at, name, lane, reason, by, files, branches, used,
 * expired }. From the approvals given through code-kit, the approvals on disk (a person's own `!` echo
 * included), and the audit log in every worktree, so an approval shows before its branch merges.
 */
export function approvalHistory(root, now = Date.now()) {
  const grants = [];
  const near = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) < 2000;
  const add = (g) => {
    const found = grants.find(
      (x) => x.name === g.name && (x.lane ?? null) === (g.lane ?? null) && near(x.at, g.at),
    );
    if (found) {
      if (g.usedAt) found.used = true;
      return found;
    }
    const grant = {
      tool: g.tool ?? 'claude',
      at: g.at,
      name: g.name,
      lane: g.lane ?? null,
      reason: g.reason ?? '',
      files: [],
      branches: [],
      used: Boolean(g.usedAt),
    };
    grants.push(grant);
    return grant;
  };
  for (const g of approvalsGiven(root)) add(g);
  const dir = approvalsDir(root);
  const look = (folder, lane) => {
    let names = [];
    try {
      names = readdirSync(folder);
    } catch {
      return;
    }
    for (const name of names) {
      const file = join(folder, name);
      const st = statSync(file);
      if (st.isDirectory()) {
        if (!lane) look(file, name);
        continue;
      }
      add({
        at: new Date(st.mtimeMs).toISOString(),
        name,
        lane,
        reason: readFileSync(file, 'utf8').trim(),
      });
    }
  };
  look(dir, null);
  const seen = new Set();
  for (const tree of projectWorktrees(root).length ? projectWorktrees(root) : [root]) {
    let lines = [];
    try {
      lines = readFileSync(join(tree, APPROVAL_LOG), 'utf8').split('\n').filter(Boolean);
    } catch {
      continue;
    }
    for (const line of lines) {
      if (seen.has(line)) continue;
      seen.add(line);
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      if (!e.approval || e.approval === 'lead') continue;
      const grant =
        grants.find((x) => x.name === e.approval && near(x.at, e.grantedAt ?? e.at)) ??
        add({ at: e.grantedAt ?? e.at, name: e.approval, reason: e.reason });
      if (e.file && !grant.files.includes(e.file)) grant.files.push(e.file);
      if (e.branch && !grant.branches.includes(e.branch)) grant.branches.push(e.branch);
    }
  }
  return grants
    .map((g) => ({
      ...g,
      by: /within the delegated rules/.test(g.reason)
        ? 'the lead, within your delegated rules'
        : /given in chat, recorded by the lead/.test(g.reason)
          ? 'you, in chat'
          : /in the [\w -]+ pane/.test(g.reason)
            ? 'you, in the pane'
            : 'you',
      expired: g.used || now - Date.parse(g.at) >= approvalMinutes(g.name) * 60_000,
    }))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** Approvals in force now: [{ name, lane?, reason, grantedAt, minutesLeft }]. */
export function approvalsInForce(root, now = Date.now()) {
  const dir = approvalsDir(root);
  const found = [];
  const look = (folder, lane) => {
    let names = [];
    try {
      names = readdirSync(folder);
    } catch {
      return;
    }
    for (const name of names) {
      const file = join(folder, name);
      if (statSync(file).isDirectory()) {
        if (!lane) look(file, name);
        continue;
      }
      const a = inForce(file);
      if (!a) continue;
      const left = approvalMinutes(name) - (now - Date.parse(a.grantedAt)) / 60_000;
      found.push({
        name,
        ...(lane ? { lane } : {}),
        ...a,
        minutesLeft: Math.max(0, Math.floor(left)),
      });
    }
  };
  look(dir);
  return found;
}

/** The dependency approvals in force for `actor`: [{ name, reason, grantedAt }]. */
export function dependencyGrants(root, actor) {
  if (actor?.kind === 'readonly') return [];
  const dir = approvalsDir(root);
  const names = (d) => {
    try {
      return readdirSync(d).filter((n) => n.startsWith(DEPENDENCY_APPROVAL));
    } catch {
      return [];
    }
  };
  const scoped = actor?.kind === 'lane' ? names(join(dir, actor.lane)) : [];
  return [...new Set([...scoped, ...names(dir)])]
    .map((name) => ({ name, ...approval(root, name, actor) }))
    .filter((g) => g.reason);
}

/**
 * During a merge, whether `rel` is exactly as the incoming branch (MERGE_HEAD) has it: then its change
 * arrives with that branch's history, approvals and audit-log entries, not from the actor concluding
 * the merge. `staged` compares what will be committed; otherwise the working tree. A file both sides
 * delete counts too. verify still holds the branch to its rules afterwards.
 */
export function arrivesWithMerge(root, rel, { staged = false } = {}) {
  const run = (...args) => {
    try {
      return execFileSync('git', ['-C', root, ...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      return null;
    }
  };
  if (run('rev-parse', '--verify', '--quiet', 'MERGE_HEAD') === null) return false;
  const incoming = run('rev-parse', '--verify', '--quiet', `MERGE_HEAD:${rel}`);
  const mine = staged
    ? run('rev-parse', '--verify', '--quiet', `:${rel}`)
    : existsSync(join(root, rel))
      ? run('hash-object', '--', rel)
      : null;
  return incoming === mine;
}

/**
 * Whether a dependency approval lets `actor` change `rel`: a manifest or lockfile no other lane owns,
 * changed while the actor has a dependency approval in force. Installing a package rewrites them.
 */
export function dependencyChange(actor, rel, root, config) {
  if (!isDependencyFile(rel) || actor.kind === 'readonly') return false;
  const owner = laneOf(rel, config);
  if (owner && !(actor.kind === 'lane' && owner === actor.lane)) return false;
  return dependencyGrants(root, actor).length > 0;
}

/** The protected entry a repo-relative path falls under, or undefined. The log and state are not. */
export function protectedEntry(rel, config, paths = active) {
  if (rel === paths.approvalLog || matchesAny(rel, [`${paths.state}/**`])) return undefined;
  return config.protected.find((p) => globToRegExp(p.glob).test(rel));
}

/** Files that may hold secrets. An env file's template (`.env.example`, `.env.local.sample`) names
 * the variables without their values, so it's committed like any other file. */
export const SECRETS = (rel) =>
  (/(^|\/)\.env(\.|$)/.test(rel) && !/\.(example|sample|template|dist)$/.test(rel)) ||
  /(^|\/)secrets?\//.test(rel) ||
  /\.(pem|p8|p12|keystore|jks)$/.test(rel);

/** Why `actor` may not write `rel` (relative to worktree `root`), or null if allowed. */
export function writeProblem(actor, rel, root, config) {
  const paths = record(root);
  const alternate = paths === LAYOUTS.old ? LAYOUTS.new : LAYOUTS.old;
  const inside = (folder) => rel === folder || rel.startsWith(folder + '/');
  if (
    (alternate === LAYOUTS.new && inside(alternate.dir)) ||
    [
      alternate.config,
      alternate.approvalLog,
      alternate.draft,
      alternate.baseline,
      alternate.approvals,
      alternate.state,
    ].some(inside)
  )
    return rel + ' belongs to the other record. Only code-kit migrate moves the record.';
  if (paths === LAYOUTS.new) {
    if (inside(paths.config))
      return rel + ' is the project record. The lead uses code-kit init with the reviewed draft.';
    if (inside(paths.state))
      return (
        rel + ' is code-kit state. Use code-kit save-report or the command that owns this record.'
      );
    if (inside(paths.approvals) || inside(paths.approvalLog))
      return (
        rel +
        ' is the approval record. Use code-kit approve. Only the commit hook appends to the log.'
      );
    if (inside(paths.ignore) || inside(paths.attributes))
      return rel + ' is managed by code-kit. Run code-kit check to restore it.';
  }
  const approvals = approvalsDir(root);
  const target = realPath(resolve(root, rel));
  if (target === approvals || target.startsWith(`${approvals}/`))
    return `${rel} is an approval. Only a person creates approvals, with a \`!\` shell command.`;
  if (rel.startsWith('..'))
    return outsideAllowed(actor, rel, root, config) ? null : outsideProblem(actor, rel);
  if (SECRETS(rel))
    return `${rel} may hold secrets. Secrets never go in files an agent writes; use the secret store.`;
  if (rel === APPROVAL_LOG)
    return `${rel} is the approval audit log. Only the commit hook appends to it; nobody edits it.`;
  // POINT-4: what the person points at goes into a session's message; only their own tool writes it.
  if (matchesAny(rel, [`${statePath(root, 'pointing')}/**`]))
    return `${rel} is what the person points at, which goes with their next message. Only their own tool sets it; name the id in what you write instead.`;
  if (matchesAny(rel, NEVER_WRITABLE))
    return `${rel} is an approval. Only a person creates approvals, with a \`!\` shell command.`;
  // A package a person approved may change the manifests and lockfiles its install rewrites.
  if (dependencyChange(actor, rel, root, config)) return null;
  const guarded = protectedEntry(rel, config);
  if (actor.kind === 'readonly' && (guarded || !matchesAny(rel, config.anyActor)))
    return readonlyProblem(actor, rel);
  // The lead writes protected files without an approval where the person merges: they review them in
  // the pull request, and every committed change is in the audit log. Where the lead merges, what the
  // person keeps needs their approval (WHO-1). Anyone else needs an approval as well.
  const leadFree =
    actor.kind === 'lead' &&
    (!leadNeedsApproval(guarded?.approval, config) || (guarded && beforeSetup(root)));
  if (guarded && !leadFree && !approval(root, guarded.approval, actor)) {
    recordRequest(root, actor, guarded.approval, rel, guarded.why);
    const who =
      decidedBy(guarded.approval, config, actor) === 'lead'
        ? "the lead's approval"
        : "a person's approval";
    return `${rel} is ${guarded.why} and needs ${who}.${noteFor(root, config, { kind: 'protected', name: guarded.approval, glob: guarded.glob })} ${askHowTo(guarded.approval, actor, root, config)}`;
  }
  if (matchesAny(rel, config.anyActor)) return null;
  if (actor.kind === 'readonly') return readonlyProblem(actor, rel);
  if (!owns(actor, rel, config)) return ownershipProblem(actor, rel, config);
  const specs = actor.kind === 'lane' && config.docs?.specs;
  return (specs && specCheckProblem(rel, root)) || screenToWrite(rel, root, config);
}

/**
 * The design gate for a write. HAND-13: a screen this branch moved keeps its approved design, so the
 * register may still name the path it had; the branch's moves are only looked for when the gate would
 * refuse.
 */
function screenToWrite(rel, root, config) {
  if (!screenProblem(rel, root, config)) return null;
  return screenProblem(rel, root, config, movedOnBranch(root, config.branches?.protected?.[0]).was);
}

/** A read-only agent's write, refused, with how to undo one a command it ran made (a build, a generator). */
const readonlyProblem = (actor, rel) =>
  `${actor.label} is read-only; it may not write ${rel}. If a command you ran changed it (a build, a formatter or a code generator), put it back with git restore -- ${rel} (or delete it if it's new), and run such commands only in a throwaway worktree of the branch.`;

/**
 * Whether `rel` is in the folder Claude Code gives this session for its own temporary files
 * (`/tmp/claude-<uid>/<project>/<session id>/`: its scratchpad and its tool output), outside every
 * repository. A session's id is its own, so the folder is no other session's or project's.
 */
function inSessionTemp(actor, rel, root) {
  if (!actor.session || !/^[\w.-]+$/.test(actor.session)) return false;
  // `rel` is from the root's real path: /tmp is /private/tmp on macOS.
  const parts = resolve(realPath(root), rel)
    .replace(/^\/private(?=\/tmp\/)/, '')
    .split('/');
  return (
    parts[1] === 'tmp' &&
    /^claude-[^/]+$/.test(parts[2] ?? '') &&
    Boolean(parts[3]) &&
    parts[4] === actor.session &&
    parts.length > 5
  );
}

/** Why a write outside the repository is refused, and where the actor's temporary files go instead. */
function outsideProblem(actor, rel) {
  if (actor.kind === 'readonly')
    return `${rel} is outside the repository, and ${actor.label} is read-only: it writes no files, temporary ones included.`;
  const own = actor.session
    ? `this session's own scratchpad, the folder Claude Code gives it under /tmp/claude-<uid>/<project>/${actor.session}/scratchpad/`
    : "this session's own scratchpad, the folder Claude Code gives it under /tmp/claude-<uid>/<project>/<session id>/scratchpad/";
  return `${rel} is outside the repository. Temporary files (a probe, a throwaway harness) go in ${own}; another session's is not this one's to write.${actor.kind === 'lead' ? ' Anywhere else outside the repository is the config\'s "lead.outside".' : ''}`;
}

function outsideAllowed(actor, rel, root, config) {
  const target = resolve(root, rel);
  // The session's scratch files go where Claude Code's own do, outside every repository.
  if (actor.kind === 'lane' || actor.kind === 'lead') {
    if (inSessionTemp(actor, rel, root)) return true;
  }
  if (actor.kind !== 'lead') return false;
  return config.lead.outside.some((g) =>
    globToRegExp(resolve(root, g.replace(/^~(?=\/)/, homedir()))).test(target),
  );
}

function ownershipProblem(actor, rel, config) {
  const owner = ownerOf(rel, config);
  const where = owner ? ` (owned by the ${owner}).` : '.';
  const next =
    actor.kind === 'lead'
      ? `\nDelegate it: use the ${owner ?? 'matching'} agent, ideally in its own worktree.`
      : `\nWrite a short change request for the lead instead, and stop.`;
  return `The ${actor.label} may not write ${rel}${where}${next}`;
}

/** The lane whose paths hold `rel`, or null. */
export function laneOf(rel, config) {
  return (
    Object.entries(config.lanes).find(
      ([, { paths, exclude }]) => matchesAny(rel, paths) && !matchesAny(rel, exclude),
    )?.[0] ?? null
  );
}

/** The first line of `before` that `after` doesn't keep, in order, or null when it keeps them all. */
export function droppedLine(before, after) {
  const kept = (after ?? '').split('\n');
  let at = 0;
  for (const line of (before ?? '').split('\n')) {
    while (at < kept.length && kept[at] !== line) at++;
    if (at === kept.length) return line;
    at++;
  }
  return null;
}

/**
 * STRM-6: why a change to a shared list (an anyActor entry with `adds`) is refused, or null. Any lane
 * adds entries to one in its own branch, where its story needs them, with no change request to core;
 * changing or removing an entry already there is its owner's, as with any file it owns.
 */
export function sharedListProblem(actor, rel, before, after, config) {
  if (!matchesAny(rel, config.sharedLists ?? []) || before === null || after === null) return null;
  if (
    actor.kind === 'lane' &&
    matchesAny(rel, config.lanes[actor.lane]?.paths ?? []) &&
    !matchesAny(rel, config.lanes[actor.lane]?.exclude ?? [])
  )
    return null;
  if (actor.kind === 'lead' && matchesAny(rel, config.lead.paths)) return null;
  const dropped = droppedLine(before, after);
  if (dropped === null) return null;
  const owner = ownerOf(rel, config) ?? 'its owner';
  return `${rel} is a shared list: any lane adds entries to it, and only ${owner} changes or removes what's already there. This change ${dropped.trim() ? `changes or removes the line \`${dropped.trim().slice(0, 120)}\`` : 'takes out a blank line'}. Keep every existing line as it is and add yours beside them; if an existing entry must change, ask for it as a change to core.`;
}

/** Who reviews a change to a file any agent may write: the lane an anyActor entry names, else the lead. Null for other files. */
export function reviewerOf(rel, config) {
  if (!matchesAny(rel, config.anyActor)) return null;
  const named = (config.anyActorReviewers ?? []).find((e) => matchesAny(rel, [e.glob]));
  return named?.reviewer ?? 'lead';
}

export function ownerOf(rel, config) {
  const lane = laneOf(rel, config);
  if (lane) return `${lane} lane / ${config.lanes[lane].agent}`;
  return matchesAny(rel, config.lead.paths) ? 'lead' : null;
}

/**
 * LEAN-1: a lane's full report for its branch: what it did, the commands it ran and their output, its
 * questions. The lead's context gets a short hand-back naming this file, and reads it when it reviews.
 */
export function reportPath(root) {
  return reportFile(root, currentBranch(root));
}

// Lane work starts with the spec-check skill: its report for the branch must exist first.
export function specCheckPath(root) {
  return specCheckFile(root, currentBranch(root));
}

function specCheckProblem(rel, root) {
  let report;
  try {
    report = specCheckPath(root);
  } catch {
    return null; // not a git worktree: nothing to key the report on
  }
  if (rel === report) return null;
  // In the worktree, or in the main checkout, where it's kept when a worktree goes (#55).
  // A report without the table is named as such: the lane wrote one, and only its table is missing.
  let untabled = false;
  const read = (dir) => {
    const file = join(dir, report);
    if (!existsSync(file)) return false;
    if (/\|\s*Requirement\s*\|/i.test(readFileSync(file, 'utf8'))) return true;
    untabled = true;
    return false;
  };
  if ((record(root) === LAYOUTS.old && read(root)) || read(mainWorktree(root)))
    return null;
  if (untabled)
    return `${report} has no requirement table: the gate looks for the table's header row, which starts \`| Requirement |\` (that word, not an abbreviation), as the spec-check skill writes it. Rewrite the table with that header, one row per requirement, then continue.`;
  return `Run the spec-check skill before writing code on this branch. Save its report (the requirement table, questions and recommendation) to ${report}, then continue.`;
}

// Screens are designed first: a screen file can be written once the register holds its approved
// design as files (HAND-6). An entry naming only a design tool's artboard isn't one: no lane can read it.
// `was(rel)` gives the paths a moved screen had, which its entry may still name (HAND-13).
export function screenProblem(rel, root, config, was = () => []) {
  const gate = config.designGate;
  if (!gate) return null;
  const isScreen = gate.screens.some(
    (s) => globToRegExp(s.glob).test(rel) && !(s.not && new RegExp(s.not).test(rel)),
  );
  if (!isScreen) return null;
  // PREV-3: a preview entry draws a register screen, and the dev-only screen draws none: neither has a design.
  if (isPreviewFile(config, rel)) return null;
  let screens;
  try {
    screens = JSON.parse(readFileSync(join(root, gate.register), 'utf8')).screens ?? [];
  } catch {
    return `${gate.register} is missing or invalid, so no screen can be built yet.`;
  }
  // Handed over, as designs.mjs's handedOver() says: kept here, so the path guard loads no more than this.
  const paths = [rel, ...was(rel)];
  const listed = (Array.isArray(screens) ? screens : []).filter((s) => paths.includes(s?.file));
  if (listed.some((s) => Array.isArray(s.states) && s.states.length > 0)) return null;
  if (listed.length) {
    const s = listed[0];
    const tool =
      s.source?.tool ?? String(s.design ?? '').match(/^([a-z][\w-]*):/i)?.[1] ?? 'the design tool';
    return `${rel} is a screen, and its approved design${s.screen ? ` (${s.screen})` : ''} is only in ${tool}, not as files a lane can build from, so it can't be built yet.\nThe lead hands it over first with /code-kit:design --hand-over, which exports every state into design/ and rewrites its entry in ${gate.register}; then build it from those files. Until then, write a change request for the lead and work on what doesn't need the screen.`;
  }
  return `${rel} is a screen, and its design is not approved yet.\n${gate.howTo}\nOnce a person approves it, the lead adds { "file": "${rel}", ... } to ${gate.register}.\nIf you are moving a screen whose design is approved, move its file (\`git mv\`) rather than writing a new one: the design goes with it.\nIf this file draws no screen (a file router's hook, API route or middleware), the design gate's screens are too wide: hand the lead a change request to leave it out with the screen's "not" in designGate.screens, and work on what doesn't need it meanwhile.`;
}
