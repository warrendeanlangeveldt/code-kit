// Each lane agent's model (docs/specs/23-the-team.md, SCHED-3): with `harness.agents.lanes.model` set to
// `story`, a story runs on the model its size in the plan asks for, raised for a security requirement, a
// fix or a send-back. And the dispatch log: what each lane agent was started on, so the journal can say
// whether the smaller models are sent back more often than they save. Kept in the main checkout, beside
// the reviews, so every session and worktree on the machine writes the same one.
import { statePath } from './record.mjs';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { markdownFiles, readStories, storyBranch } from './plan.mjs';
import { sendBacks } from './reviews.mjs';
import { projectWorktrees } from './rules.mjs';
import { agentFileModel, storyModel } from './schedule.mjs';
import { securityRequirementIds } from './security.mjs';

/** The plan's lanes for the lead's own stories and its designs, which no lane agent builds. */
const LEAD_LANES = ['lead', 'design'];

const dispatchesFile = (root) =>
  join(projectWorktrees(root)[0] ?? root, statePath(root, 'dispatches.jsonl'));

const readText = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};

/**
 * SCHED-3: each story's model, { [id]: { model, why } }, for the stories given (each with id, lane,
 * requirements, fixes and size, as the plan reads them). Empty unless the lane model is `story`. The
 * lead's stories and designs have one too, for the lead engineer (LEAN-13); a story in an unknown lane
 * has none.
 */
export function storyModels(root, config, stories) {
  if (config.harness?.agents?.lanes?.model !== 'story') return {};
  const specs = config.docs?.specs;
  const security = securityRequirementIds(
    specs ? markdownFiles(root, specs).map((f) => readText(join(root, f)) ?? '') : [],
  );
  const backs = sendBacks(root);
  const found = {};
  for (const s of stories) {
    const agent = config.lanes[s.lane]?.agent;
    // LEAN-13: the lead's and design stories too, which the lead engineer builds for the lead.
    if (!agent && !LEAD_LANES.includes(s.lane)) continue;
    const branch = storyBranch(s);
    found[s.id] = storyModel({
      size: s.size,
      security: s.requirements.some((r) => security.has(r)),
      fix: Boolean(s.fixes),
      sentBack: backs.filter((b) => b.branch === branch).length,
      fileModel: agent
        ? agentFileModel(readText(join(root, '.claude/agents', `${agent}.md`)))
        : null,
    });
  }
  return found;
}

/**
 * LEAN-11: the model code-kit plans for a story whatever its lane (a lane's, the lead's or a design), as
 * { model, why }, from its size, its security requirements, a fix and its send-backs, whatever the lane
 * model is set to. Null for a story the plan doesn't hold.
 */
export function plannedModel(root, config, id) {
  if (!id || !config.docs?.plan) return null;
  const s = readStories(root, config.docs.plan).find((x) => x.id === id);
  if (!s) return null;
  const specs = config.docs?.specs;
  const security = securityRequirementIds(
    specs ? markdownFiles(root, specs).map((f) => readText(join(root, f)) ?? '') : [],
  );
  const agent = config.lanes[s.lane]?.agent;
  return storyModel({
    size: s.size,
    security: s.requirements.some((r) => security.has(r)),
    fix: Boolean(s.fixes),
    sentBack: sendBacks(root).filter((b) => b.branch === storyBranch(s)).length,
    fileModel: agent ? agentFileModel(readText(join(root, '.claude/agents', `${agent}.md`))) : null,
  });
}

/** SCHED-3: records that a lane agent started for `story`, on `model` (null: the session's), and why. */
export function recordDispatch(root, { story, lane, branch, model, why, tool }, now = Date.now()) {
  const file = dispatchesFile(root);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(
    file,
    `${JSON.stringify({ at: new Date(now).toISOString(), story, lane, branch, ...(tool ? { tool } : {}), model: model ?? null, why: why ?? null })}\n`,
  );
}

/** Every lane agent started, oldest first: [{ at, story, lane, branch, model, why }]. */
export function dispatches(root) {
  return (readText(dispatchesFile(root)) ?? '')
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        const d = JSON.parse(line);
        return d.story ? [d] : [];
      } catch {
        return [];
      }
    });
}
