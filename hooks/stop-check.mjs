#!/usr/bin/env node
// Stop / SubagentStop: before an actor finishes, run the checks that prove the work rather than
// asking it to. Read-only agents are skipped. Order: ownership audit, layer rules on changed files,
// then each of the project's checks whose files changed; a lane finishes with its work committed.
import { record, statePath } from './lib/record.mjs';
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { headOf } from './lib/events.mjs';
import { join } from 'node:path';
import { loadBaseline, newProblems } from './lib/baseline.mjs';
import { runChecks } from './lib/checks.mjs';
import { noteLimit, noteTurnEnd } from './lib/cloud.mjs';
import { noteTurn } from './lib/sessions.mjs';
import { noteFinish } from './lib/lead.mjs';
import { block, start } from './lib/hook.mjs';
import { brokenLayerRule, layerProblems } from './lib/layers.mjs';
import { noteFor } from './lib/standards.mjs';
import { actorFor, actorRoot, currentBranch, reportPath } from './lib/rules.mjs';
import { storyOfBranch } from './lib/teamfacts.mjs';
import { releaseLane } from './lib/laneclaims.mjs';
import { auditProblems, changedFiles } from './lane-audit.mjs';

// CLOUD-7: on the project's machine, a turn ending means none of this agent's tool calls is running,
// whatever a refused one left noted. A machine made for a repository with no config yet notes it too.
const { input, project, config, error } = start({
  event: 'stop',
  first: (input, project) =>
    noteTurnEnd(project, { session: input.session, agent: input.agent?.id }),
});

// READ-5: the session's own Stop that lets the turn end (exit 0, however: checks passed, nothing to
// check, the same refusal given up on) makes it idle. A Stop this hook refuses (exit 2) sends Claude on
// with the turn, so it stays working. A lane agent's SubagentStop is its agent's, not the session's.
if (!input.agent?.id)
  process.on('exit', (code) => {
    if (code === 0)
      try {
        noteTurn(project, input.session, 'idle');
        noteFinish(project, input);
      } catch {
        // a read-only checkout: the turn goes unrecorded
      }
  });

// A turn Claude's API ended (its usage limit, an overload) didn't finish its work: there's nothing to
// check, a refusal would only prompt it into the same error, and a lane agent keeps its lane for the
// restart. CLOUD-8: where it was the usage limit, the project's machine keeps when the limit resets.
if (input.stoppedOn) {
  if (input.stoppedOn.resetsAt) noteLimit(project, input.stoppedOn.resetsAt);
  process.exit(0);
}

// SCHED-1: a lane agent whose finish goes through frees its lane for the next story. A refused finish
// (exit 2) keeps it: the agent carries on.
const finishingLane =
  input.agent?.id && config
    ? Object.entries(config.lanes).find(([, l]) => l.agent === input.agent?.type)?.[0]
    : null;
if (finishingLane)
  process.on('exit', (code) => {
    if (code === 0) releaseLane(project, finishingLane, { session: input.session ?? null });
  });

// Stop hooks share one `stop_hook_active` flag, so another plugin's block would make this check skip
// itself. Instead this hook remembers its own last block per session and agent. The same problem
// reported MAX_REPEATS times in a row means no progress: say so and let the finish through rather than
// loop. A different problem means progress, and counts from one again.
const MAX_REPEATS = 3;
// LEAN-1: the most a lane's hand-back holds.
const HAND_BACK_LINES = 10;
const HAND_BACK_CHARS = 1200;
const memory = join(
  project,
  statePath(project, 'stop-blocks'),
  `${input.session ?? 'session'}-${input.agent?.id ?? 'main'}`.replace(/[^\w.-]+/g, '_'),
);
const lastBlock = () => {
  try {
    return JSON.parse(readFileSync(memory, 'utf8'));
  } catch {
    return { message: null, count: 0 };
  }
};
const passed = () => {
  rmSync(memory, { force: true });
  process.exit(0);
};
const blockCounted = (message, checkInput) => {
  const last = lastBlock();
  const count = last.message === message && last.checkInput === checkInput ? last.count + 1 : 1;
  if (count > MAX_REPEATS) passed();
  mkdirSync(join(memory, '..'), { recursive: true });
  // Also what `code-kit stops` shows the person: whose finish was refused, when, and why.
  writeFileSync(
    memory,
    JSON.stringify({
      message,
      checkInput,
      count,
      session: input.session ?? null,
      agent: input.agent?.id ?? null,
      agentType: input.agent?.type ?? null,
      at: new Date().toISOString(),
    }),
  );
  const final =
    count === MAX_REPEATS
      ? `\n\n(code-kit has reported this ${count} times without progress; it won't block on it again. Tell the lead what is still failing.)`
      : '';
  block(`${message}${final}`);
};

