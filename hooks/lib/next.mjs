// What to do next, from the project's state alone: no docs → spec-design; a spec still being shaped →
// spec-design; a ready spec or existing code without the kit → init; then, from the plan and git:
// review finished stories, dispatch ready ones, wait on running ones, or plan the next milestone.
import { active, recordRoot, LAYOUTS } from './record.mjs';
import { epicDecisions } from './epicproof.mjs';
import { epicScope } from './epics.mjs';
import { enforcing } from './productconfig.mjs';
import { productModel, uncontracted } from './product.mjs';
import { remembered } from './readcache.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { loadConfig, mergeDelegation } from './config.mjs';
import { actsAlone } from './harness.mjs';
import { buildStatus, readStories, DESIGN, LEAD } from './plan.mjs';
import { pendingSetup } from './adapters/index.mjs';
import { CONFIG_FILE, SETUP_VERSION } from './config.mjs';
import { mergingNow, nextToMerge, queuePause, readQueue, waiting } from './queue.mjs';
import { activeDeferrals, deferralWords } from './deferrals.mjs';
import { designsFor, handedOver, readRegister, toolOf } from './designs.mjs';
import { decidedBy, laneOf, openRequests } from './rules.mjs';
import { instructionsState } from './instructions.mjs';
import { SECURITY_AGENT_FILE } from './security.mjs';
import { isTestFile } from './testfiles.mjs';
import { laneClaims } from './laneclaims.mjs';
import { keptBecause, worktrees } from './worktrees.mjs';
import { ciFindings } from './ci.mjs';
import { cloudAttention, elsewhere, elsewhereWords, lastStatus } from './cloud.mjs';
import { costReport, infraFiles, money } from './costs.mjs';
import { loadBaseline } from './baseline.mjs';
import { LAYER_RULES, conformance } from './conform.mjs';
import { layerOf, pythonFiles } from './layers.mjs';
import { projectStandards } from './standards.mjs';
import { storyModels } from './dispatches.mjs';
import { pickPerLane } from './schedule.mjs';
import { leadSessions } from './sessions.mjs';
import { decidedFor, promotions } from './promote.mjs';
import {
  coreRequests,
  hasStreams,
  heldByCore,
  lanesToGiveWay,
  platformOf,
  sharedListsInWaiting,
  streamOfLane,
  streamOfStory,
} from './streams.mjs';
import { reconcileAll } from './events.mjs';
import { readHealth, strainWords } from './health.mjs';
import { readCache, teamOf } from './team.mjs';
import { driftHoldWords, driftHolds, driftUnchecked, storyOfBranch } from './teamfacts.mjs';

export const DRAFT_FILE = active.draft;
export const BRIEF_STATES = ['framed', 'explored', 'scoped', 'specified', 'planned', 'ready'];

// READ-3: next only asks git questions, so within a read each is asked once.
const git = (root, ...args) =>
  remembered(`next git ${root} ${args.join(' ')}`, () => ask(root, ...args));
