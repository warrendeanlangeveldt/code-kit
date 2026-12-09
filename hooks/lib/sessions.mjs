// Sessions as members of the team (docs/specs/23-the-team.md, SESS-1 to SESS-5). Several Claude Code
// sessions can work one project at once; each is a member, the person and the session, as spec 16 makes
// each developer one. One is the lead session (the loop runs there, dispatches start from it); the rest
// are working sessions, which stay quiet and record an ad hoc task, with the paths it leases, before
// they change code. A session's id is Claude Code's: `session_id` in hooks, `$.session.id()` in the mod,
// `CLAUDE_CODE_SESSION_ID` in every command an agent runs. Kept in the main checkout, one file per session,
// so every session and worktree on the machine reads the same: this is the local provider of SESS-1.
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { matchesAny } from './glob.mjs';
import { CLI, projectWorktrees } from './rules.mjs';
import { shortSession } from './laneclaims.mjs';
import { isHandle } from './teamfacts.mjs';
import { hasStreams, otherStreamsPlan, otherStreamsSpec } from './streams.mjs';

export { shortSession };
export const SESSIONS_DIR = '.claude/state/sessions';
/** A session seen within this is live; one not seen for longer has ended, whether or not it said so. */
export const SESSION_LIVE_MS = 15 * 60_000;
/** Hooks note that a session is still there at most this often. */
const SEEN_EVERY_MS = 60_000;
/** The uncommitted files a session wrote, kept for SESS-5: at most this many. */
const WROTE_KEPT = 500;
/** The file a session edits is noted again at most this often, unless it's another file. */
const EDITING_EVERY_MS = 30_000;
/** The code-kit a session runs, as it starts: the plugin can be updated while other sessions run. */
const KIT_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
  } catch {
    return null;
  }
})();

const main = (root) => projectWorktrees(root)[0] ?? root;
const dirOf = (root) => join(main(root), SESSIONS_DIR);
const safe = (id) => String(id).replace(/[^\w.-]/g, '_');
const fileOf = (root, id) => join(dirOf(root), `${safe(id)}.json`);

/** READ-5: where each session's turn is kept, one file per session, apart from its record, so a hook noting the turn never races one rewriting the record. */
export const TURNS_DIR = '.claude/state/turns';
export const TURN_STATES = ['working', 'idle', 'ended'];
const turnFileOf = (root, id) => join(main(root), TURNS_DIR, `${safe(id)}.json`);

/** READ-5: a session's turn, `{ state: 'working' | 'idle' | 'ended', since }`, as its hooks last noted it, or null if they never have. */
export function turnOf(root, id) {
  if (!id) return null;
  try {
    const t = JSON.parse(readFileSync(turnFileOf(root, id), 'utf8'));
    return TURN_STATES.includes(t?.state) ? { state: t.state, since: t.since } : null;
  } catch {
    return null;
  }
}

/**
 * READ-5: notes that the session's turn is now `state`. The time it entered a state stays while it's
 * noted again in the same one. Written whole and moved into place, so a reader never sees half a file.
 */
export function noteTurn(root, id, state, now = Date.now()) {
  if (!id || !TURN_STATES.includes(state)) return null;
  const had = turnOf(root, id);
  if (had?.state === state) return had;
  const turn = { state, since: new Date(now).toISOString() };
  const file = turnFileOf(root, id);
  mkdirSync(join(file, '..'), { recursive: true });
  const part = `${file}.${process.pid}`;
  writeFileSync(part, `${JSON.stringify(turn)}\n`);
  renameSync(part, file);
  return turn;
}

/** The person at this machine by their GitHub login, when code-kit has it cached, or null. */
export function loginHere(root) {
  try {
    const cached = JSON.parse(readFileSync(join(main(root), '.claude/state/whoami.json'), 'utf8'));
    if (isHandle(cached?.login)) return cached.login;
  } catch {
    // not cached
  }
  return null;
}

/** The person at this machine: their GitHub login if code-kit has it cached, or the OS user. */
export function personHere(root) {
  const login = loginHere(root);
  if (login) return login;
  try {
    return userInfo().username || null;
  } catch {
    return null;
  }
}

/** SESS-1: who a claim, approval, question or decision belongs to: `<person>/<short id>`. */
export const memberOf = (record) =>
  record ? `${record.person ?? 'someone'}/${shortSession(record.id)}` : null;

