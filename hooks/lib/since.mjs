// READ-6 (docs/specs/34-a-read-for-another-tool.md): when each story entered the state it's in, from what
// code-kit already records, for a tool that shows "building since 10:42" or "done on Tuesday". No store
// of its own: the dispatch log, the merge queue's records, the reviews' send-backs, and git, asked in at
// most two batched calls however many stories there are.
import { execFileSync } from 'node:child_process';
import { dispatches } from './dispatches.mjs';
import { readQueue } from './queue.mjs';
import { sentBack } from './reviews.mjs';

const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function git(root, args) {
  try {
    return execFileSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return '';
  }
}

/**
 * Each story's `since`: Map(id → ISO time or null), from the stories as `buildStatus` gives them.
 * - in progress, review: its first dispatch in the dispatch log, or, when a review sent it back, the
 *   first dispatch at or after the latest send-back (the build it is in now started there); without
 *   one, the author time of the first commit its branch has ahead of the base;
 * - done: when the merge queue merged it (the record's `at`); without one, the base's merge commit
 *   naming its branch;
 * - sent back: the latest send-back's `at`;
 * - any other state: null.
 */
export function storySince(root, stories, base) {
  const since = new Map();
  const lead = (s) => ['in progress', 'review'].includes(s.state);
  const backs = stories.some((s) => s.state === 'sent back' || lead(s)) ? sentBack(root) : {};
  const dispatched = new Map();
  if (stories.some(lead))
    for (const d of dispatches(root)) {
      const at = Date.parse(d.at);
      if (Number.isFinite(at)) dispatched.set(d.story, [...(dispatched.get(d.story) ?? []), at]);
    }
  // The earliest dispatch at or after the story's latest send-back (all of them when it has none).
  const firstDispatch = new Map();
  for (const s of stories.filter(lead)) {
    const from = Date.parse(backs[s.branch]?.at);
    const times = (dispatched.get(s.id) ?? []).filter((t) => !Number.isFinite(from) || t >= from);
    if (times.length) firstDispatch.set(s.id, Math.min(...times));
  }
  const merged = new Map();
  if (stories.some((s) => s.state === 'done'))
    for (const e of readQueue(root))
      if (e.state === 'merged' && Date.parse(e.at)) merged.set(e.branch, Date.parse(e.at));

  const needMerge = stories.filter((s) => s.state === 'done' && !merged.has(s.branch));
  const needStart = stories.filter(
    (s) => lead(s) && !firstDispatch.has(s.id) && s.ref && s.ahead > 0,
  );
  const mergeTimes = needMerge.length
    ? git(root, ['log', '--merges', '--format=%ct%x09%s', base])
        .split('\n')
        .filter(Boolean)
        .map((l) => {
          const [t, ...subject] = l.split('\t');
          return { at: Number(t) * 1000, subject: subject.join('\t') };
        })
    : [];
  // One log across every branch: `--source` names the ref each commit was reached from.
  const firstCommit = new Map();
  if (needStart.length) {
    const byRef = new Map(needStart.map((s) => [s.ref, s.id]));
    for (const l of git(root, [
      'log',
      '--source',
      '--format=%at%x09%S',
      ...byRef.keys(),
      '--not',
      base,
    ])
      .split('\n')
      .filter(Boolean)) {
      const [t, ref] = l.split('\t');
      const id = byRef.get(ref);
      const at = Number(t) * 1000;
      if (id && !(firstCommit.get(id) <= at)) firstCommit.set(id, at);
    }
  }

  for (const s of stories) {
    let at = null;
    if (lead(s)) at = firstDispatch.get(s.id) ?? firstCommit.get(s.id) ?? null;
    else if (s.state === 'sent back') at = Date.parse(backs[s.branch]?.at);
    else if (s.state === 'done') {
      at =
        merged.get(s.branch) ??
        mergeTimes.find((m) =>
          new RegExp(`(^|[\\s'"])${escape(s.branch)}($|[\\s'"])`).test(m.subject),
        )?.at ??
        null;
    }
    since.set(s.id, iso(at));
  }
  return since;
}
