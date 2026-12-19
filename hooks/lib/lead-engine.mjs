// Spec 42. Every driver uses the plan scheduler and the mod's step selection.
// Continuation is scoped to one explicit human turn. Never transfer consent.
import { randomUUID } from 'node:crypto';
import { toolOf } from './adapters/agents.mjs';
import { loadConfig } from './config.mjs';
import { repeatable } from './events.mjs';
import { actsAlone } from './harness.mjs';
import { leadBrief } from './lead.mjs';
import { readSession, rememberLead, noteTurn } from './sessions.mjs';
import { withoutInFlight, leadPrompt, stepKey } from '../mod/loop.mjs';

const supported = new Set([
  'review',
  'dispatch',
  'lead',
  'merge',
  'reconcile',
  'decide',
  'promote',
]);

export function leadStep(root, id, worker = null, brief = leadBrief(root, id)) {
  const hold = (why, step = 'wait', args = null) => ({
    step,
    args,
    automatic: false,
    why,
    prompt: null,
  });
  if (brief.role !== 'lead') return hold('Only the active lead can drive the plan.');
  const { lead, next } = brief;
  const tool = toolOf(lead.tool);
  const lane = worker ?? lead.tool;
  if (!tool || !toolOf(lane)?.capabilities.process)
    return hold('Choose a supported tool with code-kit adapters agents.');
  if (brief.loopPaused) return hold('The lead loop is paused.');
  const running = new Set(brief.lanes.filter((c) => !c.stale && c.story).map((c) => c.story));
  const action = withoutInFlight(next, running);
  const { step, args = null, why } = action;
  // The shell that reads lead step has a start but no end yet. Follow
  // replay's own interruption policy for reads, tests and other safe acts.
  if (brief.leadWork.open.some((a) => !repeatable(a.kind)))
    return hold(
      'Check the unfinished action in code-kit lead --json. Record the verified outcome with code-kit reconcile lead --act <id> --found done|not-done --how "<evidence>".',
    );
  if (
    brief.lanes.some((c) => c.stale) ||
    brief.worktrees.some(
      (t) =>
        t.clean !== true &&
        !t.agentAtWork &&
        !brief.lanes.some(
          (c) =>
            !c.stale &&
            c.story &&
            brief.work.some((w) => w.id === c.story && w.branch === t.branch),
        ),
    )
  )
    return hold(
      'Inspect the interrupted lane or dirty worktree in code-kit lead --json before continuing.',
    );
  if (!brief.checkout.dirty || brief.checkout.dirty.length)
    return hold('Check local edits in the main checkout before continuing.');
  if (brief.decisions.some((d) => d.person && d.blocks))
    return hold('Waiting for a person. Read code-kit decisions --json.');
  if (!supported.has(step)) return hold(why ?? 'No automatic step is available.', step, args);
  const raw = leadPrompt(action);
  if (!raw) return hold(why ?? 'Check code-kit next --json.', step, args);
  const prompt = tool.stepPrompt
    ? tool.stepPrompt(action, raw, lane)
    : raw.replaceAll('node "code-kit"', 'code-kit');
  const automatic = actsAlone(loadConfig(root).config.harness.autonomy);
  return { step, args, why, automatic, tool: lane, key: stepKey(action), prompt };
}

// `action` is the step, when it was already read with the brief (lead-prompt.mjs builds both in a
// process it can stop).
export function startCycle(root, id, worker, brief, action = null) {
  if (!toolOf(brief.lead.tool)?.capabilities.stopContinuation)
    return 'Use the native lead loop in this session. Its project settings still apply.';
  action ??= leadStep(root, id, worker, brief);
  if (!action.automatic)
    return 'Automatic work is on hold. ' + (action.prompt ? 'Check harness.autonomy.' : action.why);
  const cycle = { token: randomUUID(), tool: action.tool, key: action.key };
  if (!rememberLead(root, id, { cycle })) return 'Leadership moved. Stop here.';
  return 'Take this step, then finish your turn so Code-Kit can check again. ' + action.prompt;
}

export function advanceCycle(root, act) {
  if (act.agent || act.managed) return null;
  const { session } = act;
  const cycle = readSession(root, session)?.cycle;
  if (!cycle) return null;
  let action;
  try {
    if (!act.stoppedOn) action = leadStep(root, session, cycle.tool);
  } catch (e) {
    rememberLead(root, session, { cycle: null }, null, cycle.token);
    throw e;
  }
  const again = action?.automatic && action.key !== cycle.key;
  const next = again ? { ...cycle, key: action.key, token: randomUUID() } : null;
  if (!rememberLead(root, session, { cycle: next }, null, cycle.token) || !again) return null;
  noteTurn(root, session, 'working');
  return (
    'The plan advanced. Recheck code-kit lead step --json and take this step only if still current. ' +
    action.prompt
  );
}