if (error) blockCounted(error);

const root = actorRoot(input, project);
if (!root) passed();
const actor = actorFor(input, root, config);
if (actor.kind === 'readonly') passed();

const fail = (title, out = '', checkInput) =>
  blockCounted(`${title}\n\n${String(out).split('\n').slice(-60).join('\n')}`.trim(), checkInput);

const audit = auditProblems({ ...input, cwd: root }, config);
if (audit.length)
  fail('Uncommitted changes break the ownership rules; revert them:', audit.join('\n'));

const changed = changedFiles(root);
const baseline = loadBaseline(project);
const hash = createHash('sha256');
const layers = changed.flatMap((f) => {
  const path = join(root, f);
  const mode = lstatSync(path, { throwIfNoEntry: false })?.mode;
  const bytes = existsSync(path) ? readFileSync(path) : null;
  hash.update(JSON.stringify([f, mode, bytes?.length ?? null]));
  if (!bytes) return [];
  hash.update(bytes);
  return newProblems(f, layerProblems(f, bytes.toString('utf8'), config, { root }), baseline);
});
if (layers.length)
  fail(
    `Imports break the layer rules (${record(root).config} › layers):${noteFor(root, config, layers.map(brokenLayerRule))}`,
    layers.join('\n'),
  );

// Only repeat our own refusal during a Stop continuation. A fresh turn,
// another checkout or a changed input must run its checks independently.
const head = changed.length && input.session && headOf(root);
const checkInput = head
  ? hash
      .update(JSON.stringify([root, head, input.session, input.agent?.id, actor, config]))
      .digest('hex')
  : undefined;
if (input.stopRetry && checkInput) {
  const last = lastBlock();
  if (last.checkInput === checkInput && last.message) blockCounted(last.message, checkInput);
}
const { failure } = runChecks(config, changed, root, actor);
if (failure)
  fail(
    `${failure.title}${noteFor(root, config, { kind: 'check', name: failure.check })}`,
    failure.output,
    checkInput,
  );

// A lane hands back committed work on its own branch; the lead reviews and merges it.
if (actor.kind === 'lane' && changed.length) {
  fail(
    "Commit your work on your branch (stage only your lane's files; the message names the task, what changed and the proof), then finish:",
    changed.join('\n'),
    checkInput,
  );
}

// LEAN-1: the lead's context gets a short hand-back; the detail waits in a file it reads when it reviews.
if (actor.kind === 'lane' && storyOfBranch(currentBranch(root))) {
  const report = reportPath(root);
  // Written in the lane's worktree, or by its absolute path in the main checkout: either is found.
  if (!existsSync(join(root, report)) && !existsSync(join(project, report)))
    blockCounted(
      `Write your full report to ${report} before you finish: what you did and why, the spec section, the commands you ran with their output, what's left, and anything you need decided (with the choices, and any text you'd have pasted, such as a migration you can't write yet). Then finish with a short hand-back of at most ten lines: the story and branch, done or blocked, any decision the lead must make, and that report's path. Don't paste output or code into the hand-back; the lead reads the file when it reviews.`,
    );
  // The hand-back is what reaches the lead's context: a few lines, the detail left in the report.
  const handBack = String(input.message ?? '').trim();
  const lines = handBack.split('\n').filter((l) => l.trim()).length;
  if (lines > HAND_BACK_LINES || handBack.length > HAND_BACK_CHARS)
    blockCounted(
      `Your hand-back is ${lines} lines and ${handBack.length} characters, and all of it goes into the lead's context. Finish again with at most ${HAND_BACK_LINES} short lines: the story and branch, done or blocked, any decision the lead must make, and ${report}. Don't restate the report: the lead reads it when it reviews.`,
    );
}
passed();
