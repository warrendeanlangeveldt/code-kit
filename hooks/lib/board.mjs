// Spec 44. A terminal view of the same project facts and panel projections
// used by the mod. The board does not acquire a lease or change a decision.
import {
  buildProgress,
  buildWords,
  buildBar,
  buildState,
  logLines,
  needsOf,
  lanesAtWork,
} from '../mod/board.mjs';
import { goalOf } from '../mod/mission.mjs';
import { projectState, shownState } from '../mod/view.mjs';
import { scopeOf, scopedCheck, scopedStatus, scopedState } from '../mod/streamview.mjs';
import { turnOf, leadSession, memberOf } from './sessions.mjs';
import { streamOfStory, sharedLanes, streamsOf } from './streams.mjs';
import { matchesAny } from './glob.mjs';
import { laneClaims } from './laneclaims.mjs';
import { readLoop } from './loop-state.mjs';
import { readQueue, queuePause, waiting } from './queue.mjs';
import { journal } from './journal.mjs';
import { withoutInFlight } from '../mod/loop.mjs';

function scopeFor(config, status, stream) {
  const st = streamsOf(config).find((s) => s.name === stream);
  if (!st) return null;
  const own = status.stories.filter((s) => streamOfStory(config, s) === stream);
  const cited = new Set(own.flatMap((s) => s.requirements));
  const requirements = status.requirements
    .filter((r) => cited.has(r.id) || (st.specs.length && r.file && matchesAny(r.file, st.specs)))
    .map((r) => r.id);
  return scopeOf({
    streams: [{ ...st, stories: own.map((s) => s.id), requirements }],
    mine: [stream],
    shared: sharedLanes(config).map((lane) => ({ lane })),
  });
}

export function boardState({ root, config, status, base, decisions, stream, next, now }) {
  const scope = scopeFor(config, status, stream);
  const subset = scopedStatus(status, scope);
  const lead = leadSession(root, now, stream);
  const leadBusy = !!lead && turnOf(root, lead.id)?.state === 'working';
  const loop = readLoop(root, now, lead?.id);
  const claims = laneClaims(root, now).filter(
    (c) => !scope || (c.story ? scope.stories.has(c.story) : scope.lanes.has(c.lane)),
  );
  const running = claims.filter((c) => !c.stale);
  const step = withoutInFlight(next, new Set(running.map((c) => c.story).filter(Boolean)));
  const state = scopedState(
    projectState(
      scopedCheck({ valid: true, lanes: config.lanes }, scope),
      subset,
      step,
      new Set(running.map((c) => config.lanes[c.lane]?.agent)),
    ),
    scope,
  );
  const branches = new Set(subset.stories.map((s) => s.branch).filter(Boolean));
  const queue = waiting(readQueue(root)).filter((q) => !scope || branches.has(q.branch));
  const paused = queuePause(root);
  const progress = buildProgress(state, subset);
  const needs = needsOf(
    decisions
      .filter(
        (d) =>
          !scope ||
          (d.stream
            ? d.stream === stream
            : d.subject
              ? (d.kind === 'answer' ? scope.stories : scope.lanes).has(d.subject)
              : !lead?.stream),
      )
      .map((d) => ({
        kind: d.kind === 'answer' ? 'question' : 'approvals',
        id: d.id,
        text: d.what,
        subject: d.subject,
        member: d.member,
        options: d.options,
        actions: [],
      })),
  );
  const events =
    base && config.docs?.specs && config.docs?.plan ? journal(root, status, base, config.docs) : [];
  const log = logLines(
    events.filter((e) => !scope || scope.stories.has(e.story)),
    subset.stories,
  );
  const lanes = state.lanes.map((l) => {
    const claim = claims.find((c) => c.lane === l.name);
    const story = claim?.story ? subset.stories.find((s) => s.id === claim.story) : l.story;
    return {
      ...l,
      story,
      branch: story?.branch ?? l.branch,
      active: l.name === 'lead' ? leadBusy : l.active,
      claim,
    };
  });
  const { atWork, resting } = lanesAtWork({ lanes }, queue);
  const phase = loop.paused ? 'paused' : !lead ? 'unled' : step.step === 'done' ? 'done' : null;
  const build = buildState({ state: phase }, { atWork: running.length, leadBusy });
  return {
    at: new Date(now).toISOString(),
    stream,
    base,
    lead: lead
      ? {
          session: lead.id,
          tool: lead.tool,
          model: lead.model,
          member: memberOf(lead),
          cycle: !!lead.cycle,
        }
      : null,
    build,
    goal: goalOf(state.stories),
    progress,
    planGaps: state.planGaps,
    loopPaused: loop.paused,
    next: step,
    needs,
    ready: state.ready,
    lanes: [...atWork, ...resting].map((l) => ({
      name: l.name,
      state: l.claim?.stale ? 'stale claim' : shownState(l, queue),
      active: l.active,
      story: l.story?.id ?? l.claim?.story ?? null,
      title: l.story?.title,
      branch: l.branch,
    })),
    queue,
    queuePaused: paused,
    log,
  };
}

export function boardText(view, width = 96) {
  const { lead, build, progress, next, needs, lanes, queue, log } = view;
  const bar = buildBar(progress, Math.min(44, Math.max(10, width - 12)))
    .map((r) => r.glyph.repeat(r.n))
    .join('');
  const who = lead
    ? [lead.tool, lead.model, lead.member, lead.cycle ? 'auto' : null].filter(Boolean).join(' · ')
    : 'no active lead';
  const summary = buildWords(progress, view.goal);
  const lines = [
    'Code-Kit  ' + [view.stream, view.base, who].filter(Boolean).join('  /  '),
    '',
    'Build  ' + build + (summary ? '  ·  ' + summary : ''),
  ];
  if (bar) lines.push('  ' + bar);
  if (view.planGaps) lines.push('  Plan gaps  ' + view.planGaps + '  ·  code-kit status');
  lines.push(
    (view.loopPaused ? 'On resume  ' : 'Next  ') +
      [next.step, next.args, next.why].filter(Boolean).join('  '),
  );
  for (const text of next.attention ?? []) lines.push('  ' + text);
  lines.push('', 'Needs you  ' + needs.length);
  for (const n of needs) {
    const options = n.options.map((o) => {
      if (typeof o === 'string') return o;
      return o.effect ? `${o.label} (${o.effect})` : o.label;
    });
    lines.push('  ' + [n.id, n.member, n.subject, n.text, ...options].filter(Boolean).join('  '));
  }
  if (needs.length) lines.push('  See code-kit decisions --json in the responsible session.');
  lines.push('', 'Lanes');
  for (const lane of lanes)
    lines.push(
      '  ' +
        [lane.name.padEnd(12), lane.state.padEnd(14), lane.story, lane.title, lane.branch]
          .filter(Boolean)
          .join('  '),
    );
  if (view.ready.length) lines.push('  Ready  ' + view.ready.map((s) => s.id).join(', '));
  lines.push(
    '',
    'Queue  ' + queue.length + (view.queuePaused ? '  ·  paused  ' + view.queuePaused.reason : ''),
  );
  for (const item of queue) lines.push('  ' + item.branch + '  ' + item.state);
  lines.push('', 'Log');
  for (const row of log) lines.push('  ' + [row.time, row.glyph, row.text].join('  '));
  if (!log.length) lines.push('  No recorded activity');
  return lines.map((line) => line.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ')).join('\n');
}