export function readSession(root, id) {
  if (!id) return null;
  try {
    return JSON.parse(readFileSync(fileOf(root, id), 'utf8'));
  } catch {
    return null;
  }
}

function write(root, record) {
  mkdirSync(dirOf(root), { recursive: true });
  writeFileSync(fileOf(root, record.id), `${JSON.stringify(record)}\n`);
  return record;
}

const isLive = (r, now) => !r.ended && now - Date.parse(r.seen ?? r.started) < SESSION_LIVE_MS;

/** Every session the project has seen: [{ ...record, live }], the newest first. */
export function sessions(root, now = Date.now()) {
  let files = [];
  try {
    files = readdirSync(dirOf(root)).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  return files
    .flatMap((f) => {
      try {
        const r = JSON.parse(readFileSync(join(dirOf(root), f), 'utf8'));
        return r?.id ? [{ ...r, live: isLive(r, now) }] : [];
      } catch {
        return [];
      }
    })
    .sort((a, b) => Date.parse(b.started) - Date.parse(a.started));
}

const leads = (root, now) => sessions(root, now).filter((s) => s.live && s.role === 'lead');

/**
 * SESS-2, STRM-2: the live lead session of `stream`, or null: the session leading that stream, or else
 * one leading with no stream of its own, which leads every stream that has no lead (and the whole project
 * without streams).
 */
export const leadSession = (root, now = Date.now(), stream = null) => {
  const live = leads(root, now);
  return (
    (stream ? live.find((s) => (s.stream ?? null) === stream) : null) ??
    live.find((s) => !s.stream) ??
    (stream ? null : (live[0] ?? null))
  );
};

/** STRM-2: the live session leading exactly `stream` (null: leading with no stream of its own), or null. */
const ownLead = (root, now, stream) =>
  leads(root, now).find((s) => (s.stream ?? null) === (stream ?? null)) ?? null;

/** STRM-2: every live lead session: [{ ...record }], the longest-leading first. */
export const leadSessions = (root, now = Date.now()) =>
  leads(root, now).sort(
    (a, b) => Date.parse(a.leadSince ?? a.started) - Date.parse(b.leadSince ?? b.started),
  );

/**
 * STRM-2: the lead that writes in the main checkout: the one leading longest. Every other stream's lead
 * works in a worktree of its own.
 */
export const mainCheckoutLead = (root, now = Date.now()) => leadSessions(root, now)[0] ?? null;

/**
 * SESS-2: a session starting (or resumed). It's the lead when no other live session is; otherwise a
 * working session. A resumed session keeps the role it had, unless it was the lead and another session
 * has led since. `model` is the model it runs on, when Claude Code says (SessionStart's `model`); the
 * session also keeps its person's GitHub login, when code-kit knows it, and the code-kit it runs.
 */
export function startSession(root, id, now = Date.now(), { model = null } = {}) {
  const at = new Date(now).toISOString();
  const had = readSession(root, id);
  // STRM-2: a session of a stream leads it when nobody else does; one with no stream yet leads only when
  // no session leads anything.
  const stream = had?.stream ?? null;
  const lead = stream ? ownLead(root, now, stream) : (leads(root, now)[0] ?? null);
  const role = lead && lead.id !== id ? 'working' : 'lead';
  return write(root, {
    id,
    person: had?.person ?? personHere(root),
    login: loginHere(root) ?? had?.login ?? null,
    stream,
    role,
    leadSince:
      role === 'lead' ? (had?.role === 'lead' && had.leadSince ? had.leadSince : at) : null,
    started: had?.started ?? at,
    seen: at,
    ended: null,
    task: had?.task ?? null,
    wrote: had?.wrote ?? [],
    model: model ?? had?.model ?? null,
    codeKit: KIT_VERSION,
    editing: had?.editing ?? null,
  });
}

/**
 * A hook saw the session act: it's still there. A session code-kit hadn't seen starts here. `facts()`
 * gives what's read only when the record is written (the model it runs on now), at most once a minute.
 */
export function seeSession(root, id, now = Date.now(), facts = () => ({})) {
  if (!id) return null;
  const had = readSession(root, id);
  if (!had || had.ended) return startSession(root, id, now, facts());
  // A lead that went quiet past SESSION_LIVE_MS, while another session took its stream's lead, works now.
  const lead = had.role === 'lead' ? ownLead(root, now, had.stream ?? null) : null;
  const demoted = lead && lead.id !== id;
  if (!demoted && now - Date.parse(had.seen) < SEEN_EVERY_MS) return had;
  const { model } = facts();
  return write(root, {
    ...had,
    seen: new Date(now).toISOString(),
    ...(demoted ? { role: 'working', leadSince: null } : {}),
    ...(model ? { model } : {}),
  });
}

/**
 * The file the session last edited, in any of the project's checkouts: { path, at }, for the team
 * provider's presence and the report. `rel` is relative to the checkout it's in.
 */
export function noteEditing(root, id, rel, now = Date.now()) {
  if (!id || !rel) return;
  const had = readSession(root, id) ?? startSession(root, id, now);
  const was = had.editing;
  if (was?.path === rel && now - Date.parse(was.at) < EDITING_EVERY_MS) return;
  write(root, { ...had, editing: { path: rel, at: new Date(now).toISOString() } });
}

/** The session ended: it's no longer live, and leads nothing. Its task stays, stale, for SESS-4. */
export function endSession(root, id, now = Date.now()) {
  const had = readSession(root, id);
  if (!had) return null;
  return write(root, { ...had, ended: new Date(now).toISOString() });
}

/**
 * SESS-2, STRM-2: the person chose this session to lead `stream` (or, with none, the project, or the
 * stream it already belongs to): it does, and the session that led that stream becomes a working one.
 * The leads of other streams lead on.
 */
export function makeLead(root, id, now = Date.now(), stream = undefined) {
  const had = readSession(root, id) ?? startSession(root, id, now);
  const mine = stream === undefined ? (had.stream ?? null) : stream;
  for (const s of sessions(root, now))
    if (s.role === 'lead' && s.id !== id && (s.stream ?? null) === mine)
      write(root, { ...strip(s), role: 'working', leadSince: null });
  const at = new Date(now).toISOString();
  return write(root, {
    ...had,
    stream: mine,
    role: 'lead',
    leadSince:
      had.role === 'lead' && (had.stream ?? null) === mine && had.leadSince ? had.leadSince : at,
    seen: at,
    ended: null,
  });
}

/** STRM-2: a working session joins `stream`: its task and next step are that stream's. */
export function joinStream(root, id, stream, now = Date.now()) {
  const had = readSession(root, id) ?? startSession(root, id, now);
  if (had.role === 'lead' && (had.stream ?? null) !== stream)
    return makeLead(root, id, now, stream);
  return write(root, { ...had, stream });
}

const strip = ({ live: _live, ...r }) => r;

/** SESS-4: the session's task: { title, paths, branch, started }, or null to end it. */
export function setTask(root, id, task, now = Date.now()) {
  const had = readSession(root, id) ?? startSession(root, id, now);
  return write(root, {
    ...had,
    task: task ? { ...task, started: had.task?.started ?? new Date(now).toISOString() } : null,
  });
}

/**
 * SESS-4: `taker` takes over the task of the session `from` (by its id or short id): the task, and its
 * decisions with it (OWN-4), move to the session running the command. { ok, task, from } or { ok: false, why }.
 */
export function takeTask(root, from, taker, now = Date.now()) {
  const source = sessions(root, now).find((s) => s.id === from || shortSession(s.id) === from);
  if (!source?.task) return { ok: false, why: `No session ${from} has a task.` };
  if (source.id === taker) return { ok: false, why: 'That task is already this session’s.' };
  if (source.live)
    return {
      ok: false,
      why: `Session ${shortSession(source.id)} is still working on it; ask it to finish with \`code-kit task done\` first.`,
    };
  write(root, { ...strip(source), task: null });
  const took = setTask(root, taker, source.task, now);
  // OWN-4: the task's decisions come with it.
  write(root, {
    ...took,
    took: [...new Set([...(took.took ?? []), source.id, ...(source.took ?? [])])],
  });
  return { ok: true, task: source.task, from: source };
}

/**
 * SESS-4: why `session` may not write `rel`, because another live session's task leases it, or null.
 * A stale task (its session has ended) leases nothing.
 */
export function taskRefusal(root, session, rel, now = Date.now()) {
  const other = sessions(root, now).find(
    (s) => s.live && s.id !== session && s.task?.paths?.length && matchesAny(rel, s.task.paths),
  );
  if (!other) return null;
  return `${rel} is leased by another session (${memberOf(other)}), working on "${other.task.title}". Leave it to that session, wait until it finishes (\`code-kit task done\` there), or work on something else.`;
}

/** SESS-5: a file a session wrote in a checkout, kept while it may still be uncommitted. */
export function noteWrite(root, id, rel, now = Date.now()) {
  if (!id || !rel) return;
  const had = readSession(root, id) ?? startSession(root, id, now);
  const wrote = [rel, ...(had.wrote ?? []).filter((f) => f !== rel)].slice(0, WROTE_KEPT);
  if (wrote.join('\n') === (had.wrote ?? []).join('\n')) return;
  write(root, { ...had, wrote });
}

/** SESS-5: the sessions, other than `session`, that wrote each of `files`: { file: [record] }. */
export function writersOf(root, files, session = null, now = Date.now()) {
  const all = sessions(root, now).filter((s) => s.id !== session);
  return Object.fromEntries(
    files
      .map((f) => [f, all.filter((s) => (s.wrote ?? []).includes(f))])
      .filter(([, w]) => w.length),
  );
}

/**
 * SESS-4, SESS-5: why this write may not happen because of the sessions working the project, or null.
 * Another live session's task leases the path; or this is a working session's own main agent, which
 * writes in a worktree of its own (the main checkout is every session's) and records its task first.
 * code-kit's state, and paths outside the project, are never held back.
 */
export function sessionWriteProblem({ project, root, rel, actor, session, now = Date.now() }) {
  if (!session || !rel || rel.startsWith('..') || rel.startsWith('.claude/state/')) return null;
  const leased = taskRefusal(project, session, rel, now);
  if (leased) return leased;
  const me = readSession(project, session);
  if (actor?.kind !== 'lead') return null;
  // STRM-2: one lead writes in the main checkout; every other stream's lead works in its own worktree.
  if (me?.role === 'lead' && root === main(project)) {
    const holder = mainCheckoutLead(project, now);
    if (holder && holder.id !== session)
      return `${rel} is in the main checkout, where the ${holder.stream ?? 'project'} lead (${memberOf(holder)}) works: two leads in one checkout block each other's git. Lead the ${me.stream ?? 'project'} stream from a worktree of your own on its lead branch (lead/${me.stream ?? 'work'}): start the session with \`claude --worktree\`, or move it into one (EnterWorktree).`;
    return null;
  }
  if (me?.role !== 'working') return null;
  if (root === main(project))
    return `this is a working session (another session leads the project), and ${rel} is in the main checkout, which every session shares: your uncommitted files there would block the other sessions' git. Work in a worktree of your own: start the session with \`claude --worktree\`, or move it into one (EnterWorktree), then record your task and go on.`;
  if (!me.task)
    return `this is a working session (another session leads the project): record what you're doing before you change code, so the other sessions see it and leave your files alone:\n  node "${CLI}" task "<what you're doing, in a line>" --touches "<globs of the paths you'll change>"`;
  return null;
}

/**
 * STRM-4: why a stream's lead may not write `rel`: another stream's plan or spec is that stream's
 * lead's. A lead with no stream of its own, and every other actor, are judged as before.
 */
export function streamWriteProblem(project, config, actor, rel, session, now = Date.now()) {
  if (actor?.kind !== 'lead' || !session || !rel || !hasStreams(config)) return null;
  const me = readSession(project, session);
  if (me?.role !== 'lead') return null;
  const theirs =
    otherStreamsPlan(config, rel, me.stream) ?? otherStreamsSpec(config, rel, me.stream);
  if (!theirs) return null;
  const lead = leadSession(project, now, theirs);
  // A lead with no stream of its own writes the plans of the streams without a lead of theirs.
  if (!me.stream && !(lead?.stream === theirs && lead.id !== session)) return null;
  return `${rel} is the ${theirs} stream's${lead && lead.stream === theirs ? `, led by ${memberOf(lead)}` : ''}, and this session leads ${me.stream ?? 'the streams without a lead of their own'}. Each stream's lead writes its own plan and specs. Ask the ${theirs} lead for the change, or, for something both streams need from core, \`node "${CLI}" core ask "<what>" --story <ST-n>\`.`;
}