const ask = (root, ...args) => {
  try {
    return execFileSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
};

/**
 * The spec-design brief: { path, status, openQuestions: [question, ...], open: [{ question, owner,
 * blocks }] }, or null. `open` reads the table's Owner and Blocks columns where it has them.
 */
export function readBrief(root, config) {
  const specs = config?.docs?.specs;
  const candidates = [specs && `${posix.dirname(specs)}/brief.md`, 'docs/brief.md'].filter(Boolean);
  const path = candidates.find((p) => existsSync(join(root, p)));
  if (!path) return null;
  const lines = readFileSync(join(root, path), 'utf8').split('\n');
  const status = lines
    .map((l) => l.match(/^\*\*Status:\*\*\s*([a-z ]+?)\s*$/i)?.[1]?.toLowerCase())
    .find((s) => BRIEF_STATES.includes(s));
  const start = lines.findIndex((l) => /^##\s+Open questions/i.test(l));
  const section = start < 0 ? [] : lines.slice(start + 1);
  const end = section.findIndex((l) => /^##\s/.test(l));
  const rows = section.slice(0, end < 0 ? undefined : end).filter((l) => /^\|/.test(l));
  const cells = (l) =>
    l
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
  const header = rows.find((l) => /^\|\s*Question\s*\|/i.test(l));
  const columns = header ? cells(header).map((c) => c.toLowerCase()) : ['question'];
  const at = (name) => columns.findIndex((c) => c.startsWith(name));
  const open = rows
    .filter((l) => l !== header && !/^\|\s*-/.test(l))
    .map((l) => {
      const c = cells(l);
      return {
        question: c[0] ?? '',
        owner: at('owner') > 0 ? c[at('owner')] || null : null,
        blocks: at('block') > 0 ? c[at('block')] || null : null,
      };
    })
    .filter((q) => q.question && !q.question.startsWith('{{'));
  return { path, status: status ?? null, openQuestions: open.map((q) => q.question), open };
}

/**
 * Spec 29: the running budget and the cost register, as next's attention. A project with infrastructure
 * and no budget is asked for one (COST-6); with one, an estimate over it goes to the person with options
 * (COST-5), and the register's other problems are named (COST-3).
 */
export function costAttention(root, config) {
  const some = (files) => `${files.slice(0, 3).join(', ')}${files.length > 3 ? ', …' : ''}`;
  if (!config.cost) {
    const infra = infraFiles(root);
    return infra.length
      ? [
          `No running budget is set, and the project has infrastructure (${some(infra)}). Ask the person how much a month each environment may cost and the load to plan for; /code-kit:init records it, and the lead then costs what's built in the register.`,
        ]
      : [];
  }
  const report = costReport(root, config);
  const infra = config.cost.paths.length ? infraFiles(root, config.cost.paths) : [];
  if (!report.exists)
    return infra.length
      ? [
          `There is no cost register (${report.file}) for the project's infrastructure (${some(infra)}). Cost it there, a row per paid thing with its monthly estimate and where the price came from; \`code-kit cost\` adds it up against the budget.`,
        ]
      : [];
  const words = [];
  const over = report.environments.filter((e) => e.over > 0);
  if (over.length)
    words.push(
      `The running cost is over the budget: ${over.map((e) => `${e.name} ${money(e.total, config.cost.currency)} a month against ${money(e.budget, config.cost.currency)}`).join(', ')}. Bring the person options that fit (smaller sizes, cheaper tiers or providers, fewer environments, less at launch), each with what it gives up, and let them decide.`,
    );
  const other = report.problems.length - over.length;
  if (other > 0)
    words.push(
      `${report.file} has ${other} problem${other === 1 ? '' : 's'} (\`code-kit cost\` says which): an estimate that isn't a number, a row without where its price came from, or one for an environment the budget doesn't name.`,
    );
  return words;
}

const hasMarkdown = (dir) => {
  try {
    return readdirSync(dir, { recursive: true }).some((f) => String(f).endsWith('.md'));
  } catch {
    return false;
  }
};

/**
 * CONF-3, CONF-6: what `next` says of the code against the standards: a project with code and no
 * standards is offered them, and a standard with breaches no open refactor story covers, the pathway.
 */
function conformAttention(root, config, stories) {
  const { standards, exists } = projectStandards(root, config);
  if (!standards.length && !exists)
    return [
      'This project has no standards yet. /code-kit:conform suggests them, those its code follows and those it should move to, audits the code against them, and drafts a refactor pathway to bring it there; you approve each standard.',
    ];
  const { standards: breaches, layers } = loadBaseline(root);
  // CONF-8: the layer rules' recorded violations are planned like a standard's breaches.
  const layered = Object.keys(layers).length > 0;
  return conformance(
    [...(layered ? [LAYER_RULES] : []), ...standards],
    layered ? { ...breaches, [LAYER_RULES.id]: layers } : breaches,
    stories,
  )
    .filter((s) => s.unplanned.length)
    .map(
      (s) =>
        `${s.id} ${s.title}: ${s.unplanned.length} file${s.unplanned.length === 1 ? '' : 's'} with recorded breaches no refactor story covers. Draft the pathway with \`code-kit conform plan ${s.id}\` and add it to the plan as its own milestone.`,
    );
}

/**
 * { step, why, args, then, attention, brief, worktrees, deferred, queuePaused }. `brief`: the brief's open
 * questions (ASK-4); `deferred`: the stories the lead holds, { story, reason, until, at, branch } (LOOP-15);
 * `queuePaused`: the lead's pause of the merge queue, { reason, at }, or null (MQ-8);
 * `worktrees`: the merged ones still holding changes, { branch, story, changes, files }, for the person (LEAN-8);
 * `models`: each story offered to a lane, with the model it runs on and why, { story, model, why } (SCHED-3). `step` is a skill (spec-design, init, check, dispatch,
 * review), `merge` (the head of the merge queue, where the lead merges), `wait` (lanes are
 * building) or `done`. `base(config)` resolves the branch lanes merge into.
 */
/**
 * The next step for the lead. STRM-3: with `stream`, in a project built as streams, only that stream's
 * stories (a lead with no stream leads every stream without a lead of its own); `projectWide` is whether
 * this lead also takes the steps for the whole project (code-kit's instructions and rules, the merge
 * queue, setup), which belong to the lead in the main checkout.
 */
export function nextStep(root, base, { stream = null, projectWide = true } = {}) {
  const attention = [];
  // ASK-4: the brief's open questions, for the person's Decisions tab.
  let briefQuestions = [];
  // LEAN-8: merged worktrees still holding changes, for the person to keep or discard.
  let holdingTrees = [];
  // SCHED-3: the model each story offered to a lane runs on, and why.
  let models = [];
  // LOOP-15, MQ-8: what the lead holds on purpose: stories, and the whole merge queue.
  let deferred = [];
  let queuePaused = null;
  // STRM-3: the merge queue's head, for another stream's lead to merge when it has nothing of its own.
  let idleMerge = null;
  let epics = [];
  // HLTH-6: the computer's strain in words, or null, for the band and the prompt's note.
  const strain = strainWords(readHealth());
  // HLTH-6: the stories that could start now but wait for the computer to ease.
  let heldForStrain = [];
  const result = (step, why, extra = {}) =>
    idleMerge && ['wait', 'done'].includes(step)
      ? result(
          'merge',
          `${idleMerge.why} This stream has nothing of its own to do (${why.replace(/\.$/, '')}), so this lead merges it: the queue is the project's, and any lead merges its head.`,
          { args: idleMerge.args },
        )
      : {
          step,
          why,
          args: '',
          then: [],
          attention,
          brief: briefQuestions,
          worktrees: holdingTrees,
          models,
          deferred,
          queuePaused,
          ...(epics.length ? { epics } : {}),
          health: strain,
          ...extra,
        };
  const isRepo = git(root, 'rev-parse', '--is-inside-work-tree') === 'true';
  if (!isRepo)
    attention.push('This folder is not a git repository yet; run `git init` before init.');
  const files = isRepo ? (git(root, 'ls-files') ?? '').split('\n').filter(Boolean) : [];

  const { config, error } = loadConfig(root);
  if (error)
    return result(
      'check',
      `The config is invalid, so nothing but the config can be written: ${error.split('\n')[0]}`,
    );
  // CLOUD-6: while the project's work is on its machine, nothing is dispatched from this computer.
  // CLOUD-8: what the machine needs from the person is named from its last report, without waking it.
  const away = config ? elsewhere(root) : null;
  if (away) {
    attention.push(...cloudAttention(lastStatus(root)));
    return result('wait', elsewhereWords(away));
  }
  const brief = readBrief(root, config);
  if (brief?.openQuestions.length) {
    const vibe = config?.harness.autonomy === 'vibe';
    attention.push(
      `${brief.openQuestions.length} open question(s) in ${brief.path}.${vibe ? ' Under vibe they are yours to settle: decide each, and record it in the decision log.' : ''}`,
    );
    // VIBE-3: under vibe the brief's questions are the lead's, not the person's.
    // A question the brief gives to the lead alone (Owner: Lead) is the lead's to settle, not the person's.
    briefQuestions = (vibe ? [] : brief.open)
      .filter(
        (q) =>
          !q.owner ||
          !/\blead\b/i.test(q.owner) ||
          /owner|person|you|product|client/i.test(q.owner),
      )
      .map((q) => ({ ...q, path: brief.path }));
  }

  if (!config) {
    if (existsSync(join(root, DRAFT_FILE)) || existsSync(join(root, LAYOUTS.new.draft)))
      return result(
        'init',
        'A draft config is waiting for your approval; nothing is enforced until you approve it.',
      );
    if (brief && brief.status !== 'ready')
      return result(
        'spec-design',
        `The spec is ${brief.status ? `at "${brief.status}"` : 'started'}; spec-design picks up from there.`,
      );
    if (brief)
      return result('init', 'The spec is ready; init turns it into enforced lanes and layers.', {
        args: posix.dirname(brief.path),
      });
    const code = files.filter(
      (f) =>
        !f.startsWith('docs/') &&
        !f.endsWith('.md') &&
        !f.split('/').some((p) => p.startsWith('.')),
    );
    if (code.length)
      return result(
        'init',
        `This is existing code (${code.length} tracked files) without code-kit; init works the rules out from the code.`,
      );
    if (hasMarkdown(join(root, 'docs')))
      return result(
        'init',
        'There are docs but no code-kit yet; init drafts the rules from them.',
        {
          args: 'docs/',
        },
      );
    return result(
      'spec-design',
      'Nothing here yet; spec-design turns your idea into a specification.',
    );
  }

  // LEAN-8: worktrees that are done with are only disk space; prune takes them after each merge and as a
  // session starts, and those still holding changes are the person's to keep or discard.
  const trees = worktrees(root, config);
  const leftovers = trees.filter((w) => !keptBecause(w) && !w.missing).length;
  if (leftovers)
    attention.push(
      `${leftovers} worktree${leftovers === 1 ? ' is' : 's are'} done with; \`code-kit worktrees prune\` removes them, keeping their reports.`,
    );
  const holding = trees.filter(
    (w) => w.kind === 'agent' && w.merged && w.changes > 0 && !w.agentAtWork,
  );
  holdingTrees = holding.map((w) => ({
    branch: w.branch,
    story: w.story,
    changes: w.changes,
    files: w.files,
  }));
  if (holding.length)
    attention.push(
      `${holding.map((w) => w.branch).join(', ')} ${holding.length === 1 ? 'is' : 'are'} merged, but ${holding.length === 1 ? 'its worktree still holds' : 'their worktrees still hold'} uncommitted changes: the person keeps or discards each, from the band (discarding keeps them as a patch).`,
    );

  const { specs, plan } = config.docs ?? {};
  if (!specs || !plan)
    return result(
      'spec-design',
      'code-kit is on, but there are no specs and plan to build from; spec-design writes them.',
    );
  if (brief?.status && !['planned', 'ready'].includes(brief.status))
    return result(
      'spec-design',
      `The spec is at "${brief.status}"; spec-design picks up from there.`,
    );
  if (!readStories(root, plan).length)
    return result(
      'spec-design',
      `${plan} has no stories in the \`### ST-n\` form yet; spec-design writes the plan.`,
    );

  // ONB-3: a companion the config wants is set up before any coding starts.
  let raw = null;
  try {
    raw = JSON.parse(readFileSync(join(recordRoot(root), CONFIG_FILE), 'utf8'));
  } catch {
    // read and validated above; nothing to add
  }
  const [setup] = pendingSetup(raw, root);
  if (setup && projectWide) return result('setup', setup.why, { args: setup.skill });
  // ONB-5: a project set up before setup did all of this is told what re-running init adds; when
  // ONB-6 finds what it's missing, no new story starts until init has added it.
  const older = (raw?.setup ?? 1) < SETUP_VERSION;
  const gaps = older ? setupGaps(config, readStories(root, plan), files) : [];
  if (older && !gaps.length)
    attention.push(
      "This project's code-kit setup predates what init now sets up: project skills with each lane agent, designs approved before screens are built, a QA lane for end-to-end tests, a security reviewer that checks each sensitive change as an attacker would, and companion tools set up before coding. Re-run /code-kit:init to add what's missing; it keeps everything that's still right and shows you the difference first.",
    );
  const missingWords = gaps.length
    ? `This project's setup is missing what init now sets up: ${gaps.join('; ')}.`
    : '';
  // ONB-1: a lane agent naming a skill that doesn't exist works without the recipe it was given.
  for (const missing of missingSkills(root)) attention.push(missing);

  const from = base(config);
  if (!from)
    attention.push('The base branch has no commits yet, so story branches are read against HEAD.');
  // DUR-4: every act an agent left open when it stopped is checked against git before any work is
  // chosen; what git can't settle, the lead decides before anything else on that story.
  let unsettled = [];
  try {
    const { reconciled, unknowns } = reconcileAll(root, config, { base: from });
    unsettled = unknowns;
    for (const r of reconciled)
      attention.push(
        `${r.story}: an interrupted ${r.kind} was reconciled as ${r.found} (${r.how}).`,
      );
  } catch {
    // an unreadable log: recovery falls back to git, as before
  }
  if (unsettled.length && projectWide) {
    const stories = [...new Set(unsettled.map((u) => u.story))];
    return result(
      'reconcile',
      `${unsettled.map((u) => `${u.story}'s agent stopped during ${u.kind === 'unrepeatable' ? "a command that can't safely run twice" : `a ${u.kind}`} (\`${u.target}\`), and git can't say whether it ran`).join('; ')}. Find out before anything else on ${stories.length === 1 ? 'that story' : 'those stories'}.`,
      { args: stories.join(' '), acts: unsettled },
    );
  }
  const status = buildStatus(root, config, from ?? 'HEAD', files);
  if (status.problems.length)
    attention.push(
      `${status.problems.length} gap(s) between the specs and the plan (see \`code-kit status\`).`,
    );
  if (status.drift.length)
    attention.push(
      `The plan's status lines are out of date for ${status.drift.map((d) => d.story).join(', ')}.`,
    );
  // The layer rules read Python now: a baseline taken before has its Python violations to record.
  const { languages } = loadBaseline(root);
  if (languages && !languages.includes('py') && config.layers.length) {
    const held = [...pythonFiles(root).files].filter((f) => layerOf(f, config.layers)).length;
    if (held)
      attention.push(
        `code-kit now reads Python imports for the layer rules, and ${held} Python file${held === 1 ? ' is' : 's are'} in a layer, but no baseline records their violations yet (one taken before covers JavaScript and TypeScript alone), so the rules don't hold them. On a lead branch, run \`code-kit baseline --write\` to record their violations as they are, and commit the baseline: from then on, new ones are refused.`,
      );
  }
  // Spec 30: existing code against the standards: none yet, or breaches no refactor story covers.
  attention.push(...conformAttention(root, config, plan ? readStories(root, plan) : []));

  // A lane's story whose agent stopped before its first commit is ready again, for a fresh agent.
  const stopped = status.stories.filter((s) => s.stopped).map((s) => s.id);
  if (stopped.length)
    attention.push(
      `${stopped.join(', ')} ${stopped.length === 1 ? 'has its branch but no commits, and no agent on it' : 'have their branches but no commits, and no agent on them'}: ${stopped.length === 1 ? 'it goes' : 'they go'} to a fresh agent, on the same branch.`,
    );

  // LOOP-15: a story the lead holds isn't dispatched, reviewed or merged until the hold ends.
  const holds = activeDeferrals(root);
  const heldIds = new Set(holds.map((h) => h.story));
  deferred = holds.map((h) => ({
    ...h,
    branch: status.stories.find((s) => s.id === h.story)?.branch ?? null,
    words: deferralWords(h),
  }));
  for (const h of holds)
    attention.push(
      `${deferralWords(h)}. Nothing dispatches, reviews or merges it until ${h.until ? 'then, or ' : ''}code-kit defer release ${h.story}.`,
    );
  // MQ-8: the lead's pause of the merge queue: nothing merges, and no merge is offered.
  queuePaused = queuePause(root);
  // A branch already in the merge queue has passed its review: it isn't reviewed again.
  const { entries } = epicScope(root, config, from ?? 'HEAD', readQueue(root));
  const inQueue = waiting(entries);
  if (enforcing(config)) {
    epics = epicDecisions(root, config, status.stories, entries, from ?? 'HEAD');
    for (const e of epics)
      attention.push(
        e.id +
          ' ' +
          e.action +
          ' ' +
          e.coverage.passed +
          '/' +
          (e.coverage.total ?? '?') +
          ' obligations. ' +
          e.reason +
          ' ' +
          e.scenarios.join(', '),
      );
  }
  // HUBR-9: the team provider's drift findings, as last read, hold the branches they're on.
  const team = teamOf(config);
  const teamState = team && team.provider !== 'github' && inQueue.length ? readCache(root) : null;
  const drift = teamState
    ? driftHolds(
        teamState,
        inQueue.map((e) => e.branch),
      )
    : new Map();
  // MQ-7: what can merge next; a branch queued with partners waits until they're queued too.
  const deferredBy = new Map(
    inQueue.flatMap((e) => {
      const story = storyOfBranch(e.branch);
      const hold = story && holds.find((h) => h.story === story);
      return hold ? [[e.branch, hold]] : [];
    }),
  );
  const { head: mergeHead, held: heldGroups, drifting } = nextToMerge(entries, drift, deferredBy);
  const queued = inQueue.map((e) => e.branch);
  const driftWords = drifting.map((d) =>
    driftHoldWords(d.branch, d.findings, {
      techLead: team?.techLead,
      provider: teamState?.provider?.name ?? team?.provider?.name ?? null,
    }),
  );
  const driftNote = teamState ? driftUnchecked(teamState) : null;
  const heldByDrift = new Set(drifting.map((d) => d.branch));
  // MQ-1: a queue merge running now (its verify takes minutes) isn't asked for again, by any lead.
  const merging = inQueue.find(mergingNow)?.branch ?? null;
  const ids = (state) =>
    status.stories
      .filter((s) => s.state === state && !(state === 'review' && queued.includes(s.branch)))
      .filter((s) => state === 'in progress' || !heldIds.has(s.id))
      .map((s) => s.id);
  const [review, building, blocked, fixes] = ['review', 'in progress', 'blocked', 'sent back'].map(
    ids,
  );
  // A ready story with a gap (unknown lane, a requirement no spec defines) waits for the plan's fix.
  const defined = new Set(status.requirements.map((r) => r.id));
  const buildable = (s) =>
    (Boolean(config.lanes[s.lane]) || s.lane === LEAD || s.lane === DESIGN) &&
    (s.requirements.length > 0 || s.noRequirements) &&
    s.requirements.every((r) => defined.has(r));
  const readyStories = status.stories.filter((s) => s.state === 'ready' && !heldIds.has(s.id));
  // The lead's own stories are built by the lead, not dispatched to a lane agent.
  const forLead = readyStories.filter((s) => buildable(s) && s.lane === LEAD).map((s) => s.id);
  const ready = readyStories
    .filter((s) => buildable(s) && s.lane !== LEAD && s.lane !== DESIGN)
    .map((s) => s.id);
  // ONB-2: design stories, designed with the person before any screen that depends on them is built.
  const forDesign = readyStories.filter((s) => buildable(s) && s.lane === DESIGN).map((s) => s.id);
  const unbuildable = readyStories.filter((s) => !buildable(s)).map((s) => s.id);
  // STRM-3: a stream's lead gets its own stream's stories; one leading with no stream of its own gets
  // those of every stream that has no lead.
  const streamed = hasStreams(config);
  const streamOf = new Map(status.stories.map((s) => [s.id, streamOfStory(config, s)]));
  const led = new Set(leadSessions(root).flatMap((l) => (l.stream ? [l.stream] : [])));
  // STRM-6: a core file streams only ever add to is better as a shared list than a stream of asks.
  if (streamed && (projectWide || stream === platformOf(config)?.name))
    for (const f of sharedListsInWaiting(root, config, status.stories, from).slice(0, 3))
      attention.push(
        `${f.file} looks like a shared list: ${f.stories.length} stories of the ${f.streams.join(' and ')} streams (${f.stories.join(', ')}) only added lines to it. Propose to the person that the config name it one (anyActor: { "glob": "${f.file}", "reviewer": "${laneOf(f.file, config) ?? 'lead'}", "adds": true }), so each stream adds its entries in its own branch instead of asking core.`,
      );
  const mine = (id) =>
    !streamed || (stream ? streamOf.get(id) === stream : !led.has(streamOf.get(id)));
  // ASK-3: a story whose question is open waits on the person; nothing dispatches or reviews it.
  const waitingOnPerson = status.stories.filter((s) => s.state === 'waiting on you' && mine(s.id));
  for (const s of waitingOnPerson)
    attention.push(
      `${s.id} waits on the person: ${s.waitingFor.question} (${s.waitingFor.id}, in their Decisions tab).`,
    );
  // STRM-6: every stream's waiting stories, for whose turn a shared core lane is.
  const othersWaiting = streamed
    ? [...fixes, ...ready].map((id) => ({
        lane: status.stories.find((s) => s.id === id)?.lane,
        stream: streamOf.get(id),
      }))
    : [];
  // STRM-7: a story waiting on a change request to core waits for the platform's decision, or its story.
  const coreHeld = streamed ? heldByCore(root, status.stories) : new Map();
  for (const list of [review, building, blocked, fixes, ready, forLead, forDesign, unbuildable])
    list.splice(0, list.length, ...list.filter(mine));
  for (const list of [fixes, ready, forLead])
    list.splice(0, list.length, ...list.filter((id) => !coreHeld.has(id)));
  for (const [id, why] of coreHeld) if (mine(id)) attention.push(`${why}.`);
  // ONB-6: work already started finishes; nothing new starts until init has filled the gaps.
  const held = gaps.length
    ? [...ready, ...forDesign, ...forLead].sort((a, b) => a.slice(3) - b.slice(3))
    : [];
  if (held.length) {
    ready.length = forDesign.length = forLead.length = 0;
    attention.push(
      `${missingWords} ${held.join(', ')} ${held.length === 1 ? 'waits' : 'wait'} until /code-kit:init has added it.`,
    );
  }
  if (unbuildable.length)
    attention.push(
      `${unbuildable.join(', ')} can't be dispatched until the plan's gaps are fixed.`,
    );
  // MODEL-4: a ready story whose requirements no feature contract names gets its contract first.
  const contract = contractGaps(
    root,
    config,
    status.stories.filter((s) => [...ready, ...forLead].includes(s.id) && !s.noRequirements),
  );
  const contractArgs = [...new Set(contract.gaps.flatMap((g) => g.requirements))].join(' ');
  const contractStories = contract.gaps.map((g) => g.story);
  const contractWhy = contract.error
    ? `The product contracts don't load (${contract.error.replace(/\.$/, '')}), so ${contractStories.join(', ')} can't be traced to a feature: contract-design fixes the records.`
    : `${contractStories.join(', ')} ${contractStories.length === 1 ? 'delivers' : 'deliver'} ${contractArgs}, which no feature contract names yet: contract-design records the behaviour, its owner and its proof before the code is written.`;
  const holdForContract = enforcing(config) && contractStories.length > 0;
  if (holdForContract)
    for (const list of [ready, forLead])
      list.splice(0, list.length, ...list.filter((id) => !contractStories.includes(id)));
  else if (contractStories.length)
    attention.push(
      `${contractWhy} Product contracts are in preview, so nothing waits for it; run /code-kit:contract-design ${contractArgs} to record them.`,
    );
  // ONB-8: code-kit's own instructions to the lead and the lanes, brought up to date before the next step:
  // a newer code-kit's rules reach the agents only through them.
  // CIC-2: what in the project's workflows runs per story, or with no time limit.
  const found = ciFindings(root, config.branches.protected[0]);
  // A workflow that runs a contributor's text as shell code is a security fix, said before any cost.
  const injected = [...new Set(found.filter((f) => f.kind === 'injection').map((f) => f.file))];
  if (injected.length)
    attention.push(
      `The project's CI puts a branch name or other contributor text straight into a shell command (${injected.join(', ')}), so a crafted name can run commands in CI. \`code-kit ci check\` shows the fix; changing CI is the person's to approve (approval ci).`,
    );
  const ci = found.filter((f) => f.kind !== 'injection');
  if (ci.length) {
    const files = [...new Set(ci.map((f) => f.file))];
    attention.push(
      `${ci.length} thing${ci.length === 1 ? '' : 's'} in the project's CI (${files.join(', ')}) ${ci.length === 1 ? 'runs' : 'run'} once per story or without a time limit; \`code-kit ci check\` says what, and the fix for the person to approve.`,
    );
  }
  attention.push(...costAttention(root, config));
  const instructions = instructionsState(root, config);
  const behind = instructions.filter((f) => ['stale', 'legacy'].includes(f.state));
  // A file with no code-kit part may be one the project keeps without it: said, not insisted on.
  const none = instructions.filter((f) => f.state === 'missing');
  if (none.length)
    attention.push(
      `${none.map((f) => f.file).join(', ')} ${none.length === 1 ? 'has' : 'have'} none of code-kit's instructions; \`code-kit instructions --write\` adds them.`,
    );
  // Newer than this code-kit: a teammate updated first. The session's own code-kit is what's behind.
  const ahead = instructions.filter((f) => f.state === 'ahead');
  if (ahead.length)
    attention.push(
      `code-kit's instructions in ${ahead.map((f) => f.file).join(', ')} come from a newer code-kit than this session's: don't write them back. Run /plugin marketplace update code-kit and restart Claude Code.`,
    );
  if (behind.length && projectWide) {
    const legacy = behind.filter((f) => f.state === 'legacy');
    return result(
      'instructions',
      `code-kit's instructions in ${behind.map((f) => f.file).join(', ')} are behind this code-kit${legacy.length ? `; ${legacy.length === behind.length ? 'they were' : `${legacy.map((f) => f.file).join(', ')} were`} written before code-kit marked its part, so merge ${legacy.length === 1 ? 'it' : 'them'} once by hand, keeping the project's own lines` : ''}.`,
      { args: legacy.length ? 'merge' : 'write' },
    );
  }
  // HELM-4: a lane waiting on something the lead decides goes first: the lane can't go on without it.
  const forLeadToDecide = openRequests(root).flatMap((r, i) =>
    r.lane &&
    decidedBy(r.names, config, { kind: 'lane', lane: r.lane }) === 'lead' &&
    // STRM-3: a lane's request is its own stream's lead's; a shared core lane's, any lead's.
    (!streamed || [stream, null].includes(streamOfLane(config, r.lane)) || !stream)
      ? [{ ...r, n: i + 1 }]
      : [],
  );
  if (forLeadToDecide.length)
    return result(
      'decide',
      `${forLeadToDecide.map((r, i) => `${i ? 'the' : 'The'} ${r.lane} lane asks for ${r.names.map((n) => n.replace(/^dep-/, '').replaceAll('+', '/')).join(', ')}`).join('; ')}: yours to decide, against the story's requirements, the spec and the principles.`,
      { args: forLeadToDecide.map((r) => r.n).join(' ') },
    );
  // STRM-7: a stream's story waits on the platform's decision: the platform's lead decides it first.
  const platform = streamed ? platformOf(config) : null;
  const asksOfCore =
    platform && (stream === platform.name || (!stream && !led.has(platform.name)))
      ? coreRequests(root).filter((r) => r.state === 'open')
      : [];
  if (asksOfCore.length)
    return result(
      'decide',
      `${asksOfCore.map((r) => `${r.stream ?? 'A'} stream's ${r.story} asks core for ${r.what} (${r.id})`).join('; ')}: the platform's to decide. Accept each with the platform story that builds it, or decline it with why.`,
      { args: asksOfCore.map((r) => r.id).join(' ') },
    );
  // The merge queue (spec 09): branches the lead's review passed. Under autonomy, where the base's
  // committed rules delegate merges, the lead merges the head first, so dependents see it; otherwise
  // the person does, and always the first merge, which brings code-kit's rules onto the base.
  const delegation = queued.length ? mergeDelegation(root, config) : { delegated: false };
  const leadMerges = delegation.delegated && actsAlone(config.harness.autonomy);
  // SETUP-2: a base with no rules committed (a project set up before setup committed them there): the
  // lead puts the approved rules onto it, and the queue merges under them from then on.
  if (queued.length && delegation.first && !queuePaused && projectWide)
    return result(
      'rules',
      `${queued[0]} passed review and is next to merge, but ${delegation.into} has no code-kit rules committed yet. Put the rules the person approved onto it (code-kit queue rules); then the queue merges under them.`,
      { args: delegation.into },
    );
  const mergeable = queued.filter((b) => !heldByDrift.has(b) && !deferredBy.has(b));
  if (queuePaused)
    attention.push(
      `The merge queue is paused: ${queuePaused.reason}. Nothing merges until code-kit queue resume${queued.length ? `; ${queued.join(', ')} ${queued.length === 1 ? 'waits' : 'wait'} in it` : ''}.`,
    );
  else if (mergeable.length && !leadMerges)
    attention.push(
      `${mergeable.join(', ')} passed review and ${mergeable.length === 1 ? 'waits' : 'wait'} for the person to merge (code-kit queue merge --person, or Merge in the code-kit band).`,
    );
  attention.push(...driftWords);
  if (driftNote) attention.push(driftNote);
  if (merging)
    attention.push(
      `${merging} is being merged now (queue merge is running); it says when it's done.`,
    );
  for (const h of heldGroups)
    attention.push(
      `${h.branch} passed review and merges together with ${h.missing.join(', ')}: it waits until ${h.missing.length === 1 ? 'that is' : 'they are'} reviewed and queued.`,
    );
  const epic = epics.find((e) => e.id === mergeHead?.epic);
  if (
    epic &&
    !merging &&
    !queuePaused &&
    ['review', 'bind', 'fix'].includes(epic.action) &&
    projectWide &&
    !ready.length &&
    !fixes.length
  )
    return result('wait', epic.reason);
  const mayMerge = !epic || !['review', 'bind', 'fix'].includes(epic.action);
  const mergeWhy =
    mergeHead &&
    `${mergeHead.branch} passed review and is next in the merge queue${queued.length > 1 ? ` (then ${queued.filter((b) => b !== mergeHead.branch).join(', ')})` : ''}.`;
  if (mergeHead && mayMerge && leadMerges && !merging && !queuePaused && projectWide)
    return result('merge', mergeWhy, { args: mergeHead.branch });
  // STRM-3: the main checkout's lead merges first, but one queue for every stream can't wait on one
  // session's own work: another stream's lead merges the head whenever its own steps are only waiting.
  if (mergeHead && mayMerge && leadMerges && !merging && !queuePaused && !projectWide)
    idleMerge = { why: mergeWhy, args: mergeHead.branch };
  // HAND-6: a screen story whose screens' approved designs are only in a design tool can't be built:
  // the gate refuses each screen until the lead hands its design over. It waits, and the hand-over is
  // the step, rather than a lane dispatched to be refused.
  const { entries: registered } = readRegister(root, config);
  const toHandOver = new Map();
  for (const list of [fixes, ready]) {
    const kept = list.filter((id) => {
      const s = status.stories.find((x) => x.id === id);
      const toolOnly = designsFor(registered, id, status.stories).filter(
        (e) => !handedOver(e) && laneOf(e.file, config) === s?.lane,
      );
      if (toolOnly.length) toHandOver.set(id, toolOnly);
      return !toolOnly.length;
    });
    list.splice(0, list.length, ...kept);
  }
  const onlyInTool = [...toHandOver.values()].flat();
  const distinct = (pick) => [...new Set(onlyInTool.map(pick))];
  const handOver = distinct((e) => e.story).sort((a, b) => a.slice(3) - b.slice(3));
  const one = toHandOver.size === 1;
  const handOverWhy = toHandOver.size
    ? `${[...toHandOver.keys()].join(', ')} ${one ? 'builds' : 'build'} screens whose approved designs (${distinct((e) => e.screen ?? e.file).join(', ')}) are only in ${distinct((e) => toolOf(e)).join(', ')}, not as files a lane can build from: hand ${handOver.join(', ')} over with /code-kit:design --hand-over ${handOver.join(' ')} before ${one ? 'it is' : 'they are'} dispatched.`
    : '';
  // SCHED-1, SCHED-2: one story for each free lane, across every session; the open slice's first.
  const busy = new Set([
    ...laneClaims(root)
      .filter((c) => !c.stale)
      .map((c) => c.lane),
    ...status.stories.filter((s) => s.state === 'in progress' && s.lane).map((s) => s.lane),
  ]);
  // STRM-6: a shared core lane this stream ran last goes to another stream's waiting story first.
  const giveWay = streamed ? lanesToGiveWay(root, config, stream ?? null, othersWaiting) : [];
  for (const lane of giveWay) {
    if (busy.has(lane)) continue;
    busy.add(lane);
    attention.push(
      `The ${lane} lane is core's, shared by the streams, and ran this stream's story last: another stream's story goes first.`,
    );
  }

  const sched = pickPerLane(status.stories, {
    fixes,
    ready,
    busy,
    open: config.harness.slices.open,
  });
  for (const list of [fixes, ready])
    list.splice(0, list.length, ...list.filter((id) => sched.pick.includes(id)));
  // HLTH-6: under strain no new lane starts; the lanes running and the lead's own work carry on.
  if (strain && fixes.length + ready.length) {
    heldForStrain = [...fixes, ...ready];
    fixes.length = ready.length = 0;
    attention.push(
      `${heldForStrain.join(', ')} ${heldForStrain.length === 1 ? 'waits' : 'wait'} for the computer: it's under strain (${strain}). code-kit health shows what's using it.`,
    );
  }
  for (const a of sched.ahead)
    attention.push(
      `${a.id} is ahead of its slice (${a.slice}): its lane has nothing ready in the open slice.`,
    );
  if (sched.waiting.length)
    attention.push(
      `${sched.waiting.join(', ')} ${sched.waiting.length === 1 ? 'waits' : 'wait'} for ${sched.waiting.length === 1 ? 'its lane' : 'their lanes'}: a lane runs one story at a time.`,
    );
  // HAND-5: approved designs still only in a design tool, which no lane can read, are handed over once.
  const toolOnly = registered.filter((e) => !handedOver(e));
  if (toolOnly.length)
    attention.push(
      `${toolOnly.length} approved screen${toolOnly.length === 1 ? ' is' : 's are'} only in ${[...new Set(toolOnly.map(toolOf))].join(', ')}, not as files a lane can build from: hand ${toolOnly.length === 1 ? 'it' : 'them'} over with /code-kit:design --hand-over.`,
    );
  const then = [];
  // A sent-back story goes back to its lane with the review's findings, before new work starts.
  const toDispatch = [...fixes, ...ready];
  // LEAN-13: the lead's own stories and designs too, for the lead engineer that builds them.
  const modelled = [...toDispatch, ...forLead, ...forDesign];
  const chosen = storyModels(
    root,
    config,
    status.stories.filter((s) => modelled.includes(s.id)),
  );
  models = modelled.filter((id) => chosen[id]).map((id) => ({ story: id, ...chosen[id] }));
  const contractStep = { step: 'contract-design', args: contractArgs };
  if (review.length && holdForContract) then.push(contractStep);
  if (review.length && forDesign.length) then.push({ step: 'design', args: forDesign.join(' ') });
  const handOverStep = { step: 'design', args: handOver.join(' '), handOver: true };
  if (review.length && handOver.length) then.push(handOverStep);
  if (review.length && toDispatch.length)
    then.push({ step: 'dispatch', args: toDispatch.join(' ') });
  if (forLead.length) then.push({ step: 'lead', args: forLead.join(' ') });
  if (review.length)
    return result('review', `${review.join(', ')} finished and wait for review.`, {
      args: review.join(' '),
      then,
    });
  if (holdForContract)
    return result('contract-design', contractWhy, {
      args: contractArgs,
      then: [
        ...(forDesign.length ? [{ step: 'design', args: forDesign.join(' ') }] : []),
        ...(handOver.length ? [handOverStep] : []),
        ...(toDispatch.length ? [{ step: 'dispatch', args: toDispatch.join(' ') }] : []),
        ...(forLead.length ? [{ step: 'lead', args: forLead.join(' ') }] : []),
      ],
    });
  if (forDesign.length)
    return result(
      'design',
      `${forDesign.join(', ')} ${forDesign.length === 1 ? 'designs' : 'design'} the screens before any code is written for them; ${config.harness.autonomy === 'vibe' ? 'you approve each design yourself, under vibe' : 'the person approves each design'}.`,
      {
        args: forDesign.join(' '),
        then: [
          ...(handOver.length ? [handOverStep] : []),
          ...(toDispatch.length ? [{ step: 'dispatch', args: toDispatch.join(' ') }] : []),
          ...(forLead.length ? [{ step: 'lead', args: forLead.join(' ') }] : []),
        ],
      },
    );
  if (handOver.length)
    return result('design', handOverWhy, {
      args: handOver.join(' '),
      handOver: true,
      then: [
        ...(toDispatch.length ? [{ step: 'dispatch', args: toDispatch.join(' ') }] : []),
        ...(forLead.length ? [{ step: 'lead', args: forLead.join(' ') }] : []),
      ],
    });
  if (fixes.length)
    return result(
      'dispatch',
      `${fixes.join(', ')} ${fixes.length === 1 ? 'was' : 'were'} sent back and ${fixes.length === 1 ? 'waits' : 'wait'} for the lane's fix: dispatch ${fixes.length === 1 ? 'it' : 'each'} again with the review's findings${ready.length ? `, then ${ready.join(', ')}` : ''}.`,
      { args: toDispatch.join(' '), then },
    );
  if (ready.length)
    return result('dispatch', `${ready.join(', ')} can start: their dependencies are done.`, {
      args: ready.join(' '),
      then,
    });
  if (forLead.length)
    return result(
      'lead',
      `${forLead.join(', ')} ${forLead.length === 1 ? 'is' : 'are'} the lead's own: decide what ${forLead.length === 1 ? 'it needs' : 'each needs'} and have code-kit:lead-engineer build ${forLead.length === 1 ? 'it' : 'them'} from your brief on ${forLead.map((id) => `lead/${id.toLowerCase()}`).join(', ')}, then review like any branch.`,
      { args: forLead.join(' ') },
    );
  // PROM-2: with nothing of its own to start, a lead decides the candidates for core that are its to
  // decide: the platform's, or, without one, its own stream's.
  const forCore = streamed
    ? promotions(root).filter((c) => {
        if (c.state !== 'open') return false;
        const owner = decidedFor(config, c);
        return stream ? owner === stream : !led.has(owner);
      })
    : [];
  if (forCore.length)
    return result(
      'promote',
      `${forCore.map((c) => c.id).join(', ')} ${forCore.length === 1 ? 'is' : 'are'} proposed for core: ${forCore
        .slice(0, 3)
        .map((c) => c.what)
        .join(
          '; ',
        )}${forCore.length > 3 ? '; …' : ''}. Decide each: promote it with a platform story, or keep it in its module with why.`,
      { args: forCore.map((c) => c.id).join(' ') },
    );
  if (heldForStrain.length)
    return result(
      'wait',
      `${heldForStrain.join(', ')} can start, but this computer is under strain (${strain}); code-kit starts no new lane until it eases. code-kit health shows what's using it.`,
    );
  // ONB-6: with nothing in flight, the setup is brought up to date before the next story.
  // STRM-3: another stream's lead brings the setup up to date, from the main checkout; this one waits.
  if (gaps.length && !projectWide)
    return result(
      'wait',
      `${missingWords} The lead in the main checkout brings it up to date with /code-kit:init; this stream's stories start after.`,
    );
  if (gaps.length && !building.length && !queued.length && projectWide)
    return result(
      'update',
      `${missingWords} Re-run /code-kit:init before the next story: it shows the person the difference before anything changes.`,
    );
  // SCHED-1: ready stories whose lanes are all running one.
  if (!building.length && sched.waiting.length)
    return result(
      'wait',
      `${sched.waiting.join(', ')} ${sched.waiting.length === 1 ? 'waits' : 'wait'} for ${sched.waiting.length === 1 ? 'its lane' : 'their lanes'}, running another story; a lane runs one story at a time.`,
    );
  if (building.length)
    return result(
      'wait',
      `${building.join(', ')} ${building.length === 1 ? 'is' : 'are'} being built; nothing else can start until one finishes. A lane that stopped without finishing is dispatched again.`,
    );
  // Stories waiting on branches in the merge queue wait for the merge, not on a broken plan. HUBR-9: a
  // queue that only drift findings hold says which, and how each clears.
  const heldOnly = queuePaused
    ? `The merge queue is paused: ${queuePaused.reason}.`
    : !mergeHead && driftWords.length
      ? driftWords.join(' ')
      : null;
  if (queued.length)
    return result(
      'wait',
      heldOnly
        ? `${heldOnly} The stories that depend on ${queued.length === 1 ? 'it' : 'them'} start after.`
        : `${queued.join(', ')} passed review and ${queued.length === 1 ? 'waits' : 'wait'} to be merged; the stories that depend on ${queued.length === 1 ? 'it' : 'them'} start after.`,
    );
  if (unbuildable.length)
    return result(
      'spec-design',
      `${unbuildable.join(', ')} ${unbuildable.length === 1 ? 'is' : 'are'} next, but the plan has gaps to fix first.`,
    );
  // ASK-3: what's left waits on the person's answers, directly or through a dependency.
  if (waitingOnPerson.length)
    return result(
      'wait',
      `${waitingOnPerson.map((s) => `${s.id} waits on the person (${s.waitingFor.id})`).join('; ')}${blocked.length ? `; ${blocked.join(', ')} ${blocked.length === 1 ? 'waits' : 'wait'} on ${waitingOnPerson.length === 1 ? 'it' : 'them'}` : ''}. Carry on with anything else; their answer is sent to you.`,
    );
  // LOOP-15: what's left waits on stories the lead holds, or is one of them.
  if (holds.length && status.stories.some((s) => heldIds.has(s.id) && s.state !== 'done'))
    return result(
      'wait',
      `${holds.map(deferralWords).join('; ')}. Nothing else can start; the loop goes on when a hold ends or is released.`,
    );
  if (blocked.length)
    return result(
      'spec-design',
      `${blocked.join(', ')} wait on stories that can't finish: the plan has a dependency cycle or a missing story.`,
    );
  if (queued.length)
    return result(
      'wait',
      heldOnly ?? `${queued.join(', ')} ${queued.length === 1 ? 'waits' : 'wait'} to be merged.`,
    );
  // STRM-3: a stream's lead counts its own stream's stories.
  const own = status.stories.filter((x) => mine(x.id));
  return result(
    'done',
    `All ${own.length} ${streamed && stream ? `of the ${stream} stream's ` : ''}stories are done; spec-design plans the next milestone or feature.`,
  );
}

const SCREEN_LANE = /(^|-)(web|mobile|frontend|front-end|ui|desktop|ios|android|admin|portal)(-|$)/;
const SCREEN_FILE = /\.(tsx|jsx|vue|svelte|swift|dart)$/;
// A story file shows a screen in isolation; like a test, it isn't one.
const STORIES_FILE = /\.stories\.\w+$/;
const QA_LANE = /(^|-)(qa|e2e|tests?)(-|$)/;

/**
 * ONB-6: what a setup older than init's is missing, in words, from the config, the plan and the code.
 * A lane owns screens when its name or agent says so (web, mobile, desktop…) or it holds screen
 * files. It's missing the design gate, design stories before the screen stories not yet started, and a
 * QA lane for the end-to-end suites; and, with or without screens, the security reviewer (ONB-7), when
 * its agent file isn't among the tracked files.
 */
export function setupGaps(config, stories, files = []) {
  const gaps = screenGaps(config, stories, files);
  if (!files.includes(SECURITY_AGENT_FILE))
    gaps.push(
      `a security reviewer (${SECURITY_AGENT_FILE}) that checks each change touching sign-in, permissions, personal data, payments, secrets or dependencies as an attacker would`,
    );
  return gaps;
}

/**
 * MODEL-4: the ready stories whose requirements no feature contract names, { gaps: [{ story,
 * requirements }], error }. Only a project with product contracts is asked. A project mapper is a
 * command of the project's, run here only when the contracts are enforced (the epics run it anyway).
 * Records that don't load leave every story untraced, with the reason.
 */
function contractGaps(root, config, stories) {
  if (!config.product || !stories.length || (config.product.map && !enforcing(config)))
    return { gaps: [] };
  try {
    return { gaps: uncontracted(productModel(root, config), stories) };
  } catch (e) {
    return {
      error: e.message,
      gaps: stories.map((s) => ({ story: s.id, requirements: s.requirements })),
    };
  }
}

/** ONB-6: the gaps of a setup whose lanes own screens: the design gate, design stories, a QA lane. */
function screenGaps(config, stories, files) {
  const lanes = Object.entries(config.lanes);
  const holdsScreens = new Set(
    files
      .filter((f) => SCREEN_FILE.test(f) && !isTestFile(f, config) && !STORIES_FILE.test(f))
      .map((f) => laneOf(f, config)),
  );
  const screens = lanes
    .filter(
      ([name, l]) => SCREEN_LANE.test(name) || SCREEN_LANE.test(l.agent) || holdsScreens.has(name),
    )
    .map(([name]) => name);
  if (!screens.length) return [];
  const gaps = [];
  const list = (names) => names.join(', ').replace(/, ([^,]*)$/, ' and $1');
  if (!config.designGate)
    gaps.push(
      `a design gate for ${list(screens)}, so screens are built only from approved designs`,
    );
  // A screen story not yet started, with no design story among everything it depends on.
  const byId = new Map(stories.map((s) => [s.id, s]));
  const designed = (s, seen = new Set()) =>
    s.dependsOn.some((d) => {
      if (seen.has(d)) return false;
      seen.add(d);
      const dep = byId.get(d);
      return dep && (dep.lane === DESIGN || designed(dep, seen));
    });
  const undesigned = stories
    .filter((s) => screens.includes(s.lane) && ['todo', 'ready'].includes(s.status) && !designed(s))
    .map((s) => s.id);
  if (undesigned.length)
    gaps.push(
      `design stories before the screens: ${list(undesigned)} ${undesigned.length === 1 ? 'is' : 'are'} planned with no design to build from`,
    );
  if (!lanes.some(([name, l]) => QA_LANE.test(name) || QA_LANE.test(l.agent)))
    gaps.push('a QA lane with a test-engineer for the end-to-end tests of the journeys');
  return gaps;
}

/** The code-kit skills every agent may name without a project copy. */
const KIT_SKILLS = (() => {
  try {
    return new Set(readdirSync(new URL('../../skills/', import.meta.url)));
  } catch {
    return new Set();
  }
})();

/**
 * ONB-1: lane agents naming skills under **Skills to use** that don't exist, in words: ["web-engineer
 * names a skill that doesn't exist: new-screen"]. Plugin skills (`plugin:skill`) and code-kit's own are
 * left alone.
 */
export function missingSkills(root) {
  const dir = join(root, '.claude/agents');
  if (!existsSync(dir)) return [];
  const out = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.md'))) {
    const line = readFileSync(join(dir, file), 'utf8').match(/^\*\*Skills to use:\*\*(.*)$/m)?.[1];
    if (!line) continue;
    const missing = line
      .split(',')
      .map((n) => n.replace(/[`*]/g, '').trim())
      .filter((n) => /^[a-z0-9][a-z0-9-]*$/.test(n))
      .filter(
        (n) => !KIT_SKILLS.has(n) && !existsSync(join(root, '.claude/skills', n, 'SKILL.md')),
      );
    if (missing.length)
      out.push(
        `${file.replace(/\.md$/, '')} names ${missing.length === 1 ? "a skill that doesn't" : "skills that don't"} exist: ${missing.join(', ')}. Write ${missing.length === 1 ? 'it' : 'them'} from the architecture's recipes (re-run init), or take ${missing.length === 1 ? 'it' : 'them'} off the agent.`,
      );
  }
  return out;
}
