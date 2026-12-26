#!/usr/bin/env node
// Run from the project root: node "${CLAUDE_PLUGIN_ROOT}/bin/code-kit.mjs" <command>
//   check [--json]        validate the config and summarise it
//   who <path>...         who may write each path, and its layer
//   unowned               tracked files nobody may write
//   diff                  what a draft changes against the live config, and whose files move
//   baseline [--write]    layer violations in the code as it is (brownfield adoption); --write records them
//   graph [--depth N]     which folders import which (to find the layers in existing code)
//   verify [--base ref] [--branch name] [--no-checks]
//                         the rules for everything this branch changed since base (for CI and review)
//   security [--base ref] [--branch name] [--json]
//                         whether a branch's changes need the security reviewer, and why (ONB-7)
//   status [--base ref] [--json]
//                         each story and requirement in the plan: built, in review, ready, blocked, tested
//   adapters              other tools detected in the project, what each adds to the rules, and its setup
//   trace <path> [--json] what a file is for: the requirements it delivers, its lane, its layer rules
//   designs [<story>] [--json]  the approved designs from the register: a story's screens' design files,
//                         every state, for the lane's brief; or every entry and what's wrong with it
//   designs evidence <story> <screen file or name> <state> <screenshot.png>
//                         the review records its screenshot of a built state beside its design (HAND-7)
//   designs moved [--base ref]  the register follows the screens this branch moved (HAND-13)
//   conform moved [--base ref]  the recorded breaches follow the files this branch moved (CONF-10)
//   next [--base ref] [--json]
//                         the step to take now (spec-design, init, dispatch, review…), from the project's state
//   approve <name>... --reason "…" [--lane name]
//   merge <branch> --delegated|--person [--into branch]  merge a branch that passes verify: the lead
//                                    (approvals.delegate.merge) or the person (the code-kit pane)
//   publish --delegated|--person      put what's merged into the base onto the remote's, as
//                                    branches.publish says: pushed, or as a pull request
//   replay <story> [--json|--brief]   a story's state rebuilt from its event log (spec 26), reading only
//   reconcile [--json] | reconcile <story>|lead --act <id> --found done|not-done --how "…"
//                                    check acts a stopped agent left open against git; record a finding
//   requests [--json]                 open approval requests and approvals in force
//   requests drop <id>|<n>|all [--json] [--reason …] [--via pane|<tool>]   drop requests nobody needs answered any more
//   ask "<question>" [--story ST-n] [--blocks] [--why …] [--option "Label: what it does"]...
//                                    the lead asks the person what it can't settle; ask [--json] lists them
//   ask answer <id> "<answer>" [--via pane|<tool>] | ask withdraw <id> --reason …
//   point --session <id> [--json] | point set <kind>:<id>... --session <id> | point clear --session <id>
//                                    what the person points at in a session, from their own tool (POINT-1)
//   report "<title>" --what … [--expected …] [--command …] [--refusal …] [--rule …]
//                                    with harness.report.on, an agent drafts a bug report for code-kit
//   report [--json] | report send|discard <id>   the person sends a draft to code-kit's GitHub, or not
//   stops [--session id] [--json]     finish checks that refused an agent's last stop, still failing
//   sent-back <branch> [--reason …]   records that a review sent the branch back at its current commit
//   standards [--json] [--for <path>...]
//                                    the project's standards, with an organisation's, and their problems
//   settings [--json] | settings set <key> <value> --reason … [--via pane]
//                                    the harness settings; set is the person's own change
//                         record approvals a person gave in chat (with approvals.lead on, the lead runs it)
//   decisions [--json] [--all]       what waits on the person in this session, and a count of each other's
//   read --json [--stream <name>]    one read of the project for a tool beside the sessions (spec 34)
//   who                              which session this is, whether it leads, and its task (spec 23)
//   sessions [--json] | sessions lead the sessions working the project; make this one the lead
//   task "<what>" --touches globs | task done | task take <session>
//                                    a working session's ad hoc task and the paths it leases
//   lanes [--json] | lanes release <lane>
//                                    the lanes running a story now, one each across sessions (spec 23)
//   ci check [--json] | ci usage [--days N] [--json]
//                                    what the project's CI spends and what multiplies it (spec 25)
//   release <version>                cut release/<version> from the base and push it: the full CI runs there
//   queue pause --reason "…" | queue resume
//                                    the lead holds the whole merge queue on purpose, and lets it go (MQ-8)
//   defer <story>... --reason "…" [--until <date|ISO time>] | defer release <story>... | defer [--json]
//                                    stories the lead holds on purpose: not dispatched, reviewed or merged (LOOP-15)
//   cloud [--json] | cloud up | cloud signin | cloud open | cloud console | cloud stop | cloud down [--discard]
//   cloud workflow [--write] [--platform <key>]   (and `--unattended` on up, open, stop and down, for that
//                                    workflow, with `--provider <name>=<address>` on up for who asked)
//                                    the project's work on a cloud machine the person owns (spec 32)
// --config <file> reads a draft (.claude/code-kit.draft.json) instead of .claude/code-kit.json.
import { tools, caller } from '../hooks/lib/adapters/agents.mjs';
import { boardState, boardText } from '../hooks/lib/board.mjs';
import { enforcing } from '../hooks/lib/productconfig.mjs';
import { impact, productModel, changedPaths } from '../hooks/lib/product.mjs';
import {
  reviewBase,
  epicScope,
  validateGroup,
  validationPlan,
  validationPlanText,
} from '../hooks/lib/epics.mjs';
import {
  evidence,
  validationView,
  validateEpic,
  acceptProof,
  epicDecisions,
} from '../hooks/lib/epicproof.mjs';
import { leadStep } from '../hooks/lib/lead-engine.mjs';
import { checkpoint, leadBrief, leadText } from '../hooks/lib/lead.mjs';
import { runLane, liveRun } from '../hooks/lib/run.mjs';
import { skillNames, skillText, skillResource } from '../hooks/lib/skills.mjs';
import { routeHook } from '../hooks/lib/adapters/route.mjs';
import {
  LAYOUTS,
  activateDraft,
  recordStatus,
  maintain,
  record,
  reportFile,
  specCheckFile,
  statePath,
} from '../hooks/lib/record.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  lstatSync,
  renameSync,
  realpathSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, posix, resolve } from 'node:path';
import {
  BASELINE_FILE,
  loadBaseline,
  writeBaseline as saveBaseline,
} from '../hooks/lib/baseline.mjs';
import {
  FACT_KINDS,
  LARGE_LINES,
  LAYER_RULES,
  SOURCE,
  adoptedLayers,
  adoptedProblem,
  breachList,
  conformProblems,
  conformance,
  factBreaches,
  followMoves,
  namedModules,
  nextStoryNumber,
  refactorPathway,
  reshapeLeft,
  storyLeft,
  storyText,
  structureFacts,
  tsconfigAliases,
  withBreach,
  withReshape,
  withoutBreach,
} from '../hooks/lib/conform.mjs';
import { matchesAny } from '../hooks/lib/glob.mjs';
import { isTestFile } from '../hooks/lib/testfiles.mjs';
import {
  CONFIG_FILE,
  approvalSettings,
  committedConfig,
  effectiveConfig,
  loadConfig,
  mergeDelegation,
  validate,
  withApprovalSetting,
} from '../hooks/lib/config.mjs';
import { diffConfigs, ownershipMoves } from '../hooks/lib/diff.mjs';
import {
  LANGUAGES,
  PYTHON,
  importsOf,
  languageOf,
  layerOf,
  layerProblems,
  pythonIndex,
  pythonTarget,
  targetOf,
} from '../hooks/lib/layers.mjs';
import {
  ADAPTERS,
  activeAdapters,
  adapterFacts,
  machineAdapterOf,
  providerAdapterOf,
} from '../hooks/lib/adapters/index.mjs';
import {
  EVENT_PARTS,
  buildSnapshot,
  mainCheckout,
  snapshotHash,
  snapshotProblems,
} from '../hooks/lib/snapshot.mjs';
import { nextStep } from '../hooks/lib/next.mjs';
import { discardReport, draftReport, readReports, sendReport } from '../hooks/lib/report.mjs';
import {
  answerQuestion,
  askQuestion,
  readQuestions,
  withdrawQuestion,
} from '../hooks/lib/questions.mjs';
import {
  POINTING_KINDS,
  describePointing,
  readPointing,
  setPointing,
} from '../hooks/lib/pointing.mjs';
import { traceFile } from '../hooks/lib/trace.mjs';
import {
  buildStatus,
  readRequirements,
  readSpecs,
  readStories,
  storyBranch,
  specCheckRows,
} from '../hooks/lib/plan.mjs';
import { remembered, withReadMemory } from '../hooks/lib/readcache.mjs';
import { storySince } from '../hooks/lib/since.mjs';
import {
  atViewport,
  designsFor,
  entryProblems,
  handedOver,
  pngSize,
  readRegister,
  sha256Of,
  strandedEntries,
  toolOf,
} from '../hooks/lib/designs.mjs';
import { movedOnBranch } from '../hooks/lib/moves.mjs';
import { evidenceDir, recordEvidence, recordSentBack, sendBacks } from '../hooks/lib/reviews.mjs';
import {
  SECURITY_AGENT,
  SECURITY_AGENT_FILE,
  reasonsInWords,
  securityReview,
} from '../hooks/lib/security.mjs';
import { storyTimes } from '../hooks/lib/timeline.mjs';
import { PROJECT, projectMap, storyMap, trail } from '../hooks/lib/storymap.mjs';
import { journal } from '../hooks/lib/journal.mjs';
import {
  INSTRUCTIONS_VERSION,
  agentRules,
  instructionsState,
  leadSection,
  writeInstructions,
} from '../hooks/lib/instructions.mjs';
import {
  dequeue,
  enqueue,
  lastMerged,
  markMerging,
  mergingNow,
  nextToMerge,
  releaseMergeLock,
  setPartners,
  takeMergeLock,
  pauseQueue,
  queuePause,
  readQueue,
  resumeQueue,
  settle,
  waiting,
} from '../hooks/lib/queue.mjs';
import { publishBase } from '../hooks/lib/publish.mjs';
import {
  briefOf,
  readEvents,
  reconcileAll,
  recordFinding,
  replay as replayEvents,
} from '../hooks/lib/events.mjs';
import {
  SETTINGS,
  VIBE,
  VIBE_ASKS,
  parseSetting,
  settingOf,
  withSetting,
} from '../hooks/lib/harness.mjs';
import { claimLead, readLoop, releaseLead, writeLoop } from '../hooks/lib/loop-state.mjs';
import {
  claimChanges,
  isIntentId,
  storyOfBranch,
  syncBoard,
  readCache,
  mergedClaims,
  teamOf,
  teamProvider,
  whoami,
} from '../hooks/lib/team.mjs';
import {
  codeowners,
  decisionRecord,
  driftHoldWords,
  driftHolds,
  driftUnchecked,
  slugOf,
} from '../hooks/lib/teamfacts.mjs';
import {
  APPROVAL_MINUTES,
  approvalLifetime,
  currentBranch,
  PANE,
  approvalHistory,
  approvalsInForce,
  decidedBy,
  delegatedMark,
  grantApprovals,
  dropRequests,
  openRequests,
  requestId,
  ownerOf,
  reviewerOf,
} from '../hooks/lib/rules.mjs';
import { DEPENDENCY_APPROVAL, dependencyApproval } from '../hooks/lib/dependencies.mjs';
import {
  PYPI_MANAGERS,
  dependencyRuleProblems,
  npmFacts,
  packageOf,
  pypiFacts,
} from '../hooks/lib/registry.mjs';
import { heldTo, laneOfBranch, verifyBranch } from '../hooks/lib/verify.mjs';
import { skippedLine } from '../hooks/lib/checks.mjs';
import { TESTS_APPROVAL } from '../hooks/lib/regression.mjs';
import { freshCheckout, matchInstalls } from '../hooks/lib/checkout.mjs';
import {
  activeDeferrals,
  deferStories,
  deferralWords,
  parseUntil,
  releaseStories,
} from '../hooks/lib/deferrals.mjs';
import { laneClaim, laneClaims, releaseLane, shortSession } from '../hooks/lib/laneclaims.mjs';
import { slicesOf } from '../hooks/lib/schedule.mjs';
import {
  joinStream,
  mainCheckoutLead,
  leadSession,
  leadSessions,
  makeLead,
  memberOf,
  readSession,
  seeSession,
  sessions,
  setTask,
  takeTask,
  turnOf,
} from '../hooks/lib/sessions.mjs';
import { globsOverlap } from '../hooks/lib/teamfacts.mjs';
import {
  askCore,
  coreRequests,
  decideCore,
  hasStreams,
  heldByCore,
  lastTurn,
  platformOf,
  sharedLanes,
  streamOfLane,
  streamOfStory,
  streamsOf,
} from '../hooks/lib/streams.mjs';
import {
  cloneCandidate,
  decidePromotion,
  decidedFor,
  promotions,
  raise,
  repeatedRequirements,
  scanForPromotions,
} from '../hooks/lib/promote.mjs';
import { evidenceMergeOptions } from '../hooks/lib/paused.mjs';
import { pruneBranches } from '../hooks/lib/branches.mjs';
import {
  BUSY_MS,
  agentBusy,
  cleanOf,
  discardWorktree,
  keptBecause,
  pruneWorktrees,
  removeWorktree,
  worktrees,
} from '../hooks/lib/worktrees.mjs';
import { decisionsFor, openDecisions } from '../hooks/lib/decisionstore.mjs';
import { WORKFLOWS_DIR, ciFindings, ciUsage, releaseBranch } from '../hooks/lib/ci.mjs';
import { COST_APPROVAL, costReport, infraFiles, money } from '../hooks/lib/costs.mjs';
import {
  clean as cleanLeftovers,
  gb,
  groupProcesses,
  leftovers,
  listProcesses,
  oldTempFolders,
  readHealth,
  strainWords,
} from '../hooks/lib/health.mjs';
import {
  Stop,
  WORKFLOW_FILE,
  carryProblem,
  cloudConsole,
  cloudDown,
  cloudJoin,
  cloudPage,
  cloudOpen,
  cloudSignin,
  cloudStatus,
  cloudStop,
  cloudUp,
  gateTerminal,
  heldThere,
  hereState,
  machineWorkflow,
  readMarker,
  watch,
} from '../hooks/lib/cloud.mjs';
import { cloudOf } from '../hooks/lib/cloudconfig.mjs';
import { previewRead } from '../hooks/lib/preview.mjs';
import { OPTIONS, readArgs } from '../hooks/lib/args.mjs';
import {
  approvalLog,
  designFacts,
  evidenceFacts,
  laneFacts,
  reviewerFact,
  specCheckFact,
} from '../hooks/lib/recordreads.mjs';
import {
  appliesTo,
  projectStandards,
  standardsFile,
  readInherited,
  standardLine,
  writeInherited,
} from '../hooks/lib/standards.mjs';

const out = (s) => process.stdout.write(`${s}\n`);
// Piped into `head` and the like: stop quietly when the reader closes.
process.stdout.on('error', (e) => {
  if (e.code === 'EPIPE') process.exit(0);
  throw e;
});
const die = (s) => {
  process.stderr.write(`${s}\n`);
  process.exit(1);
};

// `--` ends the options: what follows it is text, however it's spelled, so `ask answer Q-3 -- --via`
// answers "--via" and never sets the flag. A value can also be given as `--name=value`.
// hooks/lib/args.mjs reads them, for the hooks too, so a hook reads a call as this will.
const given = readArgs(process.argv.slice(2));
const option = (name) => given.options[name];
const location = recordStatus('.');
const toolName = option('--tool');
const file = option('--config') ?? (location.layout === 'none' ? LAYOUTS.new.config : CONFIG_FILE);
const sourcePath = (path) =>
  path === CONFIG_FILE && location.layout !== 'none' ? join(location.root, path) : resolve(path);

const depth = Number(option('--depth') ?? 2);
const baseRef = option('--base');
const branchName = option('--branch');
const reason = option('--reason');
const laneName = option('--lane');
const intoName = option('--into');
const via = option('--via');
// The person's press, in code-kit's pane (`pane`) or in another tool's that shares the project, by
// its own name, lowercase: null when the command isn't one. The hooks refuse --via from
// every agent, so only the person's own tools pass it.
function viaPress() {
  if (via === undefined) return null;
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(via))
    die(
      '--via takes "pane" (a press in the code-kit pane) or the name of the tool whose window it was pressed in: lowercase letters, digits and hyphens.',
    );
  return via;
}
const sessionId = option('--session');
// SESS-1: the session calling, as Claude Code tells every command an agent runs, unless --session says.
const callerSession = sessionId ?? caller();
// A provider's command hears which session is calling, for that session's own live link.
if (callerSession) process.env.CODE_KIT_SESSION = callerSession;
const minutesGiven = option('--minutes');
const daysGiven = option('--days');
const answerGiven = option('--answer');
const actGiven = option('--act');
const foundGiven = option('--found');
const howGiven = option('--how');
const leaseGiven = option('--lease');
const intentGiven = option('--intent');
const touchesGiven = option('--touches');
const techLeadGiven = option('--tech-lead');
const staleDaysGiven = option('--stale-days');
const intentsGiven = option('--intents');
const ownersGiven = option('--owner') ?? [];
const storyGiven = option('--story');
const whyGiven = option('--why');
const needsGiven = option('--needs');
const whatGiven = option('--what');
// `--with a --with b` and `--with a,b` alike.
const withsGiven = option('--with') ?? [];
const untilGiven = option('--until');
const expectedGiven = option('--expected');
const commandGiven = option('--command');
const refusalGiven = option('--refusal');
const ruleGiven = option('--rule');
const breachGiven = option('--breach');
const splitGiven = option('--split');
const moveGiven = option('--move');
const measuredGiven = option('--measured');
const linesGiven = option('--lines');
const platformGiven = option('--platform');
const stageGiven = option('--stage');
const providerGiven = option('--provider');
const modelGiven = option('--model');
const streamGiven = option('--stream');
const optionsGiven = option('--option') ?? [];
const flag = given.flag;
const writeBaseline = flag('--write');
const { command, rest } = given;

const tracked = () =>
  execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
const read = (path) => readFileSync(sourcePath(path), 'utf8');

function load(path = file) {
  let raw;
  try {
    raw = JSON.parse(read(path));
  } catch (e) {
    die(`${path}: ${e.message}`);
  }
  const problems = validate(raw);
  if (problems.length) die(`${path} is invalid:\n  ${problems.join('\n  ')}`);
  return { raw, config: effectiveConfig(raw, '.') };
}

/** The config as the mod reads it: whether it's there and valid, and the lead's and lanes' paths. */
function checkJson() {
  const report = {
    file,
    exists: existsSync(sourcePath(file)),
    valid: false,
    problems: [],
    // DIR-2: where the record is, for the mod.
    record: location.layout === 'none' ? LAYOUTS.new : record('.'),
    layout: location.layout,
    migration: location.message || null,
  };
  if (!report.exists) return (out(JSON.stringify(report, null, 2)), process.exit(1));
  let raw;
  try {
    raw = JSON.parse(read(file));
  } catch (e) {
    report.problems = [e.message];
    return (out(JSON.stringify(report, null, 2)), process.exit(1));
  }
  report.problems = validate(raw);
  if (report.problems.length) return (out(JSON.stringify(report, null, 2)), process.exit(1));
  const config = effectiveConfig(raw, '.');
  report.valid = true;
  report.lead = { paths: config.lead.paths };
  report.lanes = Object.fromEntries(
    Object.entries(config.lanes).map(([name, l]) => [name, { agent: l.agent, paths: l.paths }]),
  );
  report.adapters = config.adapters;
  // STRM-10: the streams' names, for the mod to read them.
  report.streams = streamsOf(config).map((st) => st.name);
  report.docs = config.docs ?? null;
  report.harness = config.harness;
  // The harness settings the person chose, as opposed to defaults: the mod asks before acting on autonomy.
  report.harnessSet = Object.keys(SETTINGS).filter((k) => settingOf(raw.harness, k) !== undefined);
  // Delegation is the base's, by the rules committed there: a branch can't grant itself merges.
  const delegation = mergeDelegation('.', config, file);
  // TEAM-1: the team, with its defaults, and who the developer at this machine is.
  report.team = teamOf(raw);
  report.me = report.team && !location.blocked ? whoami(resolve('.')) : null;
  report.delegatesMerge = delegation.delegated;
  report.firstMerge = delegation.first;
  out(JSON.stringify(report, null, 2));
}

function check() {
  if (flag('--json')) return checkJson();
  const { raw } = load();
  out(`${file} is valid.`);
  out(`Lead: ${raw.lead.paths.join(', ')}`);
  for (const [name, lane] of Object.entries(raw.lanes))
    out(`Lane ${name} (${lane.agent}): ${lane.paths.join(', ')}`);
  for (const l of raw.layers ?? []) out(`Layer ${l.name} → ${l.mayImport.join(', ') || 'nothing'}`);
  for (const c of raw.checks ?? []) out(`Check ${c.name}: ${c.run.join(' && ')}`);
  if (!raw.docs?.specs) out('No docs.specs: lanes are not held to a spec-check report.');
  for (const name of load().config.adapters) out(`Adapter ${name}: active (see \`adapters\`)`);
  // CLOUD-1: a platform the project's work can run on, and what it carries there.
  const cloud = cloudOf(raw);
  if (cloud) {
    const travels = carryProblem(resolve('.'), cloud.carry);
    if (travels) die(`${file}: ${travels}`);
    out(
      `Cloud: the project's work can run on ${cloud.adapter.label} (see \`cloud\`); idle sessions there end after ${cloud.idleMinutes} minutes${cloud.carry.length ? `; carries ${cloud.carry.join(', ')}` : ''}`,
    );
  }
  const team = teamOf(raw);
  if (team && !location.blocked) {
    const me = whoami(resolve('.'));
    out(
      `Team: ${team.techLead} is the tech lead; a claim is stale after ${team.staleDays} working day${team.staleDays === 1 ? '' : 's'} without a push; provider ${team.provider === 'github' ? 'GitHub' : (team.provider.name ?? team.provider.command)}.`,
    );
    for (const [lane, owners] of Object.entries(team.owners))
      out(`Lane ${lane} is owned by ${owners.join(', ')}`);
    out(
      me
        ? `You are ${me}${me === team.techLead ? ', the tech lead' : ''}.`
        : "You aren't signed in to GitHub (gh auth login), so claims and owners can't be checked.",
    );
  }
}

/** SESS-1: which session the caller is, whether it leads the project, and its task. */
function whoAmI() {
  load();
  const root = resolve('.');
  const me = callerSession ? readSession(root, callerSession) : null;
  if (!me)
    return out(
      callerSession
        ? `Session ${shortSession(callerSession)}, which code-kit hasn't recorded yet.`
        : 'Not run from a Claude Code session, so no member of the team.',
    );
  const lead = leadSession(root, Date.now(), me.stream ?? null);
  // STRM-2: in a project built as streams, which stream the session leads or works in.
  const of = me.stream ? ` of the ${me.stream} stream` : '';
  out(
    `${memberOf(me)}: ${me.role === 'lead' ? `the lead session${of}` : `a working session${of}${lead ? ` (${memberOf(lead)} leads)` : ' (no session leads now)'}`}${me.task ? `, working on "${me.task.title}"` : ''}.`,
  );
}

function who(paths) {
  const { config } = load();
  for (const p of paths) {
    const layer = layerOf(p, config.layers);
    const reviewer = reviewerOf(p, config);
    const whose =
      ownerOf(p, config) ??
      (reviewer
        ? `any agent may write it; ${reviewer === 'lead' ? 'the lead' : `the ${reviewer} lane`} reviews it`
        : 'nobody');
    out(`${p}: ${whose}${layer ? ` · layer ${layer.name}` : ''}`);
  }
}

function unowned() {
  const { config } = load();
  const files = tracked();
  const nobody = files.filter(
    (p) =>
      !ownerOf(p, config) &&
      !p.startsWith(`${record(resolve('.')).dir}/`) &&
      !matchesAny(p, config.anyActor),
  );
  nobody.forEach(out);
  out(`${nobody.length} of ${files.length} tracked files have no owner.`);
}

function diff() {
  if (file === CONFIG_FILE)
    die(`Pass the draft to compare: diff --config ${record(resolve('.')).draft}`);
  const live = load(CONFIG_FILE);
  const draft = load(file);
  const lines = diffConfigs(live.raw, draft.raw);
  const moves = ownershipMoves(tracked(), live.config, draft.config);
  if (lines.length === 0 && moves.length === 0) return out('No changes.');
  lines.forEach(out);
  const byRoute = Map.groupBy(moves, (m) => `${m.from} → ${m.to}`);
  for (const [route, files] of byRoute) {
    out(
      `Owner ${route}: ${files.length} file(s), e.g. ${files
        .slice(0, 3)
        .map((m) => m.file)
        .join(', ')}`,
    );
  }
}

/** Every layer violation in tracked code, by file. */
function violations(config) {
  const found = {};
  for (const rel of tracked().filter((f) => languageOf(f) && existsSync(f))) {
    const problems = layerProblems(rel, read(rel), config, { root: '.' });
    if (problems.length) found[rel] = problems;
  }
  return found;
}

/** What to record: everything at adoption; afterwards only what was already recorded (it only shrinks). */
function toRecord(found, config) {
  if (!existsSync(BASELINE_FILE)) return { keep: found, refused: [] };
  const { layers: before, languages } = loadBaseline('.');
  // CONF-8: the layers this branch adopts (new, or with a changed rule) may record their violations.
  const from = findBase(config, false);
  let baseLayers = null;
  try {
    baseLayers = from
      ? JSON.parse(
          execFileSync('git', ['show', `${from}:${CONFIG_FILE}`], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
          }),
        ).layers
      : null;
  } catch {
    baseLayers = null; // the base has no config: the adopting change records everything
  }
  const adopted = baseLayers
    ? adoptedLayers(baseLayers, JSON.parse(read(CONFIG_FILE)).layers)
    : new Set(config.layers.map((l) => l.name));
  const keep = {};
  const refused = [];
  for (const [rel, problems] of Object.entries(found)) {
    // A language the baseline wasn't taken for has its violations recorded now, the once.
    const newLanguage = !languages.includes(languageOf(rel));
    const known = problems.filter(
      (p) => newLanguage || (before[rel] ?? []).includes(p) || adoptedProblem(p, adopted),
    );
    if (known.length) keep[rel] = known;
    refused.push(...problems.filter((p) => !known.includes(p)));
  }
  return { keep, refused };
}

function baseline() {
  const { config } = load();
  const found = violations(config);
  const count = Object.values(found).flat().length;
  Object.values(found).flat().forEach(out);
  out(`${count} violation(s) in ${Object.keys(found).length} file(s).`);
  if (!writeBaseline) return;
  const { keep, refused } = toRecord(found, config);
  // The standards' breaches (spec 30) stay as conform keeps them.
  saveBaseline('.', { layers: keep, languages: LANGUAGES });
  out(
    `Recorded ${Object.values(keep).flat().length} in ${BASELINE_FILE}: these don't block; new ones do.`,
  );
  if (refused.length) {
    die(`Not recorded (the baseline only shrinks); fix these instead:\n  ${refused.join('\n  ')}`);
  }
}

/** Workspace packages by name (package.json "name" → its folder), plus the config's aliases. */
function aliases() {
  const found = {};
  for (const p of tracked().filter((f) => f.endsWith('/package.json'))) {
    try {
      const name = JSON.parse(read(p)).name;
      if (name) found[name] = posix.dirname(p);
    } catch {
      // not a readable manifest
    }
  }
  const configured = existsSync(file) ? (JSON.parse(read(file)).importAliases ?? {}) : {};
  return { ...found, ...configured };
}

function graph() {
  const known = aliases();
  const files = tracked();
  // An import names a file without its extension, or a folder (its index): group files by their folder.
  const stems = new Set(files.map((f) => f.replace(/\.[^./]+$/, '')));
  const folderOf = (p) => (stems.has(p) || files.includes(p) ? posix.dirname(p) : p);
  const folder = (p) => folderOf(p).split('/').slice(0, depth).join('/');
  const edges = new Map();
  const python = pythonIndex(files.filter((f) => PYTHON.test(f)));
  for (const rel of files.filter((f) => languageOf(f) && existsSync(f))) {
    for (const spec of importsOf(read(rel), rel)) {
      const target = PYTHON.test(rel)
        ? pythonTarget(spec, rel, python)
        : targetOf(spec, rel, known);
      const real =
        target &&
        (stems.has(target) || files.some((f) => f === target || f.startsWith(`${target}/`)));
      if (!real) continue; // a package, or a path that doesn't exist (e.g. text inside a test fixture)
      const edge = `${folder(rel)} → ${folder(target)}`;
      if (folder(rel) !== folder(target)) edges.set(edge, (edges.get(edge) ?? 0) + 1);
    }
  }
  [...edges]
    .sort((a, b) => b[1] - a[1])
    .forEach(([edge, n]) => out(`${String(n).padStart(5)}  ${edge}`));
  out(`${edges.size} folder-to-folder dependencies at depth ${depth}.`);
}

// READ-3: asked once per ref within a read.
const refExists = (ref) =>
  remembered(`ref ${resolve('.')} ${ref}`, () => {
    try {
      execFileSync('git', ['rev-parse', '--verify', '--quiet', ref], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  });

/** The branch work merges into: --base, else the first protected branch (on origin first when `remote`); null if none exists. */
function findBase(config, remote) {
  if (baseRef) return refExists(baseRef) ? baseRef : die(`--base ${baseRef} is not a known ref.`);
  const name = config.branches.protected[0];
  const order = remote ? [`origin/${name}`, name] : [name, `origin/${name}`];
  return order.find(refExists) ?? null;
}

function base(config, remote) {
  const name = config.branches.protected[0];
  return (
    findBase(config, remote) ?? die(`Neither ${name} nor origin/${name} exists; pass --base <ref>.`)
  );
}

const VERIFY_GROUPS = {
  ownership: 'Ownership',
  protected: 'Protected paths and the approval log',
  layers: 'Layer rules',
  baseline: 'Baseline',
  design: 'Designs before screens',
  evidence: 'Builds compared with their designs',
  preview: 'Previews of every state',
  tests: 'Weakened tests',
  regression: 'Fixes and their tests',
  standards: 'Standards',
  cost: 'Running cost',
  checks: 'Checks',
};

// The lead merges a reviewed branch into a protected branch on its own, only where the config delegates
// merges, and only when `verify` passes on that branch, checks included. A person merges with git.
// With --person, the person merges (the mod passes it for a press in its pane): the same verify first,
// with no delegation needed. The hooks refuse --person from every agent.
/** The config committed on `ref`, or null when it has none yet; an invalid one stops here. */
function configAt(ref) {
  // A custom CLI config cannot opt out of the protected project's acceptance policy.
  if (file !== CONFIG_FILE) {
    const protectedRules = committedConfig('.', ref, CONFIG_FILE);
    if (protectedRules.error) die(protectedRules.error);
    if (enforcing(protectedRules.config)) return protectedRules.config;
  }
  const { config, error } = committedConfig('.', ref, file);
  if (error) die(error);
  return config ?? null;
}

/**
 * SETUP-2: a project set up before setup committed its rules onto the base has none there, so nothing
 * could be merged by the lead. `queue rules` commits the rules as committed on this branch (the ones the
 * person approved) onto the base, as setup now does, without checking the base out: a commit of the base
 * with those files changed, the base moved to it. Only while the base has no rules, and only the lead.
 */
function rulesOntoBase(root, config) {
  const into = intoName ?? config.branches.protected[0];
  const git = (args, opts = {}) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', ...opts }).trim();
  const head = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (head === into)
    die(
      `You're on ${into}: commit ${file} here as setup does (\`git add ${file} && git commit\`), which the hooks allow while ${into} has no rules.`,
    );
  if (configAt(into))
    return out(
      `${into} already has code-kit's rules committed; the merge queue merges under them.`,
    );
  if (!configAt('HEAD'))
    die(
      `${head} has no ${file} committed. Commit the rules the person approved first, then run this again.`,
    );
  const used = git(['worktree', 'list', '--porcelain'])
    .split('\n')
    .some((l) => l === `branch refs/heads/${into}`);
  if (used)
    die(
      `${into} is checked out in a worktree, so moving it here would leave that checkout behind. Commit ${file} in that checkout instead (the hooks allow it while ${into} has no rules).`,
    );
  // The rules, and the baseline of existing violations they were approved with.
  const files = [file, BASELINE_FILE].filter((f) => {
    try {
      execFileSync('git', ['-C', root, 'cat-file', '-e', `HEAD:${f}`], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  });
  const index = join(tmpdir(), `code-kit-rules-${process.pid}`);
  const env = { ...process.env, GIT_INDEX_FILE: index };
  try {
    git(['read-tree', into], { env });
    for (const f of files)
      git(
        ['update-index', '--add', '--cacheinfo', `100644,${git(['rev-parse', `HEAD:${f}`])},${f}`],
        {
          env,
        },
      );
    const tree = git(['write-tree'], { env });
    const before = git(['rev-parse', into]);
    const commit = git(
      [
        'commit-tree',
        tree,
        '-p',
        before,
        '-m',
        `code-kit's rules onto ${into}, as the person approved them on ${head}\n\nFrom now on ${into}'s committed rules decide who merges into it.`,
      ],
      { env },
    );
    git(['update-ref', `refs/heads/${into}`, commit, before]);
  } finally {
    rmSync(index, { force: true });
  }
  const now = configAt(into);
  out(
    `Committed ${files.join(' and ')} onto ${into}, from ${head}. ${now?.approvals.delegate?.merge ? 'The lead merges the queue from now on (code-kit queue merge --delegated).' : `${into}'s rules don't delegate merges, so the person merges the queue.`}`,
  );
}

/** Why the first merge into `into`, which has no config committed yet, is the person's. */
const firstMerge = (into, branch) =>
  `${into} has no ${file} committed yet, so it delegates nothing. Put the approved rules onto it first: \`node "${process.argv[1]}" queue rules\`. Then merge ${branch} again; from then on ${into}'s committed rules decide who merges.`;

/** Why a merge didn't happen: `refused` (the rules), `verify` (problems) or `conflict`. */
class MergeStop extends Error {
  /**
   * `first`: the first problem's first line, for the queue's record of why (#57). `at`: the group's
   * branches the stop is down to, when it's known (MQ-7); null when it's the group's as a whole.
   */
  constructor(kind, message, first = null, at = null) {
    super(message);
    this.kind = kind;
    this.first = first;
    this.at = at;
  }
}

/**
 * #70: the ecosystem a lane's packages come from, by the manifests in its paths: `uv` for a lane with a
 * pyproject.toml, requirements file or uv.lock and no package.json, otherwise `npm`.
 */
function laneEcosystem(config, lane) {
  const paths = lane ? (config.lanes[lane]?.paths ?? []) : (config.lead?.paths ?? []);
  const tracked = (spawnSync('git', ['ls-files'], { encoding: 'utf8' }).stdout ?? '')
    .split('\n')
    .filter((f) => f && matchesAny(f, paths));
  const named = (re) => tracked.some((f) => re.test(f.split('/').at(-1)));
  return named(/^(pyproject\.toml|uv\.lock|requirements[\w.-]*\.txt|Pipfile)$/) &&
    !named(/^package\.json$/)
    ? 'uv'
    : 'npm';
}

/** Who merges, from the flags: the lead within the delegated rules, or the person. */
function mergeMode() {
  const byPerson = flag('--person');
  if (!flag('--delegated') && !byPerson)
    die(
      'code-kit merge needs --delegated (the lead, within the delegated rules) or --person (the person, as from the code-kit pane).',
    );
  if (flag('--delegated') && byPerson)
    die("A merge is either the lead's (--delegated) or the person's (--person), not both.");
  return byPerson;
}

/**
 * MQ-6: what's merged into the base, put onto the remote's as the base's rules say (`branches.publish`):
 * pushed, or as a pull request. Moving the remote's base is the person's, or the lead's where pushing it
 * is delegated; otherwise a pull request waits for the person. '' where the base doesn't publish.
 */
function publishAfter(config, byPerson) {
  const into = intoName ?? config.branches.protected[0];
  const target = configAt(into) ?? config;
  const mode = target.branches.publish;
  if (!mode) return '';
  const mayMove = byPerson || target.approvals.delegate?.push === true;
  return ` ${publishBase(mainCheckout(resolve('.')), into, { mode, mayMove }).message}`;
}

/** `publish --delegated|--person`: publishes what's merged and not yet on the remote, as a merge does. */
function publish() {
  const { config } = load();
  const byPerson = mergeMode();
  const into = intoName ?? config.branches.protected[0];
  if (!(configAt(into) ?? config).branches.publish)
    return out(
      `${into}'s rules don't say how merges reach the remote ("branches.publish" isn't set), so code-kit leaves pushing ${into} to you.`,
    );
  out(publishAfter(config, byPerson).trim());
}

/**
 * HUBR-9: the team provider's word on drift for `branches`: which its open findings hold (`holds`,
 * Map(branch → findings)), why in words (`words(branch, findings)`), and `note`, that nothing was
 * checked, when it didn't answer. `fresh` asks it now, as a merge does; otherwise its state as last read,
 * as the queue's list and `next` do. GitHub's provider checks no drift, so it's never asked.
 */
function driftNow(config, branches, { fresh = false } = {}) {
  const none = { holds: new Map(), note: null, words: () => '' };
  const team = teamOf(config);
  if (!team || team.provider === 'github' || !branches.length) return none;
  const root = resolve('.');
  const state = fresh ? teamProvider(root, team).state({ fresh: true }) : readCache(root);
  if (!state && !fresh) return none;
  return {
    holds: driftHolds(state, branches),
    note: driftUnchecked(state),
    words: (branch, findings) =>
      driftHoldWords(branch, findings, {
        techLead: team.techLead,
        provider: state?.provider?.name ?? team.provider.name ?? null,
      }),
  };
}

function merge(branch) {
  const { config } = load();
  const byPerson = mergeMode();
  const drift = driftNow(config, [branch], { fresh: true });
  const findings = drift.holds.get(branch);
  if (findings) die(`Nothing was merged. ${drift.words(branch, findings)}`);
  const root = mainCheckout(resolve('.'));
  try {
    const { message } = mergeOne(branch, config, byPerson);
    // A branch merged outside the queue leaves it too, as one the queue merged would.
    settle(root, branch, 'merged');
    out(`${message}${publishAfter(config, byPerson)}${drift.note ? ` ${drift.note}` : ''}`);
  } catch (e) {
    if (!(e instanceof MergeStop)) throw e;
    if (e.kind !== 'already') die(e.message);
    settle(root, branch, 'merged', 'already in the base');
    out(e.message);
  }
}

/**
 * Verifies `branch`, checks included, and merges it into the base (`--into`, or the first protected
 * branch). With `commit`, the commit the lead's review passed, it verifies and merges exactly that
 * commit, and refuses if the branch has moved on from it. Returns { into, message }; throws a
 * MergeStop when nothing was merged.
 */
function mergeOne(branch, config, byPerson, commit = null, partners = [], validateOnly = false) {
  const refuse = (message) => {
    throw new MergeStop('refused', message);
  };
  const into = intoName ?? config.branches.protected[0];
  // Whether the lead may merge, and which branches are protected, are the target's rules.
  // A person may make the first merge, under the rules it brings; the lead may not.
  const pinned = branchTip(into);
  const target = configAt(pinned ?? into) ?? (byPerson ? config : refuse(firstMerge(into, branch)));
  const governed = enforcing(target);
  if (governed) {
    if (!commit)
      refuse(
        'Review and queue every branch of this capability. Use code-kit queue validate and queue merge.',
      );
    config = target;
  } else if (validateOnly)
    refuse('Set product.mode to enforce on the protected base before queue validation.');
  if (!validateOnly && !byPerson && !target.approvals.delegate?.merge)
    refuse(
      `${into} doesn't delegate merges to the lead ("approvals.delegate.merge" isn't true in its ${file}). A person merges after review.`,
    );
  if (!target.branches.protected.includes(into))
    refuse(`${into} isn't a protected branch; merge into it with git.`);
  if (target.branches.protected.includes(branch)) refuse(`${branch} is itself a protected branch.`);
  // The main checkout, found once, before anything is removed: a merge run from inside the lane's own
  // worktree must still reach the project's state when that worktree is done with.
  const root = mainCheckout(resolve('.'));
  const g = (cwd, ...a) =>
    execFileSync('git', ['-C', cwd, ...a], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    });
  try {
    g(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`);
  } catch {
    refuse(`There is no branch ${branch}.`);
  }
  const checkedOut = (b) =>
    g(root, 'worktree', 'list', '--porcelain')
      .split('\n\n')
      .map((w) => ({ path: w.match(/^worktree (.+)$/m)?.[1], ref: w.match(/^branch (.+)$/m)?.[1] }))
      .find((w) => w.ref === `refs/heads/${b}`)?.path;
  const contains = (ref, commit) =>
    spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', commit, ref]).status === 0;
  // What a checkout holds uncommitted, tracked or not: each path, a rename's both.
  const uncommitted = (dir) => {
    const parts = g(dir, 'status', '--porcelain=v1', '-z', '--untracked-files=all').split('\0');
    const paths = [];
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      paths.push(parts[i].slice(3));
      if (/^[RC]/.test(parts[i])) paths.push(parts[++i]);
    }
    return paths;
  };
  // MQ-1: only what the merge changes has to be committed in the base's checkout: git carries every other
  // change, which tools sharing the checkout (a log a tool appends to each turn) make at any time.
  const inTheWay = (dir, tips) => {
    // A non-fast-forward merge needs a clean index, even for unrelated paths.
    // Keep the review queued while its owner finishes staging their own work.
    if (g(dir, 'diff', '--cached', '--name-only', '-z').length)
      fail(
        'Nothing was merged: ' +
          dir +
          ' has staged changes. Finish those changes first. The reviewed branch stays in the queue.',
      );
    const lands = new Set(
      tips.flatMap((t) =>
        g(dir, 'diff', '--name-only', '--no-renames', `HEAD...${t}`).split('\n').filter(Boolean),
      ),
    );
    return uncommitted(dir).filter((f) => lands.has(f));
  };
  const dirtyWords = (dir, files) =>
    `Nothing was merged: ${into}'s checkout (${dir}) has uncommitted changes to ${files.length === 1 ? 'a file' : 'files'} this merge changes (${files.slice(0, 5).join(', ')}${files.length > 5 ? `, and ${files.length - 5} more` : ''}). Commit or stash ${files.length === 1 ? 'it' : 'them'} there, then merge again; changes to other files are carried as they are.`;
  const temporary = [];
  // A stop is thrown at once, so every way out of here removes the temporary worktrees first.
  const cleanup = () => {
    for (const t of temporary.splice(0)) {
      if (t.remove) {
        t.remove();
        continue;
      }
      try {
        g(root, 'worktree', 'remove', '--force', t);
      } catch {
        // already gone
      }
    }
  };
  const fail = (message, kind = 'refused', first = null, at = null) => {
    cleanup();
    throw new MergeStop(kind, message, first, at);
  };
  const worktree = (b, detach) => {
    const dir = mkdtempSync(join(tmpdir(), 'code-kit-merge-'));
    rmSync(dir, { recursive: true });
    g(root, 'worktree', 'add', '--quiet', ...(detach ? ['--detach'] : []), dir, b);
    temporary.push(dir);
    return dir;
  };
  try {
    const tip = g(root, 'rev-parse', `refs/heads/${branch}`).trim();
    const group = [{ branch, commit }, ...partners];
    let scope;
    if (governed) {
      try {
        scope = validateGroup(root, config, pinned, readQueue(root), group);
      } catch (e) {
        fail(e.message);
      }
    }
    if (commit && tip !== commit)
      fail(
        `Nothing was merged: ${branch} has moved on since its review passed (${commit.slice(0, 7)} → ${tip.slice(0, 7)}). Review it again, then queue it.`,
        'moved',
      );
    // A branch whose commit the base already holds has nothing left to merge: it isn't verified again
    // (against the base it's an empty change, which says nothing) and never sent back.
    if (contains(into, tip))
      fail(
        `${branch} is already merged into ${into}: ${into} holds its commit ${tip.slice(0, 7)}, so there's nothing of it left to merge.`,
        'already',
      );
    // MQ-1: verified as it will land: the branch merged with the base as it is now, in a fresh checkout
    // with its own copy of the installs. They're the base's checkout's (the main checkout's), which match
    // the base; where the merged tree's manifests or lockfiles differ from them, the install runs there.
    // A branch's worktree can be far behind the base, or have no installs at all.
    const baseCheckout = checkedOut(into);
    const installsFrom = baseCheckout ?? root;
    if (baseCheckout) {
      const blocking = inTheWay(baseCheckout, [
        tip,
        ...partners.map((p) => `refs/heads/${p.branch}`),
      ]);
      if (blocking.length) fail(dirtyWords(baseCheckout, blocking));
    }
    let fresh;
    try {
      fresh = freshCheckout(root, pinned ?? into, {
        merge: tip,
        installsFrom,
        prefix: 'code-kit-merge-',
      });
    } catch (e) {
      if (!e.conflict) throw e;
      fail(
        `Nothing was merged: ${branch} doesn't merge cleanly into ${into}. Merge ${into} into ${branch} and resolve it there, then merge again.\n${e.message}`,
        'conflict',
        null,
        [branch],
      );
    }
    temporary.push(fresh);
    const verifyIn = fresh.dir;
    // MQ-7: a group lands as one: its partners merged into the same tree, which the checks run on. A
    // partner the base already holds has nothing left to merge.
    const members = partners
      .map((p) => ({ ...p, tip: g(root, 'rev-parse', `refs/heads/${p.branch}`).trim() }))
      .filter((m) => !contains(into, m.tip));
    if (governed && (members.length !== partners.length || members.some((m) => m.tip !== m.commit)))
      fail('A reviewed member moved. Refresh the queue before validation.');
    const mergeInto = (dir, ref) =>
      spawnSync(
        'git',
        [
          '-C',
          dir,
          '-c',
          'user.name=code-kit',
          '-c',
          'user.email=code-kit@localhost',
          ...evidenceMergeOptions(dir, ref),
        ].concat(['merge', '--no-ff', '--no-edit', '--quiet', ref]),
        { encoding: 'utf8' },
      );
    for (const m of members) {
      const merged = mergeInto(verifyIn, m.tip);
      if (merged.status === 0) continue;
      // MQ-7: a member that doesn't merge onto the base alone is the one at fault; one that does
      // conflicts with its partners, which the group resolves together.
      const alone = freshCheckout(root, into, { prefix: 'code-kit-merge-', installsFrom: null });
      temporary.push(alone);
      const onBase = mergeInto(alone.dir, m.tip).status === 0;
      fail(
        onBase
          ? `Nothing was merged: ${m.branch} doesn't merge cleanly with ${branch} on ${into}. Merge one into the other and resolve it there, then merge again.\n${`${merged.stdout ?? ''}${merged.stderr ?? ''}`.trim()}`
          : `Nothing was merged: ${m.branch} doesn't merge cleanly into ${into}. Merge ${into} into ${m.branch} and resolve it there, then merge again.\n${`${merged.stdout ?? ''}${merged.stderr ?? ''}`.trim()}`,
        'conflict',
        null,
        onBase ? null : [m.branch],
      );
    }
    const assembled = g(verifyIn, 'rev-parse', 'HEAD').trim();
    // MQ-1: the checks run with installs that match the merged tree, and say whose they were.
    const installs = matchInstalls(verifyIn, installsFrom, { prepare: config.regression?.prepare });
    const installedWith = installs.command
      ? `installed with \`${installs.command}\` in the merged tree, since ${installs.differ.length ? `its ${installs.differ.join(', ')} differ${installs.differ.length === 1 ? 's' : ''} from ${installsFrom}'s` : `${installsFrom} had nothing installed`}`
      : installs.differ.length
        ? `with the installs of ${installsFrom}, which may not match: the merged tree's ${installs.differ.join(', ')} differ${installs.differ.length === 1 ? 's' : ''} from its, and code-kit knows no install for them (set regression.prepare to the command that installs, and the queue runs it there)`
        : installs.copied
          ? `with the installs of ${installsFrom}`
          : installs.lockfile
            ? `with no installs, since ${installsFrom} has none: install there, and the queue copies them`
            : null;
    if (installs.failed)
      fail(
        `Nothing was merged: the merged tree's checks need its own installs (${installs.differ.length ? `its ${installs.differ.join(', ')} differ from ${installsFrom}'s` : `${installsFrom} has nothing installed`}), and \`${installs.command}\` ${installs.failed.missing ? "isn't installed here" : 'failed'} in ${verifyIn}${installs.failed.output ? `:\n${installs.failed.output}` : '.'}\nThat says nothing against ${branch}, so it keeps its place in the queue. Make the install work (or set regression.prepare to the command that installs), then merge again.`,
        'installs',
      );
    const lane = members.length ? null : laneOfBranch(branch, config);
    const {
      changed,
      found,
      skipped,
      unrun: initialUnrun,
    } = verifyBranch({
      root: verifyIn,
      base: pinned ?? into,
      config,
      lane,
      checks: true,
      fixes: !members.length,
      branch,
    });
    // MQ-7: what the merged tree's checks found is the group's; what a member's own changes break is its.
    let unrun = initialUnrun;
    const groupWide = Object.values(found).flat().length > unrun;
    const faulty = new Set();
    // MQ-7: each member is still held to its own lane's paths, for its own changes alone: measured against
    // the base merged with its partners, so a lane's branch built on its lead partner's (as dispatch has
    // it) isn't held to the partner's files. A partner built on this member already holds the member's
    // commits, so it's left out of the member's base, which would otherwise show no change at all.
    for (const b of members.length ? [{ branch, tip }, ...members] : []) {
      // Use the member's own changes for lane ownership and regression evidence.
      const own = freshCheckout(root, pinned ?? into, {
        prefix: 'code-kit-merge-',
        installsFrom: null,
      });
      temporary.push(own);
      const others = [{ branch, tip }, ...members].filter(
        (x) => x.branch !== b.branch && !contains(x.tip, b.tip),
      );
      for (const o of others) {
        const merged = mergeInto(own.dir, o.tip);
        if (merged.status !== 0)
          fail(
            `Nothing was merged: ${o.branch} doesn't merge cleanly with ${b.branch}'s partners on ${into}. Merge one into the other and resolve it there, then merge again.\n${`${merged.stdout ?? ''}${merged.stderr ?? ''}`.trim()}`,
            'conflict',
          );
      }
      const withPartners = g(own.dir, 'rev-parse', 'HEAD').trim();
      g(own.dir, 'checkout', '--quiet', '--detach', b.tip);
      const held = verifyBranch({
        root: own.dir,
        base: withPartners,
        config,
        lane: laneOfBranch(b.branch, config),
        checks: false,
        fixes: true,
        ownersOnly: true,
        branch: b.branch,
        // The ownership checkout has no dependencies. Supply them directly to the proof.
        installsFrom,
      });
      unrun += held.unrun;
      if (Object.values(held.found).flat().length > held.unrun) faulty.add(b.branch);
      for (const key of Object.keys(found)) {
        found[key].push(...held.found[key].map((p) => `${b.branch}: ${p}`));
      }
    }
    const problems = [
      ...new Set(
        Object.entries(VERIFY_GROUPS).flatMap(([key, title]) =>
          found[key].map((p) => `${title}: ${p.split('\n').join('\n    ')}`),
        ),
      ),
    ];
    // #62: a check that only ran out of time, or couldn't run for want of an install, says nothing against
    // the branch: it's tried again.
    if (unrun && Object.values(found).flat().length === unrun)
      fail(
        `Nothing was merged: ${unrun === 1 ? 'a check' : 'checks'} on ${branch} couldn't run or didn't finish, which says nothing against the branch (checked in ${verifyIn}${installedWith ? `, ${installedWith}` : ''}):\n  ${problems.join('\n  ')}\nIt stays at the head of the queue; make the install work, or merge again once fewer suites are running.`,
        'unfinished',
      );
    if (problems.length)
      fail(
        `Nothing was merged. code-kit verify found ${problems.length} problem(s) on ${branch} (checked in ${verifyIn}${installedWith ? `, ${installedWith}` : ''}):\n  ${problems.join('\n  ')}\nSend it back to its lane, or fix it, then merge again.`,
        'verify',
        problems[0].split('\n')[0],
        members.length && !groupWide ? [...faulty] : null,
      );
    const unchanged = () => {
      if (
        branchTip(into) !== pinned ||
        [{ branch, tip }, ...members].some((m) => branchTip(m.branch) !== m.tip)
      )
        fail(
          'The protected base or a reviewed tip changed during validation. Refresh the queue and revalidate.',
        );
      if (governed) {
        const entries = readQueue(root);
        const next = nextToMerge(
          epicScope(root, config, pinned, entries).entries,
          driftNow(
            config,
            group.map((m) => m.branch),
            { fresh: true },
          ).holds,
          heldBranches(root, config),
        );
        if (
          queuePause(root) ||
          !next.head ||
          JSON.stringify([next.head, ...next.partners].map((e) => [e.branch, e.commit])) !==
            JSON.stringify(group.map((e) => [e.branch, e.commit]))
        )
          fail('The reviewed group or its holds changed. Check the queue again.');
        if (
          g(verifyIn, 'rev-parse', 'HEAD').trim() !== assembled ||
          g(verifyIn, 'diff', '--name-only', 'HEAD', '--').trim()
        )
          fail(
            'A check changed the integrated checkout. Keep tracked inputs unchanged and revalidate.',
          );
      }
    };
    unchanged();
    if (governed) {
      let report;
      try {
        report = validateEpic({
          root,
          dir: verifyIn,
          config,
          base: pinned,
          group,
          ...scope,
          paths: changed,
        });
      } catch (e) {
        fail('Epic validation stopped. ' + e.message);
      }
      unchanged();
      const message =
        report.id +
        ' ' +
        report.coverage.passed +
        '/' +
        report.coverage.total +
        ' obligations. ' +
        report.reason +
        ' Inspect code-kit epic ' +
        report.id +
        ' --json.';
      if (report.action !== 'merge') fail(message);
      if (validateOnly) return { into, message };
    }
    const mergeIn = checkedOut(into) ?? worktree(into, false);
    // Checked again now the verify is done: only changes to what the merge changes stop it.
    const blocking = inTheWay(mergeIn, [tip, ...members.map((m) => m.tip)]);
    if (blocking.length) fail(dirtyWords(mergeIn, blocking));
    const before = g(mergeIn, 'rev-parse', 'HEAD').trim();
    const together = members.length
      ? ` together with ${members.map((m) => m.branch).join(', ')} (MQ-7)`
      : '';
    unchanged();
    if (governed) {
      // One ref advance, exactly the tested tree. Keep every reviewed tip as a parent.
      const message =
        group.map((m) => 'Merge ' + m.branch + ' into ' + into).join('\n') +
        '\n\nVerified with code-kit verify and epic validation at ' +
        pinned +
        '.';
      const landed = g(
        root,
        'commit-tree',
        assembled + '^{tree}',
        '-p',
        pinned,
        ...group.flatMap((m) => ['-p', m.commit]),
        '-m',
        message,
      ).trim();
      unchanged();
      if (g(mergeIn, 'symbolic-ref', 'HEAD').trim() !== 'refs/heads/' + into)
        fail('The base checkout switched branches. Revalidate.');
      try {
        g(mergeIn, 'merge', '--ff-only', '--quiet', landed);
      } catch {
        fail(
          'The base could not fast-forward to the tested candidate. Check the checkout and revalidate.',
        );
      }
    } else
      for (const b of [{ branch, tip, commit }, ...members]) {
        try {
          g(
            mergeIn,
            ...evidenceMergeOptions(mergeIn, b.tip),
            'merge',
            '--no-ff',
            '-m',
            `Merge ${b.branch} into ${into}`,
            '-m',
            `Verified with code-kit verify (${changed.length} file(s)${lane ? `, held to ${heldTo(lane)}` : ''}) at ${b.tip.slice(0, 7)}${b.commit ? ', the commit the review passed,' : ''}${together && b.branch === branch ? together : ''} and merged ${byPerson ? 'by the person, from the code-kit pane' : 'by the lead within the delegated rules'}.${skipped.length ? ` ${notRun(skipped)}` : ''}`,
            b.tip,
          );
        } catch (e) {
          try {
            g(mergeIn, 'merge', '--abort');
          } catch {
            // nothing to abort
          }
          // A group's earlier members stay merged only if the whole group lands: undo them.
          if (b.branch !== branch) g(mergeIn, 'reset', '--hard', before);
          fail(
            `Nothing was merged: ${b.branch} doesn't merge cleanly into ${into}. Merge ${into} into ${b.branch} and resolve it there, then merge again.\n${String(e.stderr ?? e.message).trim()}`,
            'conflict',
            null,
            [b.branch],
          );
        }
      }
    // The branches are in the base now, so the queue says so at once: releasing the claims and taking
    // away the worktrees below can take minutes (a team provider that's slow to answer, big installs),
    // and a run stopped meanwhile would leave merged branches waiting.
    for (const b of [{ branch }, ...members]) settle(root, b.branch, 'merged');
    // TEAM-1: a merged story's claim ends, whoever merged it, and so does any an earlier merge left.
    const team = teamOf(config);
    const stories = [branch, ...members.map((m) => m.branch)].map(storyOfBranch).filter(Boolean);
    let unreleased = '';
    if (team) {
      const provider = teamProvider(root, team);
      for (const story of stories) {
        const left = provider.release(story, { merged: true });
        if (!left?.ok)
          unreleased += ` Its claim on ${story} wasn't released (${left?.why ?? "the team provider didn't answer"}): run code-kit team release ${story}.`;
      }
      for (const s of mergedClaims(root, provider.state()?.claims ?? [], into))
        if (!stories.includes(s)) provider.release(s, { merged: true });
    }
    // LEAN-8: the merged branch's worktree, and any other that's done with, go now; not the one this
    // command runs in, which would leave its shell in a folder that's gone.
    const { removed: pruned, kept } = pruneWorktrees(root, config);
    const here = kept.find((k) => k.here);
    const removed = `${
      pruned.length
        ? ` Removed ${pruned.length} worktree${pruned.length === 1 ? '' : 's'} that ${pruned.length === 1 ? 'was' : 'were'} done with.`
        : ''
    }${here?.merged ? ` Kept ${here.label}'s worktree, since this command runs in it: it goes at the next merge.` : ''}`;
    return {
      into,
      message: `Merged ${branch}${together} into ${into}: verify passed on ${changed.length} file(s)${lane ? `, held to ${heldTo(lane)}` : ''}, at ${tip.slice(0, 7)}${installs.command ? `, ${installedWith}` : ''}.${skipped.length ? ` ${notRun(skipped)}` : ''}${removed}${unreleased}`,
    };
  } finally {
    cleanup();
  }
}

/** A local branch's commit, or null when there's no such branch. */
function branchTip(branch) {
  try {
    return execFileSync('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

/** LOOP-15: the branches of the stories the lead holds now, Map(branch → hold), by the plan's branch names. */
function heldBranches(root, config) {
  const holds = activeDeferrals(root);
  if (!holds.length) return new Map();
  const byBranch = new Map();
  const branches = waiting(readQueue(root)).map((e) => e.branch);
  for (const b of branches) {
    const story = storyOfBranch(b);
    const hold = story && holds.find((h) => h.story === story.toUpperCase());
    if (hold) byBranch.set(b, hold);
  }
  return byBranch;
}

/**
 * The merge queue (spec 09): `queue` lists it; `queue add <branch>` puts a branch the lead's review
 * passed at the back; `queue drop <branch>` takes one out; `queue merge --delegated|--person` merges
 * the head, verified against the base as it is now. A head that conflicts or fails verify is sent
 * back to its lane (recorded as `sent-back` records it) and leaves the queue; the next one is then head.
 */
function queue() {
  const { config } = load();
  // The main checkout, where the queue is kept, found once: a merge run from inside a lane's worktree
  // must still reach the queue once that worktree is done with.
  const root = mainCheckout(resolve('.'));
  const into = intoName ?? config.branches.protected[0];
  const [sub, branch] = rest;
  const policy = configAt(into) ?? config;
  if (sub === 'accept') {
    if (!flag('--person') || !enforcing(policy) || rest.length !== 4)
      die(
        'Use queue accept <epic> <challenge> <signature> --person with the assigned reviewer’s signature.',
      );
    if (takeMergeLock(root)) die('Validation is running. Wait for its current result.');
    try {
      out('Recorded acceptance by ' + acceptProof(root, policy, branch, rest[2], rest[3]) + '.');
    } catch (e) {
      process.stderr.write(e.message + '\n');
      process.exitCode = 1;
    } finally {
      releaseMergeLock(root);
    }
    return;
  }
  // MQ-8: the lead pauses the whole queue on purpose, with why; branches are still queued meanwhile.
  if (sub === 'pause') {
    if (!reason?.trim())
      die(
        'code-kit queue pause --reason "…": say why the queue waits, so the person and the band can see it.',
      );
    const was = queuePause(root);
    pauseQueue(root, reason.trim(), callerSession);
    return out(
      `${was ? 'The merge queue stays paused, now' : 'Paused the merge queue'}: ${reason.trim()}. Nothing merges, and nothing offers a merge, until code-kit queue resume.`,
    );
  }
  if (sub === 'resume') {
    const was = resumeQueue(root);
    return out(
      was
        ? `The merge queue merges again (it was paused: ${was.reason}).`
        : "The merge queue wasn't paused.",
    );
  }
  if (sub === 'add' || sub === 'drop') {
    if (!branch) die(`code-kit queue ${sub} <branch>`);
    if (sub === 'drop')
      return out(
        dequeue(root, branch)
          ? `Took ${branch} out of the merge queue.`
          : `${branch} isn't waiting in the merge queue.`,
      );
    let commit;
    try {
      commit = execFileSync('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      die(`There is no branch ${branch}.`);
    }
    // Only verified providers may unblock dependent work. An ordinary queue entry
    // or a story status alone is insufficient for provisional use.
    let provisional = null;
    if (enforcing(policy)) {
      const pinned = branchTip(into);
      const { stories } = epicScope(root, policy, pinned, readQueue(root));
      const s = stories.find((s) => storyBranch(s) === branch);
      if (
        s?.epic &&
        stories.some((other) => other.epic === s.epic && other.dependsOn.includes(s.id))
      ) {
        const reviewed = freshCheckout(root, commit, { prefix: 'code-kit-handoff-' });
        let problem;
        try {
          const installs = matchInstalls(reviewed.dir, root, {
            prepare: policy.regression?.prepare,
          });
          if (installs.failed) throw Error('Prepare the reviewed checkout before handoff.');
          const held = verifyBranch({
            root: reviewed.dir,
            base: reviewBase(reviewed.dir, pinned, branch, policy),
            config: policy,
            lane: laneOfBranch(branch, policy),
            branch,
          });
          problem = Object.values(held.found).flat().join('\n');
          if (branchTip(into) !== pinned || branchTip(branch) !== commit)
            problem = 'The handoff changed during verification. Review again.';
        } catch (e) {
          problem = e.message;
        } finally {
          reviewed.remove();
        }
        if (problem) die('Provisional handoff failed. ' + problem);
        provisional = { base: pinned, epic: s.epic, story: s.id };
      }
    }
    // The commit the review passed: the queue merges exactly it, and a branch that moves is reviewed again.
    const added = enqueue(root, branch, commit, Date.now(), provisional);
    // MQ-7: branches that only land together.
    const partnersGiven = withsGiven
      .flatMap((w) => w.split(/[\s,]+/))
      .filter(Boolean)
      .filter((b) => b !== branch);
    if (partnersGiven.length) setPartners(root, branch, partnersGiven);
    const joined = partnersGiven.length
      ? ` It merges together with ${partnersGiven.join(', ')}, once ${partnersGiven.length === 1 ? "it's" : "they're"} queued too.`
      : '';
    if (!added)
      return out(`${branch} is already in the merge queue, at ${commit.slice(0, 7)}.${joined}`);
    if (added === 'updated')
      return out(
        `${branch} keeps its place in the merge queue, now at ${commit.slice(0, 7)}.${joined}`,
      );
    const place = waiting(readQueue(root)).length;
    return out(
      `Queued ${branch} at ${commit.slice(0, 7)} to merge${place > 1 ? `, ${place - 1} ahead of it` : ', next'}.${joined}`,
    );
  }
  if (sub === 'rules') return rulesOntoBase(root, config);
  if (sub === 'merge' || sub === 'validate') {
    const validateOnly = sub === 'validate';
    const byPerson = validateOnly ? false : mergeMode();
    const paused = queuePause(root);
    if (validateOnly && paused) die('Validation is paused with the queue. Resume it first.');
    if (paused)
      return out(
        `The merge queue is paused (${paused.reason}, since ${paused.at.slice(0, 16).replace('T', ' ')}): nothing was merged. code-kit queue resume lets it merge again.`,
      );
    // A queued branch whose commit the base already holds (merged outside the queue, or by a run that
    // couldn't record it) is settled as merged: never verified again, never sent back.
    const already = waiting(readQueue(root)).filter((e) => {
      const at = e.commit ?? branchTip(e.branch);
      return (
        at && spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', at, into]).status === 0
      );
    });
    for (const e of already) settle(root, e.branch, 'merged', `already in ${into}`);
    const settledWords = already.length
      ? `${already.map((e) => e.branch).join(', ')} ${already.length === 1 ? 'was' : 'were'} already merged into ${into}, so ${already.length === 1 ? 'it leaves' : 'they leave'} the queue as merged. `
      : '';
    const { entries } = epicScope(root, policy, into, readQueue(root));
    if (validateOnly && !waiting(entries).length)
      die('Queue the reviewed delivery before validation. The merge queue is empty.');
    if (!waiting(entries).length) return out(`${settledWords}The merge queue is empty.`);
    // MQ-7: the first branch that can merge: one queued with partners waits until they're queued too.
    // HUBR-9: and one the team provider's drift findings hold waits until they clear.
    const drift = driftNow(
      enforcing(policy) ? policy : config,
      waiting(entries).map((e) => e.branch),
      { fresh: true },
    );
    // LOOP-15: a branch whose story the lead holds waits, with its group, until the hold ends.
    const deferredBy = heldBranches(root, config);
    const { head, partners, held, drifting, deferred } = nextToMerge(
      entries,
      drift.holds,
      deferredBy,
    );
    const holding = [
      ...drifting.map((d) => drift.words(d.branch, d.findings)),
      ...deferred.map(
        (d) =>
          `${d.branch} waits: ${deferralWords(d.hold)} (code-kit defer release ${d.hold.story}).`,
      ),
    ];
    const unchecked = drift.note ? ` ${drift.note}` : '';
    if (!head) {
      const waits = held.map(
        (h) =>
          `${h.branch} merges together with ${h.missing.join(', ')}, which ${h.missing.length === 1 ? "isn't" : "aren't"} queued yet`,
      );
      if (validateOnly) die('The epic is incomplete. ' + [...waits, ...holding].join('. '));
      return out(
        `${settledWords}Nothing can merge yet${waits.length ? `: ${waits.join('; ')}.` : '.'}${holding.length ? ` ${holding.join(' ')}` : ''}`,
      );
    }
    const group = [head, ...partners];
    // One merge at a time, whichever lead runs it: a second run while the first verifies would merge
    // onto a base the first is about to change, or merge the same head twice.
    const merging = waiting(entries).find(mergingNow);
    if (merging)
      die(
        `${merging.branch} is being merged now (queue merge, process ${merging.pid}); nothing more was started. It says when it's done.`,
      );
    const holder = takeMergeLock(root);
    if (holder)
      die(
        `Another queue merge (process ${holder}) has just started; nothing more was started. It says when it's done.`,
      );
    markMerging(root, head.branch, process.pid);
    // However this run ends without settling the head, it goes back to waiting in its place.
    process.on('exit', () => {
      if (readQueue(root).some((e) => e.branch === head.branch && e.state === 'merging'))
        markMerging(root, head.branch, null);
      releaseMergeLock(root);
    });
    try {
      for (const p of partners) {
        const at = execFileSync('git', ['rev-parse', '--verify', `${p.branch}^{commit}`], {
          encoding: 'utf8',
        }).trim();
        if (p.commit && at !== p.commit) {
          settle(root, p.branch, 'moved', 'changed after its review');
          die(
            `Nothing was merged: ${p.branch}, which ${head.branch} merges together with, has moved on since its review passed (${p.commit.slice(0, 7)} → ${at.slice(0, 7)}). It leaves the queue until it's reviewed again; ${head.branch} waits for it.`,
          );
        }
      }
      const { message } = mergeOne(
        head.branch,
        config,
        byPerson,
        head.commit ?? null,
        partners.map((p) => ({ branch: p.branch, commit: p.commit ?? null })),
        validateOnly,
      );
      if (validateOnly) return out(message);
      for (const m of group) settle(root, m.branch, 'merged');
      const published = publishAfter(config, byPerson);
      const left = waiting(readQueue(root));
      return out(
        `${settledWords}${message}${published}${left.length ? ` Next in the queue: ${left[0].branch}.` : ' The queue is empty.'}${holding.length ? ` ${holding.join(' ')}` : ''}${unchecked}`,
      );
    } catch (e) {
      if (!(e instanceof MergeStop)) throw e;
      // MQ-3: a conflict or a failed verify goes back to the lane; a refusal leaves the queue as it is,
      // and so does an install or a check that couldn't run, which says nothing against the branch.
      if (['refused', 'unfinished', 'installs'].includes(e.kind)) die(e.message);
      if (e.kind === 'already') {
        for (const m of group) settle(root, m.branch, 'merged', `already in ${into}`);
        const left = waiting(readQueue(root));
        return out(
          `${e.message} It leaves the queue as merged.${left.length ? ` Next in the queue: ${left[0].branch}.` : ' The queue is empty.'}`,
        );
      }
      // A branch that moved after its review leaves the queue for the lead to review it again; it
      // isn't sent back, since nothing is wrong with it yet.
      if (e.kind === 'moved') {
        settle(root, head.branch, 'moved', 'changed after its review');
        die(`${e.message}\n${head.branch} leaves the queue until then.`);
      }
      const after = lastMerged(entries);
      const why =
        e.kind === 'conflict'
          ? `conflicts with ${into}${after ? ` after ${after}` : ''}`
          : `fails verify against ${into}${after ? ` after ${after}` : ''}${e.first ? `: ${e.first}` : ''}`;
      // MQ-7: what's down to one member goes back alone, and its partners keep their places and their
      // reviews, waiting for its fix; what's the merged tree's as a whole sends the group back together.
      const back = e.at?.length ? group.filter((m) => e.at.includes(m.branch)) : group;
      for (const m of back) {
        const sha = execFileSync('git', ['rev-parse', '--verify', `${m.branch}^{commit}`], {
          encoding: 'utf8',
        }).trim();
        recordSentBack(root, m.branch, sha, why);
        settle(root, m.branch, 'sent back', why);
      }
      const names = back.map((m) => m.branch).join(', ');
      const kept = group.filter((m) => !back.includes(m)).map((m) => m.branch);
      die(
        `${e.message}\n${names} ${back.length === 1 ? 'is sent back to its lane' : 'are sent back to their lanes'} (${why}) and ${back.length === 1 ? 'leaves' : 'leave'} the queue; ${back.length === 1 ? 'its fix rejoins' : 'their fixes rejoin'} after the next review.${kept.length ? ` ${kept.join(', ')} ${kept.length === 1 ? 'keeps its' : 'keep their'} place${kept.length === 1 ? '' : 's'} and wait${kept.length === 1 ? 's' : ''} for ${back.length === 1 ? 'it' : 'them'}.` : ''}`,
      );
    }
  }
  if (sub !== undefined)
    die(
      'code-kit queue [--json] | queue add <branch> [--with <branch>,…] | queue drop <branch> | queue rules | queue merge --delegated|--person | queue pause --reason "…" | queue resume',
    );
  const { entries } = epicScope(root, policy, into, readQueue(root));
  const left = waiting(entries);
  const paused = queuePause(root);
  const deferredBy = heldBranches(root, config);
  // HUBR-9: what the team provider's findings hold, as last read (a merge asks it again).
  const drift = driftNow(
    config,
    left.map((e) => e.branch),
  );
  if (flag('--json'))
    return out(
      JSON.stringify(
        entries.map((e) => ({
          ...e,
          ...(left.includes(e) && drift.holds.has(e.branch)
            ? { drift: drift.holds.get(e.branch) }
            : {}),
          ...(left.includes(e) && deferredBy.has(e.branch)
            ? { deferred: deferredBy.get(e.branch) }
            : {}),
          ...(left.includes(e) && paused ? { paused } : {}),
        })),
        null,
        2,
      ),
    );
  if (paused)
    out(
      `The merge queue is paused: ${paused.reason} (since ${paused.at.slice(0, 16).replace('T', ' ')}). code-kit queue resume lets it merge again.`,
    );
  if (!left.length) out('The merge queue is empty.');
  else out(`${left.length} waiting to merge, in order:`);
  left.forEach((e, i) =>
    out(
      `  ${i + 1}. ${e.branch} (passed review ${e.passed}${e.commit ? ` at ${e.commit.slice(0, 7)}` : ''})${drift.holds.has(e.branch) ? ' · held by the drift check' : ''}${deferredBy.has(e.branch) ? ` · ${deferralWords(deferredBy.get(e.branch))}` : ''}`,
    ),
  );
  for (const [branch, findings] of drift.holds) out(drift.words(branch, findings));
  if (left.length && drift.note) out(drift.note);
}

/**
 * MAP-1: a story's code: the files it changed by layer, with the imports between them, and what the
 * active adapters know of each (its card, its rules). `map <id> --json` is what the pane draws.
 */
function mapCommand(id) {
  const { config, raw } = load();
  // MAP-5: the whole project, by folder, for when no story is at work.
  if (id === PROJECT) {
    const map = projectMap(resolve('.'), config, tracked());
    if (flag('--json')) return out(JSON.stringify(map, null, 2));
    out(`The whole project (${map.files.length} folder(s)):`);
    for (const layer of map.layers) {
      out(`  ${layer}`);
      for (const f of map.files.filter((x) => x.layer === layer))
        out(`    ${f.path} (${f.files})${f.imports.length ? `  → ${f.imports.join(', ')}` : ''}`);
    }
    return;
  }
  const { specs, plan } = config.docs ?? {};
  if (!specs || !plan)
    die('map needs docs.specs and docs.plan in the config. The spec-design skill writes both.');
  const from = base(config, false);
  const { stories } = buildStatus('.', config, from, tracked());
  const s = stories.find((x) => x.id === id.toUpperCase());
  if (!s) die(`There is no story ${id} in ${plan}.`);
  const map = storyMap(resolve('.'), s, config, from);
  const facts = adapterFacts(raw, resolve('.'), { paths: map.files.map((f) => f.path) });
  for (const f of map.files)
    f.adapters = Object.fromEntries(
      facts.filter((a) => a.files?.[f.path]).map((a) => [a.name, a.files[f.path]]),
    );
  map.open = facts.find((a) => a.open)?.open ?? null;
  if (flag('--json')) return out(JSON.stringify(map, null, 2));
  out(`${s.id} ${s.title} (${map.files.length} file(s)):`);
  for (const layer of map.layers) {
    out(`  ${layer}`);
    for (const f of map.files.filter((x) => x.layer === layer))
      out(`    ${f.path}${f.imports.length ? `  → ${f.imports.join(', ')}` : ''}`);
  }
}

/** JOURNAL-1: the build's lineage, from the request to each merge, in plain sentences. */
function journalCommand() {
  const { config } = load();
  const { specs, plan } = config.docs ?? {};
  if (!specs || !plan)
    die('journal needs docs.specs and docs.plan in the config. The spec-design skill writes both.');
  const from = base(config, false);
  const events = journal(
    resolve('.'),
    buildStatus('.', config, from, tracked()),
    from,
    config.docs,
  );
  if (flag('--json')) return out(JSON.stringify({ base: from, events }, null, 2));
  for (const e of events)
    out(`${new Date(e.at).toISOString().slice(0, 16).replace('T', ' ')}  ${e.text}`);
}

/** TRAIL-1: each requirement to its stories, the code they changed and the tests that name it. */
function trailCommand() {
  const { config } = load();
  const { specs, plan } = config.docs ?? {};
  if (!specs || !plan)
    die('trail needs docs.specs and docs.plan in the config. The spec-design skill writes both.');
  const from = base(config, false);
  const status = buildStatus('.', config, from, tracked());
  const rows = trail(resolve('.'), status, from, config);
  if (flag('--json')) return out(JSON.stringify({ base: from, requirements: rows }, null, 2));
  for (const r of rows)
    out(
      `${pad(r.id, 10)} ${pad(r.stories.map((s) => s.id).join(', ') || '-', 14)} ${pad(`${r.files.length} file(s)`, 10)} ${r.tests.length ? r.tests.join(', ') : 'no test names it'}`,
    );
}

/** When each story's work happened, for the mod's timelines (VIEW-2). */
function timeline() {
  const { config } = load();
  const { specs, plan } = config.docs ?? {};
  if (!specs || !plan)
    die(
      'timeline needs docs.specs and docs.plan in the config. The spec-design skill writes both.',
    );
  const from = base(config, false);
  const { stories } = buildStatus('.', config, from, tracked());
  const times = storyTimes(resolve('.'), stories, from);
  if (flag('--json'))
    return out(JSON.stringify({ base: from, now: Date.now(), stories: times }, null, 2));
  const when = (ms) => (ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 16) : '-');
  for (const s of times)
    out(
      `${s.id} ${s.branch}: started ${when(s.started)}, last commit ${when(s.lastCommit)}, merged ${when(s.merged)}`,
    );
}

/** The most of a story's diff `story` prints; past it the text is cut and says so. */
const DIFF_KEPT = 256 * 1024;

/**
 * One story's facts, for the mod's drill-down (VIEW-7): its requirements with the spec-check report's
 * rows, its branch's diff against the base, and verify's problems on it (without the checks, which
 * merge runs), where it's checked out or in a temporary worktree.
 */
function story(id) {
  const { config } = load();
  const { specs, plan } = config.docs ?? {};
  if (!specs || !plan)
    die('story needs docs.specs and docs.plan in the config. The spec-design skill writes both.');
  const from = base(config, false);
  const { stories, requirements } = buildStatus('.', config, from, tracked());
  const s = stories.find((x) => x.id === id.toUpperCase());
  if (!s) die(`There is no story ${id} in ${plan}.`);
  const report = {
    id: s.id,
    title: s.title,
    lane: s.lane,
    state: s.state,
    base: from,
    branch: s.branchExists ? s.branch : null,
    worktree: s.worktree,
    requirements: s.requirements.map((rid) => {
      const q = requirements.find((x) => x.id === rid);
      return {
        id: rid,
        title: q?.title ?? '',
        spec: q?.file ?? null,
        state: q?.state ?? 'no spec',
        tests: q?.tests ?? [],
      };
    }),
    specCheck: null,
    diff: null,
    verify: null,
    adapters: [],
  };
  if (s.branchExists) {
    const g = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const name = specCheckFile(resolve('.'), s.branch);
    const found = [s.worktree, '.']
      .filter(Boolean)
      .map((d) => join(resolve(d), name))
      .find((f) => existsSync(f));
    if (found) report.specCheck = { file: found, rows: specCheckRows(readFileSync(found, 'utf8')) };
    const range = `${from}...${s.branch}`;
    const files = g('diff', '--numstat', range)
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [added, removed, path] = line.split('\t');
        return { path, added: Number(added) || 0, removed: Number(removed) || 0 };
      });
    const text = g('diff', range);
    // JOIN-3: what the active adapters know of the story's files (rules on them, agreed and proposed).
    report.adapters = adapterFacts(load().raw, resolve('.'), {
      paths: files.map((f) => f.path),
    }).map(({ name, files: facts, open }) => ({ name, files: facts ?? {}, open }));
    report.diff = {
      files,
      text:
        text.length > DIFF_KEPT
          ? text.slice(0, text.lastIndexOf('\ndiff --git', DIFF_KEPT) + 1 || DIFF_KEPT)
          : text,
      truncated: text.length > DIFF_KEPT,
    };
    // verify, without checks, where the branch is checked out; a temporary worktree otherwise.
    let dir = s.worktree;
    let temporary = null;
    if (!dir) {
      temporary = mkdtempSync(join(tmpdir(), 'code-kit-story-'));
      rmSync(temporary, { recursive: true });
      g('worktree', 'add', '--quiet', '--detach', temporary, s.branch);
      dir = temporary;
    }
    try {
      const lane = laneOfBranch(s.branch, config);
      const { found: problems } = verifyBranch({
        root: dir,
        base: from,
        config,
        lane,
        checks: false,
        branch: s.branch,
      });
      report.verify = {
        checks: false,
        where: temporary ? 'a temporary worktree' : dir,
        problems: Object.fromEntries(
          Object.entries(VERIFY_GROUPS).map(([key, title]) => [title, problems[key] ?? []]),
        ),
      };
    } finally {
      if (temporary) g('worktree', 'remove', '--force', temporary);
    }
  }
  if (flag('--json')) return out(JSON.stringify(report, null, 2));
  out(
    `${report.id} ${report.title} (${report.lane}, ${report.state})${report.branch ? ` on ${report.branch}` : ''}`,
  );
  for (const r of report.requirements) out(`  ${r.id} ${r.title}: ${r.state}`);
  if (report.diff) out(`${report.diff.files.length} file(s) changed against ${from}.`);
  const count = report.verify ? Object.values(report.verify.problems).flat().length : 0;
  if (report.verify)
    out(
      count
        ? `verify (without checks): ${count} problem(s).`
        : 'verify (without checks): no problems.',
    );
}

// Open approval requests and the approvals in force, for the person and the mod's band.
function requests() {
  const { config } = load();
  // CARD-7: a request nobody needs answered any more is dropped: the person's Dismiss, or the lead.
  if (rest[0] === 'drop') {
    const json = flag('--json');
    const fail = (why) =>
      json ? (out(JSON.stringify({ ok: false, error: why })), process.exit(1)) : die(why);
    if (!rest[1])
      fail(
        'code-kit requests drop <id>|<n>|all [--reason "…"]: id as `code-kit requests --json` shows it (R:<time>), or n as `code-kit requests` numbers them.',
      );
    const press = viaPress();
    const r = dropRequests(resolve('.'), rest[1], {
      by: press ? 'person' : 'lead',
      via: press,
      reason: reason ?? null,
    });
    if (!r.ok) fail(r.why);
    if (json)
      return out(
        JSON.stringify({
          ok: true,
          dropped: r.dropped.map((d) => ({
            id: requestId(d),
            names: d.names,
            lane: d.lane ?? null,
            actor: d.actor,
          })),
        }),
      );
    return out(
      `Dropped ${r.dropped.length} request${r.dropped.length === 1 ? '' : 's'}: ${r.dropped.map((d) => `${d.names.join(', ')} for ${d.lane ? `the ${d.lane} lane` : d.actor}`).join('; ')}.`,
    );
  }
  // HELM-2: each request's number for `requests drop`, and whose decision it is.
  const open = openRequests(resolve('.')).map((r, i) => ({
    ...r,
    id: requestId(r),
    n: i + 1,
    by: decidedBy(r.names, config, r.lane ? { kind: 'lane', lane: r.lane } : { kind: 'lead' }),
  }));
  const granted = approvalsInForce(resolve('.'));
  // CARD-6: every approval given, newest first.
  const history = approvalHistory(resolve('.')).slice(0, 100);
  if (flag('--json')) return out(JSON.stringify({ open, inForce: granted, history }, null, 2));
  out(open.length ? `${open.length} approval request(s) open:` : 'No approval requests open.');
  open.forEach((r) =>
    out(
      `  ${r.n}. ${r.names.join(', ')} for ${r.lane ? `the ${r.lane} lane` : r.actor}, ${r.by === 'lead' ? "the lead's to decide" : "the person's to decide"}: ${r.what}  (${r.why}; ${r.tool}, asked ${r.at.slice(0, 16).replace('T', ' ')})`,
    ),
  );
  out(granted.length ? `\n${granted.length} approval(s) in force:` : '\nNo approvals in force.');
  for (const a of granted)
    out(
      `  ${a.name} for ${a.lane ? `the ${a.lane} lane` : 'any agent'}, ${a.minutesLeft} min left: ${a.reason}`,
    );
  out(history.length ? `\nApprovals given (newest first):` : '\nNo approvals given yet.');
  for (const h of history.slice(0, 30))
    out(
      `  ${h.at.slice(0, 16).replace('T', ' ')}  ${h.name} for ${h.lane ? `the ${h.lane} lane` : 'any agent'}, by ${h.by}${h.files.length ? ` · ${h.files.length} file${h.files.length === 1 ? '' : 's'}${h.branches.length ? ` on ${h.branches.join(', ')}` : ''}` : ''}: ${h.reason}`,
    );
}

/**
 * OWN-1: the decisions waiting on the person in this session (the lead's questions, the approvals its
 * refusals asked for), and a count of those in each other session; `--all` lists every session's.
 */
function decisionsCommand() {
  const { config } = load();
  const root = resolve('.');
  if (rest.length) die('code-kit decisions [--json] [--all]');
  const stories =
    config.docs?.specs && config.docs?.plan
      ? buildStatus('.', config, base(config, false), tracked()).stories
      : [];
  if (flag('--all')) {
    const all = openDecisions(root, { stories });
    if (flag('--json')) return out(JSON.stringify(all, null, 2));
    if (!all.length) return out('Nothing waits on the person.');
    for (const d of all)
      out(
        `${pad(d.member ?? 'any session', 30)} ${pad(d.kind, 8)} ${d.what}${d.count > 1 ? ` (asked ${d.count} times)` : ''}`,
      );
    return;
  }
  const r = decisionsFor(root, callerSession, { stories });
  if (flag('--json')) return out(JSON.stringify(r, null, 2));
  if (!r.mine.length) out('Nothing waits on the person in this session.');
  for (const d of r.mine)
    out(`${pad(d.kind, 8)} ${d.what}${d.count > 1 ? ` (asked ${d.count} times)` : ''}`);
  for (const e of r.elsewhere)
    out(`${e.count} decision${e.count === 1 ? '' : 's'} in session ${e.member}, answered there.`);
}

/** READ-1: the read's shape. A tool checks it, and takes only a read whose schema it knows. */
const READ_SCHEMA = 1;
const codekitVersion = () =>
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

/**
 * READ-1 to READ-4 (docs/specs/34-a-read-for-another-tool.md): in one call, what a tool the person keeps
 * beside their sessions shows of the project: the step each stream's lead is on, every decision waiting
 * on the person from every session, the sessions at work, and the specs, lanes, stories, designs and
 * reviews. Git is asked each thing once (READ-3). A config code-kit can't read is said, not guessed (READ-4).
 */
function boardCommand() {
  if (rest.length) die('Usage: code-kit board [--stream <name>] [--json] [--watch]');
  const watching = flag('--watch');
  const json = flag('--json');
  const paint = () => {
    const view = readCommand(true);
    const screen = json ? JSON.stringify(view) : boardText(view, process.stdout.columns);
    if (watching && !json && process.stdout.isTTY) process.stdout.write('\x1b[2J\x1b[H');
    out(screen);
  };
  paint();
  if (watching) setInterval(paint, 2000);
}
function readCommand(forBoard = false) {
  if (!forBoard && !flag('--json'))
    die('code-kit read --json [--stream <name>]: one read of the project, as JSON.');
  if (rest.length) die('code-kit read --json [--stream <name>]');
  const root = resolve('.');
  const head = {
    schema: READ_SCHEMA,
    ...(location.blocked ? { migration: location.message } : {}),
    codekit: codekitVersion(),
    root,
    at: new Date().toISOString(),
  };
  // READ-4: what's wrong with the config, in code-kit's words, for the tool to show; never a half read.
  const fail = (error) => (out(JSON.stringify({ ...head, error }, null, 2)), process.exit(1));
  if (!existsSync(sourcePath(file)))
    return fail(`${file} is missing: this project doesn't run code-kit.`);
  let raw;
  try {
    raw = JSON.parse(read(file));
  } catch (e) {
    return fail(`${file}: ${e.message}`);
  }
  const problems = validate(raw);
  if (problems.length) return fail(`${file} is invalid:\n  ${problems.join('\n  ')}`);
  const config = effectiveConfig(raw, '.');
  const streams = streamsOf(config);
  if (streamGiven !== undefined && !streams.some((st) => st.name === streamGiven))
    return fail(
      `There is no stream "${streamGiven}"${streams.length ? `. Streams: ${streams.map((st) => st.name).join(', ')}` : ': this project has no streams'}.`,
    );
  const result = withReadMemory(() => {
    const now = Date.now();
    const { specs, plan } = config.docs ?? {};
    const from = findBase(config, false);
    const status =
      specs && plan && from
        ? buildStatus('.', config, from, tracked())
        : { stories: [], requirements: [], problems: [], drift: [] };
    const all = sessions(root, now);
    const byId = new Map(all.map((x) => [x.id, x]));
    // READ-2: keep the personal list and its count safe for older readers.
    const decisions = [];
    const leadRequests = [];
    for (const { source, ...d } of openDecisions(
      root,
      { stories: status.stories },
      now,
    ).reverse()) {
      const by =
        d.kind === 'answer'
          ? 'person'
          : decidedBy(
              source.names,
              config,
              source.lane ? { kind: 'lane', lane: source.lane } : { kind: 'lead' },
            );
      const target = by === 'lead' ? leadRequests : decisions;
      target.push({
        ...d,
        by,
        stream: (d.session && byId.get(d.session)?.stream) ?? null,
        names: source.names ?? null,
      });
    }
    const stepOf = (stream, projectWide = stream === null) => {
      if (location.blocked)
        return { step: 'wait', why: location.message, args: null, attention: [location.message] };
      const st = nextStep(root, (c) => findBase(c, false), {
        stream,
        projectWide,
      });
      return {
        step: st.step,
        why: st.why,
        args: st.args ?? null,
        attention: st.attention ?? [],
        ...(st.epics ? { epics: st.epics } : {}),
      };
    };
    const lead = (stream) => {
      const l = leadSession(root, now, stream);
      return l ? { session: l.id, member: memberOf(l) } : null;
    };
    if (forBoard) {
      const stream = streamGiven ?? byId.get(callerSession)?.stream ?? null;
      const selected = leadSession(root, now, stream);
      const next = stepOf(
        stream,
        !stream || (!!selected && selected.id === mainCheckoutLead(root, now)?.id),
      );
      return boardState({ root, config, status, base: from, decisions, stream, next, now });
    }
    const since = from ? storySince(root, status.stories, from) : new Map();
    const { entries, error: registerError } = readRegister(root, config);
    const log = approvalLog(root);
    return {
      stream: streamGiven ?? null,
      base: from,
      next: stepOf(streamGiven ?? null),
      lead: lead(streamGiven ?? null),
      streams: streams.map((st) => ({
        name: st.name,
        label: st.label,
        lanes: st.lanes,
        platform: st.platform,
        lead: lead(st.name),
        next: streamGiven === undefined || streamGiven === st.name ? stepOf(st.name) : null,
      })),
      waiting: decisions.length,
      decisions,
      leadRequests,
      sessions: all.map((x) => ({
        id: x.id,
        member: memberOf(x),
        role: x.role ?? null,
        stream: x.stream ?? null,
        live: x.live,
        task: x.task ?? null,
        started: x.started ?? null,
        // READ-5: `{ state: working | idle | ended, since }` from the session's own hooks, or null before they've noted it.
        turn: turnOf(root, x.id),
        // CONT-6: the tool it runs in, and the app terminal it was launched in, so an app resumes it in that tool.
        tool: x.tool ?? 'claude',
        terminal: x.terminal ?? null,
      })),
      specs: specs ? readSpecs(root, specs, plan) : [],
      requirements: status.requirements,
      // READ-10: each story's spec-check report as { path, rows }, or null without one.
      stories: status.stories.map((s) => ({
        ...s,
        since: since.get(s.id) ?? null,
        specCheck: specCheckFact(root, s),
      })),
      slices: slicesOf(status.stories),
      planProblems: status.problems,
      drift: status.drift,
      // READ-7: each lane with its line, layers, skills, proving command, rules and approval.
      lanes: laneFacts(root, config, log),
      // READ-8: the security reviewer's agent, or null.
      reviewer: reviewerFact(root),
      designs: {
        register: config.designGate?.register ?? null,
        error: registerError ?? null,
        // READ-11: each entry's approval and the feedback code-kit records (none).
        entries: entries.map((e) => ({
          ...e,
          problems: entryProblems(root, e, specs),
          ...designFacts(log, e),
        })),
      },
      reviews: {
        queue: readQueue(root),
        paused: queuePause(root),
        sentBack: sendBacks(root),
        // READ-9: the screenshots the reviews recorded.
        evidence: evidenceFacts(root),
      },
      // PREV-7: the preview config, each register screen's entries, and each lane building screens in its
      // worktree; null without a `preview`. Only added: what the read gave before keeps its shape.
      preview: previewRead(root, config, entries, status.stories, specs),
    };
  });
  if (forBoard) return result;
  // One line: the read is for a tool to parse, and on a large project runs to megabytes.
  out(JSON.stringify({ ...head, ...result }));
}

/**
 * SESS-1, SESS-2: the sessions working the project, which one leads, and each one's task; `beat` (the mod,
 * while a session is open) says the session is still there; `lead` makes the caller's session the lead.
 */
function sessionsCommand() {
  load();
  const root = resolve('.');
  const [sub] = rest;
  if (sub === 'beat' || sub === 'lead' || sub === 'stream') {
    if (!callerSession) die(`code-kit sessions ${sub} needs the session: --session <id>.`);
    if (sub === 'beat') return seeSession(root, callerSession) && out('Seen.');
    // STRM-2: the stream it leads, or works in, by name.
    const { config } = load();
    const named = rest[1] ?? null;
    const names = streamsOf(config).map((x) => x.name);
    if (named && !names.includes(named))
      die(
        names.length
          ? `There's no stream "${named}": the streams are ${names.join(', ')}.`
          : `This project isn't built as streams, so there's no "${named}": lead it with \`code-kit sessions lead\`.`,
      );
    if (sub === 'stream') {
      if (!named)
        die(`code-kit sessions stream <name>: one of ${names.join(', ') || 'no streams'}.`);
      const me = joinStream(root, callerSession, named);
      return out(
        `This session (${shortSession(callerSession)}) ${me.role === 'lead' ? 'leads' : 'works in'} the ${named} stream now.`,
      );
    }
    const stream = named ?? readSession(root, callerSession)?.stream ?? null;
    const was = leadSession(root, Date.now(), stream);
    makeLead(root, callerSession, Date.now(), stream);
    return out(
      `This session (${shortSession(callerSession)}) leads ${stream ? `the ${stream} stream` : 'the project'} now${was && was.id !== callerSession && (was.stream ?? null) === stream ? `; ${shortSession(was.id)} is a working session` : ''}.`,
    );
  }
  if (sub !== undefined)
    die(
      'code-kit sessions [--json] | sessions lead [stream] | sessions stream <name> | sessions beat',
    );
  const all = sessions(root).filter((s) => s.live || s.task);
  if (flag('--json'))
    return out(
      JSON.stringify(
        all.map((s) => ({ ...s, member: memberOf(s) })),
        null,
        2,
      ),
    );
  if (!all.length) return out('No session is working this project.');
  for (const s of all)
    out(
      `${pad(memberOf(s), 30)} ${s.tool} ${pad(s.live ? s.role : 'ended', 8)} ${s.stream ? `${pad(s.stream, 10)} ` : ''}${s.task ? `${s.task.title}${s.task.paths?.length ? ` (${s.task.paths.join(', ')})` : ''}${s.live ? '' : ', stale'}` : '-'}${s.id === callerSession ? '  ← this session' : ''}`,
    );
}

/**
 * SESS-4: an ad hoc task, for a session working without a story: recorded with the paths it leases, so
 * the other sessions' agents leave them alone; `done` ends it; `take <session>` moves a stale one here.
 */
function taskCommand() {
  load();
  const root = resolve('.');
  const [sub] = rest;
  if (!callerSession)
    die(
      'code-kit task needs the session: run it from Claude Code (CLAUDE_CODE_SESSION_ID), or pass --session <id>.',
    );
  if (sub === 'done') {
    const had = readSession(root, callerSession)?.task;
    if (!had) return out('This session has no task.');
    setTask(root, callerSession, null);
    return out(`Done: "${had.title}". Its paths are free for other sessions.`);
  }
  if (sub === 'take') {
    if (rest.length !== 2) die('code-kit task take <session>');
    const r = takeTask(root, rest[1], callerSession);
    if (!r.ok) die(r.why);
    return out(
      `This session took over "${r.task.title}" from ${memberOf(r.from)}${r.task.paths?.length ? `, leasing ${r.task.paths.join(', ')}` : ''}.`,
    );
  }
  if (sub === undefined) {
    const s = readSession(root, callerSession);
    if (flag('--json')) return out(JSON.stringify(s?.task ?? null));
    return out(
      s?.task
        ? `"${s.task.title}"${s.task.paths?.length ? `, leasing ${s.task.paths.join(', ')}` : ''}.`
        : 'This session has no task.',
    );
  }
  if (rest.length !== 1)
    die(
      'code-kit task "<what you\'re doing>" --touches "<globs>" | task done | task take <session>',
    );
  const paths = (touchesGiven ?? '')
    .split(',')
    .map((g) => g.trim())
    .filter(Boolean);
  const clash = sessions(root).find(
    (s) =>
      s.live &&
      s.id !== callerSession &&
      s.task?.paths?.some((p) => paths.some((q) => globsOverlap(p, q))),
  );
  if (clash)
    die(
      `Another session (${memberOf(clash)}) is working on "${clash.task.title}", leasing ${clash.task.paths.join(', ')}. Pick paths it doesn't lease, or wait until it's done.`,
    );
  const branch = currentBranch(root) ?? null;
  setTask(root, callerSession, { title: sub.trim(), paths, branch });
  out(
    `This session is working on "${sub.trim()}"${paths.length ? `, leasing ${paths.join(', ')}` : ''}. \`code-kit task done\` when it's finished.`,
  );
}

/**
 * SCHED-1: the lanes claimed now, one story each across every session, or one lane released: for an
 * agent the lead saw stop without finishing, so its lane can take the next story.
 */
function lanesCommand() {
  const { config } = load();
  const root = resolve('.');
  if (rest[0] === 'release') {
    const lane = rest[1];
    if (!lane || rest.length !== 2) die('code-kit lanes release <lane>');
    if (!config.lanes[lane])
      die(`There is no lane "${lane}". Lanes: ${Object.keys(config.lanes).join(', ')}.`);
    const held = laneClaim(root, lane);
    if (!releaseLane(root, lane)) return out(`The ${lane} lane isn't claimed.`);
    return out(
      `Released the ${lane} lane${held.story ? ` (it was running ${held.story})` : ''}. Its next story can start.`,
    );
  }
  if (rest.length) die('code-kit lanes [--json] | lanes release <lane>');
  const claims = laneClaims(root);
  if (flag('--json')) return out(JSON.stringify(claims, null, 2));
  if (!claims.length) return out('No lane is running a story.');
  for (const c of claims)
    out(
      `${c.lane.padEnd(12)} ${(c.story ?? 'a story').padEnd(8)} session ${shortSession(c.session) ?? '?'}, since ${c.since.slice(0, 16).replace('T', ' ')} UTC${c.stale ? ' (stale: no agent seen to finish in 12 hours)' : ''}`,
    );
}

/**
 * The harness settings (`harness` in the config): listed, or one changed as the person's own act. The
 * change is written to the config and given a kit approval with the person's reason, so the commit that
 * keeps it logs their reason. The hooks refuse `settings set` from every agent.
 */
function settings() {
  const { raw, config } = load();
  if (rest[0] === 'set') {
    const [, key, value] = rest;
    if (!key || value === undefined)
      die('code-kit settings set <key> <value> --reason "<why>" [--via pane]');
    const approvalKey = key.startsWith('approvals.');
    if (!(key in SETTINGS) && !approvalKey)
      die(
        `${key} isn't a setting. They are: ${Object.keys(SETTINGS).join(', ')}, and approvals.<name> (see code-kit settings).`,
      );
    if (!reason?.trim()) die('Give a reason with --reason "…": the approval log keeps it.');
    // WHO-3: who decides an approval is the person's setting too, written out in full.
    const changed = approvalKey
      ? withApprovalSetting(raw, config, key, value)
      : withSetting(raw, key, parseSetting(key, value));
    if (!changed)
      die(
        `${key} isn't an approval setting, or ${JSON.stringify(value)} isn't one of its values. See code-kit settings.`,
      );
    const problems = validate(changed);
    if (problems.length) die(`Nothing changed: ${problems.join('; ')}`);
    writeFileSync(sourcePath(file), `${JSON.stringify(changed, null, 2)}\n`);
    const mark =
      via === 'pane' ? '(changed in the code-kit pane)' : '(changed with code-kit settings)';
    grantApprovals(
      resolve('.'),
      ['kit'],
      null,
      reason,
      { kit: mark },
      readSession(location.root, callerSession)?.tool,
    );
    const now = approvalKey
      ? approvalSettings(effectiveConfig(changed, resolve('.'))).find((r) => r.key === key)?.value
      : settingOf(changed.harness, key);
    return out(
      `Set ${approvalKey ? key : `harness.${key}`} to ${JSON.stringify(now)}. Commit ${file} to keep it; the approval log will carry your reason.`,
    );
  }
  if (rest.length) die('code-kit settings [--json] | settings set <key> <value> --reason "<why>"');
  const rows = [
    ...Object.entries(SETTINGS).map(([key, s]) => ({
      key,
      value: settingOf(config.harness, key),
      default: s.default,
      about: s.about,
      section: 'Harness',
      // Chosen in the config, or the default standing in.
      set: settingOf(raw.harness, key) !== undefined,
    })),
    ...approvalSettings(config),
  ];
  if (flag('--json')) return out(JSON.stringify(rows, null, 2));
  for (const r of rows)
    out(
      `${r.key.padEnd(44)} ${JSON.stringify(r.value).padEnd(14)} ${r.value === r.default ? '' : `(default ${JSON.stringify(r.default)}) `}${r.about}`,
    );
}

/**
 * HLTH-1 to HLTH-5: this computer's load, memory pressure and swap, whether it's under strain, where the
 * load comes from, and what's left running. --clean ends code-kit's own leftovers and removes its old
 * temporary folders; what something else left is only named, for the person. Needs no config: it's the
 * computer's, not the project's.
 */
function healthCommand() {
  const health = readHealth();
  const processes = listProcesses();
  const groups = groupProcesses(processes);
  const left = leftovers(processes);
  const temp = oldTempFolders();
  const done = flag('--clean') ? cleanLeftovers({ processes }) : null;
  if (flag('--json'))
    return out(
      JSON.stringify(
        {
          ...health,
          groups,
          busiest: [...processes]
            .filter((p) => p.pid !== process.pid)
            .sort((a, b) => b.cpu - a.cpu)
            .slice(0, 5),
          leftovers: { ours: left.ours, theirs: left.theirs, tempFolders: temp.length },
          cleaned: done && {
            ended: done.ended.map((p) => p.pid),
            removed: done.removed.length,
          },
        },
        null,
        2,
      ),
    );
  const { cores, load, memory, swap, pressure, compressor, top } = health;
  out(
    `This computer: load ${load[0].toFixed(1)} on ${cores} cores (${(load[0] / cores).toFixed(1)} a core); memory ${gb(memory.total - memory.free)} of ${gb(memory.total)} in use${pressure ? `, pressure ${pressure}` : ''}${compressor != null ? `, compressor ${Math.round(compressor * 100)}% full` : ''}${swap ? `; swap ${gb(swap.used)} of ${gb(swap.total)}${health.swapGrowth > 0 ? `, up ${gb(health.swapGrowth)} in the last 10 minutes` : ''}` : ''}.`,
  );
  if (top)
    out(
      `Holding the most memory: ${top.name}, ${gb(top.memory)} in ${top.count} process${top.count === 1 ? '' : 'es'}.`,
    );
  out(
    health.strained
      ? `Under strain: ${strainWords(health)}. code-kit starts no new lane until it eases.`
      : 'Not under strain: lanes start as usual.',
  );
  const NAMES = {
    sessions: 'Claude and Codex sessions',
    helpers: 'their helpers (MCP servers, tools)',
    browsers: 'browsers',
    'code-kit': 'code-kit',
    other: 'everything else',
  };
  const rows = Object.entries(NAMES).filter(([k]) => groups[k]);
  if (rows.length) {
    out('Where it goes:');
    for (const [k, name] of rows)
      out(
        `  ${name.padEnd(36)} ${String(groups[k].count).padStart(4)}  cpu ${`${Math.round(groups[k].cpu)}%`.padStart(5)}  memory ${gb(groups[k].memory)}`,
      );
  }
  const age = (s) => (s >= 86400 ? `${Math.floor(s / 86400)}d` : `${Math.floor(s / 3600)}h`);
  const short = (c) => (c.length > 100 ? `${c.slice(0, 97)}…` : c);
  if (done) {
    out(
      `Cleaned: ended ${done.ended.length} of code-kit's leftover process${done.ended.length === 1 ? '' : 'es'}, removed ${done.removed.length} old temporary folder${done.removed.length === 1 ? '' : 's'}.`,
    );
  } else if (left.ours.length || temp.length) {
    out("code-kit's own leftovers (code-kit health --clean ends them):");
    for (const p of left.ours) out(`  ${p.pid}  ${p.kind}, ${p.why}, running ${age(p.age)}`);
    if (temp.length)
      out(`  ${temp.length} temporary folder${temp.length === 1 ? '' : 's'} a day old or more`);
  } else out('code-kit has left nothing running.');
  if (left.theirs.length) {
    out("Left running by something that has ended (not code-kit's: stop them yourself if unused):");
    for (const p of left.theirs) out(`  ${p.pid}  ${age(p.age).padStart(4)}  ${short(p.command)}`);
  }
}

/**
 * COST-3: each environment's estimated running cost from the register, against the budget the person
 * set, with what's wrong with the register and the prices to recheck. Exits 1 when anything's wrong.
 */
function costCommand() {
  const { config } = load();
  const root = resolve('.');
  const cost = config.cost;
  const some = (files) => `${files.slice(0, 3).join(', ')}${files.length > 3 ? ', …' : ''}`;
  if (!cost) {
    const infra = infraFiles(root);
    if (flag('--json'))
      return (out(JSON.stringify({ budget: null, infra }, null, 2)), process.exit(1));
    out(
      `No running budget is set${infra.length ? `, and the project has infrastructure (${some(infra)})` : ''}. The person sets how much a month each environment may cost; /code-kit:init asks for it and writes it to "cost" in ${file}.`,
    );
    process.exit(1);
  }
  const report = costReport(root, config);
  const infra = cost.paths.length ? infraFiles(root, cost.paths) : [];
  if (!report.exists && infra.length)
    report.problems.unshift(
      `There is no cost register (${report.file}), but the project has infrastructure (${some(infra)}). The lead costs it there: a row per paid thing, with its monthly estimate and where the price came from.`,
    );
  if (flag('--json')) {
    out(JSON.stringify({ budget: cost, ...report, infra }, null, 2));
    process.exit(report.problems.length ? 1 : 0);
  }
  out(
    `Running cost against the budget, ${cost.currency} a month${cost.load ? `, for ${cost.load}` : ''}${report.exists ? `, from ${report.file}` : `; no register yet (${report.file})`}:`,
  );
  for (const e of report.environments)
    out(
      `  ${e.name.padEnd(10)} ${money(e.total).padStart(9)} of ${money(e.budget)}${e.over > 0 ? `, ${money(e.over)} over` : ''}`,
    );
  for (const r of report.rows)
    out(
      `    ${r.environment.padEnd(8)} ${String(r.monthly).padStart(9)}  ${r.item}${r.provider ? ` (${[r.provider, r.size].filter(Boolean).join(', ')})` : ''}`,
    );
  if (report.problems.length)
    out(`\nProblems:\n${report.problems.map((p) => `  ${p}`).join('\n')}`);
  if (report.stale.length)
    out(`\nPrices to recheck:\n${report.stale.map((p) => `  ${p}`).join('\n')}`);
  if (report.environments.some((e) => e.over > 0))
    out(
      "\nOver the budget, the lead brings the person options that fit (smaller sizes, cheaper tiers or providers, fewer environments, less at launch), each with what it gives up. A commit that raises a total past its budget needs the person's cost approval.",
    );
  if (report.problems.length) process.exit(1);
}

/**
 * CIC-2, CIC-4: `ci check` lists what in the project's workflows multiplies their cost with a story per
 * branch; `ci usage` sums the Actions runs of the last days, by workflow and trigger.
 */
function ciCommand() {
  const { config } = load();
  const root = resolve('.');
  const [sub] = rest;
  if (sub === 'check') {
    const found = ciFindings(root, config.branches.protected[0]);
    if (flag('--json')) return out(JSON.stringify(found, null, 2));
    if (!found.length)
      return out(
        existsSync(join(root, WORKFLOWS_DIR))
          ? "Nothing in the project's workflows multiplies their cost: no full run per merge or pull request, every job has a time limit."
          : `No workflows in ${WORKFLOWS_DIR}.`,
      );
    if (found.some((f) => f.kind === 'injection'))
      out(
        'A security fix first: a workflow runs text a contributor controls as shell code (injection, below). Fix it before anything about cost.\n',
      );
    let last = null;
    for (const f of found) {
      if (f.file !== last) out(`${last ? '\n' : ''}${f.file}`);
      last = f.file;
      out(`  ${f.kind}: ${f.what}.\n    Fix: ${f.fix}.`);
    }
    out(
      `\nChanging CI is ${config.approvals.delegate?.protected?.includes('ci') ? "the lead's" : "the person's"} to approve (approval ci). A release then runs the full suite once: code-kit release <version>.`,
    );
    return;
  }
  if (sub === 'usage') {
    const days = Number(daysGiven ?? 7);
    if (!Number.isFinite(days) || days <= 0) die('--days takes a number of days, such as 7.');
    const u = ciUsage(root, { days });
    if (u.error) die(u.error);
    if (flag('--json')) return out(JSON.stringify(u, null, 2));
    out(
      `${u.repo}, the last ${days} day${days === 1 ? '' : 's'}: ${u.runs} run${u.runs === 1 ? '' : 's'}, about ${u.minutes} minutes of wall-clock time (GitHub bills each job, rounded up to the minute, so the bill is at least this).`,
    );
    for (const r of u.rows)
      out(
        `  ${String(r.minutes).padStart(6)} min  ${String(r.runs).padStart(4)} runs  ${r.workflow} (${r.event})${r.cancelled ? `, ${r.cancelled} cancelled` : ''}${r.failed ? `, ${r.failed} failed` : ''}`,
      );
    if (u.refused)
      out(
        `\nGitHub isn't starting this project's jobs: ${u.refused} The project's CI isn't running at all until that's resolved in the account's Billing settings.`,
      );
    return;
  }
  usage();
}

/** CIC-3: the release branch, cut from the base as committed and pushed, where the full CI runs once. */
function releaseCommand(version) {
  const { config } = load();
  const from = base(config, false);
  const r = releaseBranch(resolve('.'), version, { base: from });
  if (!r.ok) die(`Not released: ${r.why}`);
  if (flag('--json')) return out(JSON.stringify(r, null, 2));
  out(
    `Cut ${r.branch} from ${from} at ${r.commit.slice(0, 7)} and pushed it: the project's full CI runs on it now.`,
  );
  out(
    r.stories.length
      ? `Stories in it since ${r.since ?? 'the start'}: ${r.stories.join(', ')}.`
      : `No story ids in its commits since ${r.since ?? 'the start'}.`,
  );
}

/**
 * LOOP-15: stories the lead holds on purpose. `defer <story>… --reason "…" [--until <date|ISO time>]`
 * holds them: `next`, the loop and the merge queue don't dispatch, review or merge them until the time
 * comes or `defer release <story>…`. `defer [--json]` lists the holds in force.
 */
function deferCommand() {
  const { config } = load();
  const root = mainCheckout(resolve('.'));
  const [sub, ...ids] = rest;
  const usageLine =
    'code-kit defer <story>… --reason "…" [--until <date|ISO time>] | defer release <story>… | defer [--json]';
  if (sub === undefined) {
    const holds = activeDeferrals(root);
    if (flag('--json')) return out(JSON.stringify(holds, null, 2));
    if (!holds.length) return out('No story is held.');
    out(`${holds.length} ${holds.length === 1 ? 'story is' : 'stories are'} held:`);
    for (const h of holds) out(`  ${deferralWords(h)}`);
    return;
  }
  const isStory = (id) => /^[a-z][a-z0-9]*-\d+$/i.test(id);
  if (sub === 'release') {
    if (!ids.length || !ids.every(isStory)) die(usageLine);
    const ended = releaseStories(root, ids);
    const was = new Set(ended.map((h) => h.story));
    const notHeld = ids.map((id) => id.toUpperCase()).filter((id) => !was.has(id));
    return out(
      [
        ended.length
          ? `Released ${ended.map((h) => h.story).join(', ')}: ${ended.length === 1 ? 'it goes' : 'they go'} on as the plan has ${ended.length === 1 ? 'it' : 'them'}.`
          : null,
        notHeld.length
          ? `${notHeld.join(', ')} ${notHeld.length === 1 ? "wasn't" : "weren't"} held.`
          : null,
      ]
        .filter(Boolean)
        .join(' '),
    );
  }
  const stories = [sub, ...ids];
  if (!stories.every(isStory)) die(usageLine);
  if (!reason?.trim())
    die(
      'code-kit defer needs --reason "…": what the story waits on, so the person and the band can see why it isn\'t moving.',
    );
  const { until, error } = parseUntil(untilGiven);
  if (error) die(error);
  const plan = config.docs?.plan;
  if (plan) {
    // STRM-2: a stream's lead adds its stories in its own worktree's plan, which reaches the main
    // checkout only when its lead branch merges: both plans count.
    const known = new Set(
      [...new Set([resolve('.'), root])].flatMap((at) => readStories(at, plan).map((s) => s.id)),
    );
    const unknown = stories.map((s) => s.toUpperCase()).filter((s) => !known.has(s));
    if (unknown.length)
      die(`There is no story ${unknown.join(', ')} in ${plan}; nothing was held.`);
  }
  const made = deferStories(root, stories, {
    reason: reason.trim(),
    until,
    session: callerSession,
  });
  out(
    `${made.map(deferralWords).join('. ')}. Nothing dispatches, reviews or merges ${made.length === 1 ? 'it' : 'them'} until ${until ? 'then, or ' : ''}code-kit defer release ${made.map((h) => h.story).join(' ')}.`,
  );
}

/** Records the review's send-back of `branch` at its current commit (lib/reviews.mjs). */
function sentBackCommand(branch) {
  load();
  let sha;
  try {
    sha = execFileSync('git', ['rev-parse', '--verify', `${branch}^{commit}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    die(`No branch ${branch} here.`);
  }
  recordSentBack(resolve('.'), branch, sha, reason);
  out(
    `Recorded: ${branch} was sent back at ${sha.slice(0, 7)}. status shows its story as sent back until the branch moves on.`,
  );
}

/** Finish checks still failing: the stop hook's last refusal for each session and agent. */
function stops() {
  load();
  const dir = resolve(location.root, statePath(resolve('.'), 'stop-blocks'));
  const found = [];
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    try {
      const b = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      if (sessionId && b.session !== sessionId) continue;
      found.push({
        session: b.session ?? null,
        agent: b.agent ?? null,
        agentType: b.agentType ?? null,
        title: String(b.message ?? '').split('\n')[0],
        count: b.count ?? 1,
        at: b.at ?? null,
      });
    } catch {
      // a file the hook is still writing, or not one of its own
    }
  }
  if (flag('--json')) return out(JSON.stringify(found, null, 2));
  if (!found.length) return out('No finish check is failing.');
  for (const s of found)
    out(`${s.agentType ?? 'the lead'}${s.session ? ` (session ${s.session})` : ''}: ${s.title}`);
}

// Hold and ask (spec 06): a call the mod holds waits here, in the mod's `$.process.run`, for the
// person's answer, which the band writes with `hold <id> --answer approved|refused` into
// .claude/state/held/<id>. It prints `approved`, `refused` or `timed out` (after hold.minutes).
async function hold(id) {
  const { config } = load();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id))
    die(`Not a held call's id: ${id}. Give the tool call's id, as the code-kit mod does.`);
  const dir = resolve(location.root, statePath(resolve('.'), 'held'));
  const answerFile = join(dir, id);
  const answer = answerGiven;
  if (answer !== undefined) {
    if (!['approved', 'refused'].includes(answer)) die('--answer takes "approved" or "refused".');
    mkdirSync(dir, { recursive: true });
    writeFileSync(answerFile, `${answer}\n`);
    return out(`The held call ${id} is ${answer}.`);
  }
  const minutes = Number(minutesGiven ?? config.harness.hold.minutes);
  const until = Date.now() + minutes * 60000;
  while (Date.now() < until) {
    if (existsSync(answerFile)) {
      const given = readFileSync(answerFile, 'utf8').trim();
      rmSync(answerFile, { force: true });
      return out(given === 'approved' ? 'approved' : 'refused');
    }
    await new Promise((done) => setTimeout(done, 200));
  }
  out('timed out');
}

const VERIFY_USAGE = 'Usage: code-kit verify [--base ref] [--branch name] [--no-checks] [--json]';
function verify() {
  // A request for usage must not load a project or start its checks and regression proofs.
  if (rest.length === 1 && ['--help', '-h', 'help'].includes(rest[0]) && flag(rest[0]))
    return out(VERIFY_USAGE);
  if (rest.length) die(VERIFY_USAGE);
  const { config } = load();
  const from = base(config, true);
  let branch = branchName;
  if (!branch) {
    try {
      branch = currentBranch('.');
    } catch {
      branch = null;
    }
  }
  const lane = laneOfBranch(branch, config);
  const { changed, found, skipped, evidenceUnchecked, previewNote } = verifyBranch({
    root: resolve('.'),
    base: reviewBase(resolve('.'), from, branch, config),
    config,
    lane,
    checks: !flag('--no-checks'),
    // REG-1 is code-kit's own, so CI's --no-checks still proves a fix.
    fixes: true,
    branch,
  });
  if (flag('--json')) {
    const count = Object.values(found).reduce((n, list) => n + list.length, 0);
    out(
      JSON.stringify(
        {
          base: from,
          branch,
          lane,
          changed: changed.length,
          found,
          problems: count,
          skipped,
          evidenceUnchecked: Boolean(evidenceUnchecked),
          previewNote: previewNote ?? null,
        },
        null,
        2,
      ),
    );
    if (count) process.exitCode = 1;
    return;
  }
  out(
    `${changed.length} file(s) changed since ${from}${lane ? `, held to ${heldTo(lane)} (branch ${branch})` : ''}.`,
  );
  let count = 0;
  for (const [key, title] of Object.entries(VERIFY_GROUPS)) {
    if (!found[key].length) continue;
    count += found[key].length;
    out(`\n${title}:`);
    for (const p of found[key]) out(`  ${p.split('\n').join('\n    ')}`);
  }
  if (skipped.length) out(`\n${notRun(skipped)}`);
  if (evidenceUnchecked)
    out(
      `\nNot checked: whether the review compared each built screen with its design (HAND-7). The review's records are kept with the lead (${record(resolve('.')).state}/), not here; the merge queue checks them.`,
    );
  if (previewNote) out(`\n${previewNote}`);
  if (count) die(`\n${count} problem(s). Fix them on this branch.`);
  out(skipped.length ? 'No problems in what ran.' : 'No problems.');
}

/** The checks that didn't run, for verify's and a merge's report. */
const notRun = (skipped) =>
  `Not run, because a tool isn't installed here: ${skipped.map(skippedLine).join('; ')}. Install it where verify runs, or set "ifMissing": "fail" on the check so a missing tool fails it.`;

/**
 * ONB-7: whether a branch's changes need the security reviewer, and why: sign-in, permissions, outside
 * input, personal data, encryption, payments, secrets, commands built from strings, new dependencies,
 * or a security requirement the story cites.
 */
function security() {
  const { config } = load();
  const from = base(config, false);
  let branch = branchName;
  if (!branch) {
    try {
      branch = currentBranch('.');
    } catch {
      die('This checkout has no branch; pass --branch <name>.');
    }
  }
  if (!refExists(branch)) die(`--branch ${branch} is not a known branch.`);
  const found = securityReview(resolve('.'), { base: from, branch, config });
  if (flag('--json')) return out(JSON.stringify({ base: from, ...found }, null, 2));
  const what = found.story ? `${found.story} on ${branch}` : branch;
  if (!found.needed)
    return out(
      `${what} needs no security review: against ${from}, it touches no sign-in, permissions, outside input, personal data, encryption, payments or secrets, adds no dependencies and cites no security requirement.`,
    );
  out(`${what} needs the security review. Against ${from}, it touches:`);
  for (const r of found.reasons) out(`  ${reasonsInWords([r])}`);
  out(
    found.agent
      ? `\nRun the ${SECURITY_AGENT} agent on the diff (git diff ${from}...${branch}) with the story's specs and their threat models. A blocker it finds sends the branch back, like a failing test.`
      : `\nThis project has no ${SECURITY_AGENT} agent (${SECURITY_AGENT_FILE}). Re-run /code-kit:init to add it; until then, review the diff as an attacker would yourself, against the specs' threat models.`,
  );
}

const pad = (s, n) => String(s).padEnd(n);

function status() {
  const { config } = load();
  const { specs, plan } = config.docs ?? {};
  if (!specs || !plan)
    die('status needs docs.specs and docs.plan in the config. The spec-design skill writes both.');
  const from = base(config, false);
  const {
    stories,
    requirements: byRequirement,
    problems,
    drift,
  } = buildStatus('.', config, from, tracked());
  let product;
  if (config.product && !config.product.map) {
    try {
      const model = productModel('.', config);
      const report = impact('.', config, model, { all: true });
      product = { features: report.proposals, obligations: report.obligations, gaps: report.gaps };
      problems.push(...report.gaps);
    } catch (e) {
      problems.push(e.message);
    }
  }

  if (flag('--json')) {
    out(
      JSON.stringify(
        {
          base: from,
          ...(product ? { product } : {}),
          stories,
          slices: slicesOf(stories),
          requirements: byRequirement,
          problems,
          drift,
        },
        null,
        2,
      ),
    );
    return;
  }
  out(`Stories (against ${from}):`);
  for (const s of stories) {
    const detail =
      s.state === 'blocked'
        ? `waits on ${s.waitingOn.join(', ')}`
        : s.state === 'review'
          ? `${s.ahead} commit(s) on ${s.branch}${s.worktree ? ` · ${s.worktree}` : ''}`
          : s.branchExists
            ? s.branch
            : '';
    out(
      `  ${pad(s.id, 7)} ${pad(s.state, 12)} ${pad(s.lane || '-', 10)} ${pad(s.requirements.join(', '), 24)} ${detail}${s.slice ? `${detail ? ' · ' : ''}slice ${s.slice}` : ''}`.trimEnd(),
    );
  }
  // SCHED-2: the slices, in plan order, and which are open.
  const slices = slicesOf(stories);
  if (slices.length) {
    out('\nSlices:');
    for (const sl of slices)
      out(
        `  ${pad(sl.name, 24)} ${pad(sl.done ? 'done' : sl.open ? 'open' : 'not started', 12)} ${sl.stories.join(', ')}`,
      );
  }
  out('\nRequirements:');
  for (const r of byRequirement) {
    const tests = r.tests.length ? `tested (${r.tests.join(', ')})` : 'no test names it';
    out(
      `  ${pad(r.id, 10)} ${pad(r.state, 12)} ${pad(r.stories.join(', ') || '-', 14)} ${r.removed ? '' : tests}`.trimEnd(),
    );
  }
  const counts = Map.groupBy(byRequirement, (r) => r.state);
  const live = byRequirement.filter((r) => !r.removed);
  out(
    `\n${live.length} requirement(s): ${[...counts]
      .filter(([k]) => k !== 'removed')
      .map(([k, v]) => `${v.length} ${k}`)
      .join(', ')}; ${live.filter((r) => r.tests.length).length} named by a test.`,
  );
  const ready = stories.filter((s) => s.state === 'ready').map((s) => s.id);
  if (ready.length) out(`Ready to dispatch: ${ready.join(', ')}`);
  if (drift.length) {
    out('\nThe plan is out of date:');
    for (const d of drift) out(`  ${d.story}: the plan says ${d.plan}, git says ${d.actual}`);
  }
  if (problems.length) {
    out('\nGaps between the specs and the plan:');
    problems.forEach((p) => out(`  ${p}`));
  }
}

/**
 * DUR-3, DUR-5: `replay <story>` rebuilds a story's state from its event log, reading only; `--json`
 * for the mod and the skills, `--brief` for the brief of the agent that carries the story on.
 */
function replayCommand(id) {
  const story = id.toUpperCase();
  const events = readEvents('.', story);
  const state = replayEvents(events);
  if (flag('--json'))
    return out(
      JSON.stringify(
        {
          story,
          events: events.length,
          acts: events.map((e) => ({ act: e.act, kind: e.kind, tool: e.tool, phase: e.phase })),
          ...state,
        },
        null,
        2,
      ),
    );
  if (!events.length)
    return out(
      `${story} has no event log (it started before code-kit kept one): read its state from git, its report and \`code-kit status\`.`,
    );
  const report = state.branch ? reportFile(resolve('.'), state.branch) : null;
  let reportAt = null;
  try {
    reportAt = report ? statSync(join(location.root, report)).mtime.toISOString() : null;
  } catch {
    // no report written
  }
  if (flag('--brief')) return out(briefOf(story, state, { reportAt }));
  out(`${story}: ${state.phase ?? 'not started'}${state.branch ? ` on ${state.branch}` : ''}`);
  for (const e of events) out([e.tool, e.kind, e.phase, e.act].filter(Boolean).join(' · '));
  out(briefOf(story, state, { reportAt }).split('\n').slice(1).join('\n'));
}

/**
 * DUR-4: `reconcile` checks every act a stopped agent left open against git, as `next` does, and lists
 * what it settled and what it couldn't; `reconcile <story>|lead --act <id> --found done|not-done --how "…"`
 * records the lead's own finding for an act git couldn't settle.
 */
function reconcileCommand(id) {
  const { config } = load();
  if (id) {
    if (!actGiven || !['done', 'not-done'].includes(foundGiven) || !howGiven)
      die(
        'code-kit reconcile <story>|lead --act <id> --found done|not-done --how "<how you know>"',
      );
    const isLead = id.toLowerCase() === 'lead';
    if (isLead) {
      const brief = leadBrief(location.root, callerSession);
      if (brief.role !== 'lead' || !brief.leadWork.open.some((a) => a.act === actGiven))
        die('Choose an unfinished action for the current lead in code-kit lead --json.');
    }
    const recorded = recordFinding(
      '.',
      isLead ? null : id.toUpperCase(),
      actGiven,
      foundGiven === 'done' ? 'done' : 'not done',
      howGiven,
    );
    if (!recorded) die(`${id.toUpperCase()} has no act ${actGiven} left open.`);
    return out(`Recorded act ${actGiven} of ${id.toUpperCase()} as ${recorded.result.found}.`);
  }
  const result = reconcileAll('.', config, { base: findBase(config, false) });
  if (flag('--json')) return out(JSON.stringify(result, null, 2));
  if (!result.reconciled.length && !result.unknowns.length)
    return out('Nothing is left open by an agent that stopped.');
  for (const r of result.reconciled)
    out(`${r.story}: ${r.kind} \`${r.target}\` was ${r.found} (${r.how}); ${r.next}.`);
  for (const u of result.unknowns)
    out(
      `${u.story}: ${u.kind} \`${u.target}\` (act ${u.act}) is unknown: ${u.how}. The lead finds out and records it.`,
    );
}

function next() {
  const root = resolve('.');
  // SESS-2: the project's steps are the lead's. A working session that asks is told whose they are,
  // and what's its own, instead of being handed a dispatch or a review it may not do. STRM-3: a lead
  // gets its own stream's steps; the lead in the main checkout also takes the whole project's.
  const me = callerSession ? readSession(root, callerSession) : null;
  const leads = leadSessions(root);
  const projectWide = !me || leads.length < 2 || leads[0].id === me.id;
  let step = nextStep(root, (config) => findBase(config, false), {
    stream: me?.stream ?? null,
    projectWide,
  });
  const lead = leadSession(root, Date.now(), me?.stream ?? null);
  if (me && lead && lead.id !== me.id && !['wait', 'done'].includes(step.step))
    step = {
      ...step,
      step: 'working',
      lead: { session: lead.id, step: step.step, args: step.args ?? null },
      args: null,
      then: [],
      // The notes that name a skill are the lead's steps too.
      attention: step.attention.filter((a) => !a.includes('/code-kit:')),
      why: `This is a working session: session ${shortSession(lead.id)} leads the project, and the next step, ${step.step}${step.args ? ` ${step.args}` : ''}, is the lead's (${step.why}). Here, do a task of your own, in a worktree of your own: record it with \`code-kit task "<what>" --touches "<globs>"\` first. To lead from this session instead, ask the person to make it the lead.`,
    };
  if (location.message) {
    step.migration = location.message;
    step.attention.unshift(location.message);
  }
  if (flag('--json')) return out(JSON.stringify(step, null, 2));
  if (location.message && step.step !== 'working') out(location.message);
  const command = (s, args) => `/code-kit:${s}${args ? ` ${args}` : ''}`;
  const actionable = !['wait', 'done', 'working'].includes(step.step);
  out(actionable ? `Next: ${command(step.step, step.args)}` : `Next: ${step.step}`);
  out(`Why: ${step.why}`);
  for (const t of step.then) out(`Then: ${command(t.step, t.args)}`);
  // SCHED-3: the model each story offered to a lane runs on.
  for (const m of step.models ?? []) out(`Model: ${m.story} on ${m.model} (${m.why})`);
  for (const a of step.attention.filter((x) => step.step === 'working' || x !== location.message))
    out(`Note: ${a}`);
}

function adapters() {
  if (!flag('--json') || rest[0] === 'agents') {
    if (flag('--json')) return out(JSON.stringify(tools.map((t) => t.capabilities)));
    for (const { capabilities } of tools)
      out(
        [
          capabilities.name,
          capabilities.versions.join(', '),
          capabilities.events.join(', '),
          'can refuse ' + capabilities.refuses.join(', '),
        ].join(' · '),
      );
    if (rest[0] === 'agents') return;
  }
  if (!existsSync(sourcePath(file)))
    return flag('--json') ? out(JSON.stringify(tools.map((t) => t.capabilities))) : undefined;
  const { raw } = load();
  // JOIN-1: with --json, what the active adapters know of the lanes' work in a session (--session).
  if (flag('--json'))
    return out(JSON.stringify(adapterFacts(raw, resolve('.'), { session: sessionId }), null, 2));
  const active = activeAdapters(raw, '.').map((a) => a.name);
  for (const a of ADAPTERS) {
    const off = raw.adapters?.[a.name] === false;
    const state = active.includes(a.name)
      ? 'active'
      : off
        ? 'switched off in the config'
        : 'not detected';
    out(`${a.name}: ${state}`);
    if (!active.includes(a.name)) continue;
    const c = a.config ?? {};
    if (c.lead?.length) out(`  lead writes: ${c.lead.join(', ')}`);
    if (c.anyActor?.length)
      out(
        `  anyone writes: ${c.anyActor.map((e) => (typeof e === 'string' ? e : `${e.glob} (reviewed by ${e.reviewer ?? 'the lead'})`)).join(', ')}`,
      );
    for (const p of c.protected ?? [])
      out(`  protected: ${p.glob} (approval "${p.approval}": ${p.why})`);
    for (const b of a.shell?.block ?? []) out(`  blocked command: /${b.pattern}/ — ${b.why}`);
    for (const s of a.setup ?? []) out(`  setup: ${s}`);
  }
}

function trace(paths) {
  const { config } = load();
  const traces = paths.map((p) => traceFile(resolve('.'), p.replace(/^\.\//, ''), config));
  if (flag('--json')) return out(JSON.stringify(traces.length === 1 ? traces[0] : traces, null, 2));
  for (const t of traces) {
    out(t.path);
    out(
      `  owner: ${t.owner ?? (t.reviewer ? `any agent; the ${t.reviewer === 'lead' ? 'lead' : `${t.reviewer} lane`} reviews it` : 'nobody')}${t.layer ? ` · layer ${t.layer.name} → ${t.layer.mayImport.join(', ') || 'only itself'}` : ''}`,
    );
    if (!t.requirements.length) out('  no requirements traced (no commit names a story)');
    for (const r of t.requirements)
      out(`  ${r.id} ${r.title}  (${r.spec}; ${r.stories.join(', ')})`);
  }
}

// Each name is an approval a refusal named: a protected path's, `kit`, or `dep-<package>`. A package
// name (`zod`, `@scope/pkg`) stands for its `dep-` approval. With --delegated, the lead approves on its
// own authority, and only what the project's delegated rules allow.
async function approve(given) {
  const { config } = load();
  const delegated = flag('--delegated');
  if (!reason?.trim())
    die(
      delegated
        ? 'approve needs --reason "<why it\'s needed, for which story>".'
        : 'approve needs --reason "<what the person approved, in their words>".',
    );
  if (laneName !== undefined && !config.lanes[laneName])
    die(`There is no lane "${laneName}". Lanes: ${Object.keys(config.lanes).join(', ')}.`);
  // STRM-8: a stream's lead approves for its own stream's lanes; core's, with a platform, is the platform's.
  const member = readSession(location.root, callerSession);
  const approver = delegated ? member : null;
  if (location.layout === 'new' && approver && (approver.role !== 'lead' || approver.ended))
    die('Only the active lead can exercise delegated approval.');
  const laneStream = laneName ? streamOfLane(config, laneName) : null;
  if (approver?.stream && laneStream && laneStream !== approver.stream)
    die(
      `Nothing was approved: the ${laneName} lane is the ${laneStream} stream's${platformOf(config)?.name === laneStream ? ', which owns core' : ''}, and this session leads ${approver.stream}. Its approvals are its own lead's${platformOf(config)?.name === laneStream ? `; ask it with code-kit core ask "<what>" --story ST-n` : ''}.`,
    );
  const known = new Set([
    'kit',
    TESTS_APPROVAL,
    COST_APPROVAL,
    ...config.protected.map((p) => p.approval),
  ]);
  const isPackage = (n) => /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(n);
  const names = given.map((n) =>
    n.startsWith(DEPENDENCY_APPROVAL) || known.has(n) || !isPackage(n) ? n : dependencyApproval(n),
  );
  const bad = names.filter((n) => !/^[a-z0-9@][a-z0-9@+._-]*$/.test(n));
  if (bad.length)
    die(
      `Not an approval or package name: ${bad.join(', ')}. Use the name the refusal gave, e.g. kit or dep-zod, or the package's name.`,
    );
  const marks = {};
  // A press in a pane: code-kit's own (pane), or another tool's that shares the project, by its name.
  viaPress();
  if (via !== undefined && delegated)
    die("An approval is either the person's (--via pane) or the lead's (--delegated), not both.");
  if (via !== undefined)
    for (const n of names) marks[n] = via === 'pane' ? PANE : `(approved in the ${via} pane)`;
  if (delegated) {
    const rules = config.approvals.delegate;
    if (!rules)
      die(
        'This project keeps every approval for the person ("approvals.delegate" is false). Ask the person.',
      );
    // HELM-3: the lead approves a package for a story it has read, not by default.
    const packages = names.filter((n) => n.startsWith(DEPENDENCY_APPROVAL));
    if (packages.length && !storyGiven)
      die(
        `Nothing was approved. Name the story the package is for, with --story ST-n: approve a dependency only when that story's requirements need it, nothing the project already depends on does the job, and it fits the principles and the layer it goes in.`,
      );
    const stories = storyGiven && config.docs?.plan ? readStories('.', config.docs.plan) : [];
    const story = storyGiven
      ? (stories.find((st) => st.id.toUpperCase() === storyGiven.toUpperCase()) ??
        (config.docs?.plan
          ? die(`Nothing was approved: ${config.docs.plan} has no story ${storyGiven}.`)
          : { id: storyGiven }))
      : null;
    const outside = [];
    for (const name of names) {
      // WHO-2: a weakened test on a lane's branch, after the lead's review; on its own, the person's.
      if (name === TESTS_APPROVAL) {
        if (!rules.tests) outside.push(`${name}: weakened tests aren't delegated`);
        else if (!laneName && rules.own) {
          // VIBE-2: under vibe the lead approves a weakened test on its own branch too.
          if (!storyGiven)
            outside.push(`${name}: name the story the weakened test is for, with --story ST-n`);
          else marks[name] = delegatedMark(`tests, the lead's own, for ${story.id} (vibe)`);
        } else if (!laneName)
          outside.push(
            `${name}: on your own branch a weakened test is the person's; you approve one only for a lane, with --lane`,
          );
        else if (!storyGiven)
          outside.push(`${name}: name the story whose branch weakens the test, with --story ST-n`);
        else marks[name] = delegatedMark(`tests, reviewed by the lead, for ${story.id}`);
        continue;
      }
      if (name.startsWith(DEPENDENCY_APPROVAL)) {
        if (!rules.dependencies) {
          outside.push(`${name}: dependencies aren't delegated`);
          continue;
        }
        const pkg = packageOf(name);
        // HELM-3: the registry rules are npm's and PyPI's (#70); a package from another ecosystem is the
        // lead's judgement. Which one is the request's, or else the lane's own manifests'.
        const asked = new Set(
          openRequests(resolve('.'))
            .filter((r) => r.names.includes(name) && (r.lane ?? undefined) === laneName)
            .map((r) => r.registries?.[pkg])
            .filter(Boolean),
        );
        const registries = asked.size ? asked : new Set([laneEcosystem(config, laneName)]);
        const npm = registries.has('npm');
        const pypi = !npm && [...registries].some((r) => PYPI_MANAGERS.has(r));
        const facts = npm ? await npmFacts(pkg) : pypi ? await pypiFacts(pkg) : null;
        const problems = facts ? dependencyRuleProblems(facts, rules.dependencies) : [];
        // VIBE-2: under vibe, beyond the registry rules is the lead's judgement, recorded with them.
        if (problems.length && rules.overRules)
          marks[name] = delegatedMark(
            `dependencies (${pkg}, judged by the lead over the registry rules: ${problems.join('; ')}) for ${story.id} (vibe)`,
          );
        else if (problems.length) outside.push(`${name}: ${problems.join('; ')}`);
        else
          marks[name] = delegatedMark(
            `dependencies (${pkg}${npm ? '' : pypi ? ', from PyPI' : `, from ${[...registries].join(', ')}, judged by the lead`}) for ${story.id}`,
          );
      } else if (rules.protected.includes(name))
        marks[name] = delegatedMark(`protected: ${name}${story ? ` for ${story.id}` : ''}`);
      else
        outside.push(
          `${name}: not among the delegated approvals (${rules.protected.join(', ') || 'none'})`,
        );
    }
    if (outside.length)
      die(
        `Nothing was approved. These are outside the project's delegated rules, so the person decides:\n  ${outside.join('\n  ')}\nAsk the person, with the \`!\` command from the refusal.`,
      );
  }
  grantApprovals(resolve('.'), names, laneName, reason, marks, member?.tool);
  const whom = laneName ? `the ${laneName} lane` : 'any agent';
  const renamed = given.flatMap((g, i) => (g === names[i] ? [] : [`${g} → ${names[i]}`]));
  out(
    `Approved ${names.join(', ')} for ${whom}, ${approvalLifetime(names)}${delegated ? ', within the delegated rules' : ''}: ${reason.trim()}${renamed.length ? `\n(${renamed.join(', ')})` : ''}`,
  );
}

/** How long ago an ISO time was, in words: "3 hours ago". */
function ago(iso) {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  return `${Math.round(hours / 24)} days ago`;
}

/**
 * The team (TEAM-2, TEAM-3, TEAM-8): `team` says who's on it and what's claimed, intended and open;
 * `team claim <story> [--lease globs]` and `team release <story>` change a claim through the provider.
 */
function teamCommand() {
  const { raw } = load();
  if (rest[0] === 'init') return teamInit(raw);
  const team = teamOf(raw);
  if (!team)
    die(
      'This project has no "team" in its config, so it has no claims or owners. Add "team": { "techLead": "<GitHub handle>" } to share them.',
    );
  // HUBR-6: a hosted provider's own commands (sign in, connect, status), through its adapter.
  if (rest[0] === 'provider') return providerCommand(raw);
  const provider = teamProvider(resolve('.'), team);
  const [sub, story] = rest;
  if (sub === 'report') return teamReport(team, provider);
  if (sub === 'pulse') return pulseCommand(raw, team, provider);
  const holderWords = (h) =>
    `${h.story} is claimed by ${h.by} (${ago(h.at)}). Ask them, or the tech lead (${team.techLead}), to release it.`;
  if (sub === 'claim') {
    if (!story) die('code-kit team claim <story> [--lease "<glob>,<glob>"] [--intent <number>]');
    const lease = (leaseGiven ?? '')
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean);
    // HUBR-2: the intent this story carries out, so its pull request is the intent's.
    const intent = intentGiven === undefined ? null : Number(intentGiven.replace(/^#/, ''));
    if (intentGiven !== undefined && !isIntentId(intent))
      die(
        `"${intentGiven}" isn't an intent's number: give it as code-kit intend printed it (#12).`,
      );
    const r = provider.claim(story, lease, intent);
    if (r.holder) die(holderWords(r.holder));
    if (!r.ok) die(r.why);
    return out(
      `Claimed ${story} as ${r.claim.by}${lease.length ? `, leasing ${lease.join(', ')}` : ''}${intent ? `, carrying out intent #${intent}` : ''}.`,
    );
  }
  // TEAM-12: the plan mirrored onto the team's GitHub Project.
  if (sub === 'board') {
    if (!team.board)
      die(
        'This team has no board. Add "board": { "owner": "<user or organisation>", "number": <the Project\'s number> } to "team" in the config.',
      );
    const { config, raw: rawConfig } = load();
    if (!rawConfig.docs?.plan)
      die('The board mirrors the plan, and this project has no docs.plan.');
    const status = buildStatus('.', config, base(config, false), tracked());
    const state = provider.state();
    const r = syncBoard(resolve('.'), team, status.stories, state.claims ?? []);
    if (!r.ok) die(r.why);
    return out(
      `Board ${team.board.owner}/${team.board.number} synced: ${r.created} item${r.created === 1 ? '' : 's'} added, ${r.edited} field${r.edited === 1 ? '' : 's'} changed.`,
    );
  }
  // TEAM-11: GitHub's CODEOWNERS from the config, so GitHub asks the right people to review.
  if (sub === 'codeowners') {
    const text = codeowners({
      techLead: team.techLead,
      leadPaths: raw.lead.paths,
      lanes: raw.lanes,
    });
    if (!flag('--write')) return out(text.trimEnd());
    mkdirSync(resolve('.github'), { recursive: true });
    writeFileSync(resolve('.github/CODEOWNERS'), text);
    return out(
      "Wrote .github/CODEOWNERS. Commit it, and require code owners' review in a ruleset on the protected branch, so GitHub holds every pull request to it.",
    );
  }
  // TEAM-9: the holder keeps a stale claim (the clock starts again); the tech lead reassigns one.
  if (sub === 'keep') {
    if (!story) die('code-kit team keep <story>');
    const r = provider.claim(story);
    if (r.holder) die(holderWords(r.holder));
    if (!r.ok) die(r.why);
    return out(
      `Kept ${story}: it isn't stale until ${team.staleDays} more working day${team.staleDays === 1 ? '' : 's'} without a push.`,
    );
  }
  if (sub === 'reassign') {
    const to = rest[2];
    if (!story || !to) die('code-kit team reassign <story> <GitHub handle>');
    const r = provider.reassign(story, to);
    if (!r.ok) die(r.why);
    return out(`Reassigned ${story} from ${r.from} to ${r.to}, with its lease.`);
  }
  if (sub === 'release') {
    if (!story) die('code-kit team release <story>');
    const r = provider.release(story);
    if (!r.ok) die(r.why ?? holderWords(r.holder));
    return out(
      r.released ? `Released ${story} (${r.claim.by}'s claim).` : `${story} isn't claimed.`,
    );
  }
  // TEAM-6: what everyone did since you last looked; reading it marks it read, unless --peek.
  if (sub === 'since') {
    const root = location.root;
    const seenFile = join(root, statePath(root, 'team-seen.json'));
    let seen = null;
    try {
      seen = JSON.parse(readFileSync(seenFile, 'utf8'));
    } catch {
      // never looked: the last day
    }
    const from = seen ? Date.parse(seen.at) : Date.now() - 24 * 3600_000;
    const state = provider.state({ fresh: true });
    const activity = provider.since(from);
    const changes =
      seen && state.reachable !== false ? claimChanges(seen.claims, state.claims) : [];
    const all = [...(activity ?? []), ...changes].sort((a, b) => a.at - b.at);
    const people = {};
    for (const e of all) (people[e.by] ??= []).push(e);
    if (!flag('--peek')) {
      mkdirSync(join(root, record(root).state), { recursive: true });
      writeFileSync(
        seenFile,
        JSON.stringify({ at: new Date().toISOString(), claims: state.claims ?? [] }) + '\n',
      );
    }
    if (flag('--json'))
      return out(
        JSON.stringify(
          { since: new Date(from).toISOString(), github: activity !== null, people },
          null,
          2,
        ),
      );
    out(
      `Since ${seen ? ago(seen.at) : 'yesterday'}${activity === null ? " (GitHub's activity couldn't be read; claims only)" : ''}:`,
    );
    if (!all.length) return out('  Nothing new.');
    for (const [who, list] of Object.entries(people))
      out(`  ${who}${who === state.me ? ' (you)' : ''}: ${list.map((e) => e.text).join('; ')}.`);
    return;
  }
  if (sub !== undefined)
    die(
      'code-kit team [--json] [--fresh] | team init … | team since [--json] [--peek] | team claim|keep|release <story> | team reassign <story> <handle> | team report [--dry-run] [--json]',
    );
  const state = provider.state({ fresh: flag('--fresh') });
  if (flag('--json')) return out(JSON.stringify(state, null, 2));
  const you = state.me
    ? `You are ${state.me}${state.me === team.techLead ? ', the tech lead' : ''}.`
    : "You aren't signed in to GitHub (gh auth login).";
  out('Team mode is a preview: report anything that looks wrong.');
  out(`Tech lead: ${team.techLead}. ${you}`);
  if (state.reachable === false)
    out(
      `${state.why ?? "The shared repository can't be reached"}: claims and leases aren't checked until it can be; every other rule still holds.`,
    );
  if (state.github === false) out("GitHub's issues and pull requests couldn't be read (gh).");
  for (const [lane, owners] of Object.entries(team.owners))
    out(`Lane ${lane}: ${owners.join(', ')}`);
  out(state.claims.length ? 'Claims:' : 'Nothing is claimed.');
  for (const c of state.claims)
    out(
      `  ${c.story} by ${c.by}, ${ago(c.at)}${c.stale ? ` · stale, nothing since ${ago(c.active)}` : ''}${c.lease.length ? ` · leases ${c.lease.join(', ')}` : ''}${c.intent ? ` · carries out intent #${c.intent}` : ''}`,
    );
  if (state.intents.length) out('Intents:');
  for (const i of state.intents)
    out(
      `  #${i.id} ${i.about} (${i.by})${i.touches.length ? ` · touches ${i.touches.join(', ')}` : ''}`,
    );
  if (state.pulls.length) out('Open pull requests:');
  for (const p of state.pulls)
    out(`  #${p.number} ${p.title} (${p.by}, ${p.branch}${p.draft ? ', draft' : ''})`);
}

// --- what a project reports (docs/specs/21-hub-adapter-and-reports.md) ----------------------------

const REPORT_MINUTES = 10;

/** HUBR-2: the snapshot, from what status, timeline, trail, the journal and the config already know. */
function snapshotNow(team) {
  const { config } = load();
  if (!config.docs?.specs || !config.docs?.plan) return null;
  const from = base(config, false);
  const status = buildStatus('.', config, from, tracked());
  const { claims = [], pulls = [] } = readCache(resolve('.')) ?? {};
  return buildSnapshot({
    root: resolve('.'),
    config,
    status,
    base: from,
    claims,
    pulls,
    version: JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
  });
}

/**
 * HUBR-3: sends the snapshot when what happened changed (stages, approvals, send-backs, merges), or when
 * only usage changed and ten minutes have passed; never the same snapshot twice. A provider that can't
 * be reached is tried again with the next change. `{ sent, why }`.
 */
function sendSnapshot(team, provider, snapshot, { force = false } = {}) {
  if (team.provider === 'github') return { sent: false, why: 'GitHub keeps no reports.' };
  if (!team.report) return { sent: false, why: 'team.report is false.' };
  const problems = snapshotProblems(snapshot);
  if (problems.length) return { sent: false, why: `The report isn't valid: ${problems[0]}.` };
  const file = join(mainCheckout(resolve('.')), statePath(resolve('.'), 'report-sent.json'));
  let last = {};
  try {
    last = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    // nothing sent yet
  }
  const events = snapshotHash(snapshot, EVENT_PARTS);
  const all = snapshotHash(snapshot);
  const due =
    force ||
    events !== last.events ||
    (all !== last.all && Date.now() - (last.at ?? 0) >= REPORT_MINUTES * 60_000);
  if (!due) return { sent: false, why: 'Nothing new to report.' };
  const r = provider.report(snapshot);
  if (!r || r.ok === false)
    return { sent: false, why: r?.why ?? 'The provider refused the report.' };
  mkdirSync(join(mainCheckout(resolve('.')), record(resolve('.')).state), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ events, all, at: Date.now() })}\n`);
  return { sent: true };
}

/** HUBR-2, HUBR-4: `team report` sends what's new; `--dry-run` prints exactly what would be sent. */
function teamReport(team, provider) {
  const snapshot = snapshotNow(team);
  if (!snapshot)
    die(
      'A report needs docs.specs and docs.plan in the config. The spec-design skill writes both.',
    );
  if (flag('--dry-run')) return out(JSON.stringify(snapshot, null, 2));
  const r = sendSnapshot(team, provider, snapshot, { force: true });
  if (flag('--json')) return out(JSON.stringify(r, null, 2));
  out(
    r.sent
      ? `Reported this project's facts to ${team.provider.name ?? 'the team provider'}.`
      : r.why,
  );
}

/**
 * The mod's pulse (HUBR-3, HUBR-6), every 30 seconds while a session runs, only for a hosted provider:
 * stdin is `{ agents, usage }`, the session's agents by tool and branch and its token ledger (USE-1).
 * Keeps both for the provider's client and the report, and reports when something new happened.
 */
async function pulseCommand(raw, team, provider) {
  const hosted = providerAdapterOf(raw.team?.provider);
  if (!hosted || hosted.problem || !sessionId) return;
  let input = {};
  try {
    let raw = '';
    for await (const chunk of process.stdin) raw += chunk;
    input = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    input = {};
  }
  const root = resolve('.');
  const id = sessionId.replace(/[^\w-]/g, '');
  if (input.agents) hosted.adapter.presence(root, id, input.agents);
  if (input.usage && typeof input.usage === 'object') {
    const dir = join(mainCheckout(root), statePath(root, 'usage'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, `${id}.json`),
      `${JSON.stringify({ at: Date.now(), entries: input.usage })}\n`,
    );
  }
  // STD-6: the organisation's standards, for the hooks and instructions, read every ten minutes.
  const inherited = readInherited(root);
  if (!inherited.at || Date.now() - Date.parse(inherited.at) >= REPORT_MINUTES * 60_000) {
    const r = provider.standards();
    if (r && r.ok !== false && Array.isArray(r.standards)) writeInherited(root, r);
  }
  // Building the snapshot reads git: at most once a minute.
  const built = join(mainCheckout(root), statePath(root, 'report-built.json'));
  let at = 0;
  try {
    at = JSON.parse(readFileSync(built, 'utf8')).at ?? 0;
  } catch {
    // never built
  }
  if (Date.now() - at < 60_000) return;
  writeFileSync(built, `${JSON.stringify({ at: Date.now() })}\n`);
  const snapshot = snapshotNow(team);
  if (snapshot) sendSnapshot(team, provider, snapshot);
}

/** HUBR-6: `team provider signin|signout|status|connect|drift-model …`, run by the provider's client. */
function providerCommand(raw) {
  const hosted = providerAdapterOf(raw.team?.provider);
  if (!hosted || hosted.problem)
    die(
      "This team's provider isn't a hosted one: claims and intents go through GitHub, and there's nothing to sign in to.",
    );
  process.exit(hosted.adapter.run(rest.slice(1), hosted.url));
}

/**
 * TEAM-13: `team init` sets the project up as a team's, or (`--off`) as one developer's again. Without
 * `--write` it shows the team section it would write; with it, it writes the config and says what the
 * team still needs on GitHub (gh signed in, origin reachable, the intents' discussion category).
 */
function teamInit(raw) {
  const usage =
    'code-kit team init --tech-lead <GitHub handle> [--owner <lane>=<handle>,<handle>]… [--stale-days <n>] [--intents <category>] [--write] [--json] | team init --off [--write]';
  const changed = structuredClone(raw);
  if (flag('--off')) {
    delete changed.team;
    for (const lane of Object.values(changed.lanes ?? {})) delete lane.owners;
  } else {
    const techLead = techLeadGiven ?? raw.team?.techLead;
    if (!techLead) die(usage);
    changed.team = { ...(raw.team ?? {}), techLead };
    if (staleDaysGiven !== undefined) changed.team.staleDays = Number(staleDaysGiven);
    if (intentsGiven !== undefined) changed.team.intents = intentsGiven;
    for (const given of ownersGiven) {
      const [lane, people = ''] = given.split('=');
      if (!changed.lanes?.[lane])
        die(
          `There's no lane "${lane}" in the config. The lanes are: ${Object.keys(changed.lanes ?? {}).join(', ') || 'none'}.`,
        );
      const handles = people
        .split(',')
        .map((h) => h.trim().replace(/^@/, ''))
        .filter(Boolean);
      if (handles.length) changed.lanes[lane].owners = handles;
      else delete changed.lanes[lane].owners;
    }
  }
  const problems = validate(changed);
  if (problems.length) die(`Nothing changed: ${problems.join('; ')}`);
  const team = teamOf(changed);
  const section = team
    ? {
        team: changed.team,
        owners: team.owners,
      }
    : null;
  if (!flag('--write')) {
    if (flag('--json')) return out(JSON.stringify({ written: false, ...section }, null, 2));
    if (!team)
      return out(
        'This would take the team out of the config: one developer, no claims or owners. Run again with --write to do it.',
      );
    out(JSON.stringify({ team: changed.team }, null, 2));
    for (const [lane, owners] of Object.entries(team.owners))
      out(`lanes.${lane}.owners: ${owners.join(', ')}`);
    return out('Nothing is written yet: run again with --write.');
  }
  writeFileSync(sourcePath(file), `${JSON.stringify(changed, null, 2)}\n`);
  if (!team)
    return out(
      `Took the team out of ${file}: claims, owners and intents no longer apply. Commit it on a branch.`,
    );
  // What GitHub says now: the provider's own look at the repository.
  const state = teamProvider(resolve('.'), team).state({ fresh: true });
  const setup = state.setup ?? [];
  if (flag('--json'))
    return out(JSON.stringify({ written: true, ...section, me: state.me ?? null, setup }, null, 2));
  out(
    `Wrote the team to ${file}: ${team.techLead} is the tech lead; a claim is stale after ${team.staleDays} working day${team.staleDays === 1 ? '' : 's'} without a push; ${team.intents ? `intents go in "${team.intents}"` : `${team.provider.name ?? 'the provider'} keeps intents`}.`,
  );
  for (const [lane, owners] of Object.entries(team.owners))
    out(`Lane ${lane}: ${owners.join(', ')}`);
  out(setup.length ? 'Still to set up:' : 'GitHub is ready for the team.');
  for (const s of setup) out(`  ${s}`);
  out(`Commit ${file} on a branch; each teammate then needs code-kit and gh signed in.`);
}

/**
 * TEAM-5: `intend "<what and why>" [--touches globs]` raises an intent before any code, so the team sees
 * a change of direction first; `intend agree|drop|duplicate <id> [--reason "…"]` is the tech lead's answer.
 */
function intendCommand() {
  const { raw } = load();
  const team = teamOf(raw);
  if (!team) die('This project has no "team" in its config, so intents have nowhere to go.');
  const provider = teamProvider(resolve('.'), team);
  const [first, id] = rest;
  // TEAM-10: an agreed intent, written where agents read it.
  if (first === 'record') {
    if (!/^\d+$/.test(id ?? '')) die('code-kit intend record <discussion number>');
    const d = provider.intent(Number(id));
    if (!d) die("GitHub can't be reached, so the intent can't be read.");
    if (d.missing) die(`There's no intent #${id} in ${team.intents}.`);
    if (!(d.closed && d.stateReason === 'RESOLVED'))
      die(`Intent #${id} isn't agreed yet: only an agreed intent becomes a decision record.`);
    const dir = raw.docs?.decisions ?? 'docs/decisions';
    mkdirSync(resolve(dir), { recursive: true });
    const existing = readdirSync(resolve(dir)).filter((f) => f.endsWith('.md'));
    const already = existing.find((f) => read(join(dir, f)).includes(`**Discussion:** ${d.url}`));
    if (already) return out(`Intent #${id} is already recorded: ${join(dir, already)}`);
    const last = Math.max(0, ...existing.map((f) => Number(f.match(/^(\d+)-/)?.[1] ?? 0)));
    const path = join(dir, `${String(last + 1).padStart(4, '0')}-${slugOf(d.title)}.md`);
    writeFileSync(resolve(path), decisionRecord(d, team.techLead));
    return out(
      `Wrote ${path}. Commit it on a branch (lead/decision-${id}), push it and open a pull request, so it's reviewed and merged like any change; once merged, every agent reads it.`,
    );
  }
  if (first === 'agree' || first === 'drop' || first === 'duplicate') {
    if (!/^\d+$/.test(id ?? '')) die(`code-kit intend ${first} <issue number> [--reason "…"]`);
    const outcome = { agree: 'agreed', drop: 'dropped', duplicate: 'duplicate' }[first];
    const r = provider.settle(Number(id), outcome, reason ?? '');
    if (!r.ok) die(r.why);
    return out(
      first === 'agree'
        ? `Agreed intent #${id}: it's how the team goes now. Record it so every agent builds on it: code-kit intend record ${id}`
        : first === 'drop'
          ? `Dropped intent #${id}.`
          : `Marked intent #${id} a duplicate.`,
    );
  }
  const about = rest.join(' ').trim();
  if (!about) die('code-kit intend "<what you\'ll change, and why>" [--touches "<glob>,<glob>"]');
  const touches = (touchesGiven ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  const r = provider.intend(about, touches);
  if (!r.ok) die(r.why);
  out(
    `Raised intent #${r.intent.id}: ${about}${touches.length ? ` (touches ${touches.join(', ')})` : ''}. The team sees it now; the tech lead (${team.techLead}) agrees or drops it. ${r.intent.url}`,
  );
}

/**
 * ASK-1 to ASK-3: questions for the person. `ask "<question>"` records one (the lead's: the hooks refuse
 * it from lanes), waiting in the Decisions tab; `--blocks` holds its story until it's answered. `ask`
 * lists them; `ask answer` records the answer (the person's from the pane with --via pane, which the
 * hooks refuse from agents; otherwise the lead recording what the person said in chat); `ask withdraw`
 * takes one back once it no longer needs the person.
 */
const VIBE_ASK_WORDS = {
  account: 'an account with a service provider, which only they can open',
  key: 'an API key, token or secret from their account',
  payment: 'a paid plan or anything that costs money',
  outside: 'an act outside the repository that only they can do, such as DNS or an app store',
};
const ASK_USAGE = `code-kit ask "<question>" [--story ST-n] [--blocks] [--why …] [--option "Label: what it does"]... [--needs account|key|payment|outside]
  asks the person what the lead can't settle; it waits in their Decisions tab
  (under vibe, only for what the lead can't give itself, named with --needs)
code-kit ask [list] [--json]          the questions waiting, and those answered lately
code-kit ask answer <id> "<answer>"
code-kit ask withdraw <id> --reason "…"`;

const POINT_USAGE = `code-kit point --session <id> [--json]       what the person points at in that session, with titles
code-kit point set <kind>:<id>... --session <id> [--json]   set it from the person's own tool (at most five)
code-kit point clear --session <id> [--json]
  kinds: ${POINTING_KINDS.join(', ')}; a design state is design:<screen file>#<its place in the register's entry>[@ST-<n>|@base], the build it was drawn from`;

// POINT-1: what the person points at in a session, set from their own tool and added
// to that session's next message by the UserPromptSubmit hook. The hooks refuse `point set` and
// `point clear` from every agent: pointing is the person's.
function pointCommand() {
  const root = resolve('.');
  const [sub, ...given] = rest;
  if (['--help', '-h', 'help'].includes(sub)) return out(POINT_USAGE);
  if (sub === 'set' || sub === 'clear') {
    if ((sub === 'set' && !given.length) || (sub === 'clear' && given.length))
      return flag('--json')
        ? (out(JSON.stringify({ ok: false, error: POINT_USAGE })), process.exit(1))
        : die(POINT_USAGE);
    const json = flag('--json');
    // With --json the answer is always one JSON object, success or not: { ok, session, items } or { ok: false, error }.
    const fail = (why) =>
      json ? (out(JSON.stringify({ ok: false, error: why })), process.exit(1)) : die(why);
    const items = given.map((g) => {
      const at = g.indexOf(':');
      return at < 0 ? { kind: g, id: '' } : { kind: g.slice(0, at), id: g.slice(at + 1) };
    });
    const r = setPointing(root, sessionId, items);
    if (!r.ok) fail(r.why);
    if (json) return out(JSON.stringify({ ok: true, session: sessionId, items: r.items }));
    return out(
      r.items.length
        ? `Pointing at ${r.items.map((i) => `${i.kind} ${i.id}`).join(', ')}, with the next message in ${sessionId}.`
        : `Pointing at nothing in ${sessionId}.`,
    );
  }
  if (sub !== undefined) die(POINT_USAGE);
  const { config } = load();
  const described = describePointing(root, config, readPointing(root, callerSession));
  if (flag('--json')) return out(JSON.stringify(described, null, 2));
  out(
    described.length
      ? described
          .map((d) => `${d.kind} ${d.id}: ${d.title ?? 'code-kit no longer has it'}`)
          .join('\n')
      : 'Pointing at nothing.',
  );
}

function askCommand() {
  const root = resolve('.');
  if (['--help', '-h', 'help'].includes(rest[0])) return out(ASK_USAGE);
  // `ask list` lists, as `ask` does.
  if (rest[0] === 'list' && rest.length === 1) rest.length = 0;
  const [sub, id, ...words] = rest;
  if (sub === 'answer') {
    const press = viaPress();
    const r = answerQuestion(root, id, {
      answer: words.join(' '),
      by: press ? 'person' : 'lead',
      via: press ?? 'chat',
      // ASK-6: the session that recorded it, so the asking session hears an answer recorded elsewhere.
      session: callerSession,
    });
    if (!r.ok) die(r.why);
    const given =
      press === 'pane'
        ? ''
        : press
          ? ` (given in ${press})`
          : ' (given in chat, recorded by the lead)';
    return out(
      `Recorded the answer to ${id}${given}: ${r.question.answer.text}${r.question.blocks ? ` ${r.question.story} no longer waits on the person.` : ''}`,
    );
  }
  if (sub === 'withdraw') {
    if (!reason?.trim()) die('Say why it no longer needs the person, with --reason "…".');
    const r = withdrawQuestion(root, id, reason);
    if (!r.ok) die(r.why);
    return out(`Withdrew ${id}: ${reason.trim()}`);
  }
  const all = readQuestions(root);
  if (!rest.length) {
    if (flag('--json')) return out(JSON.stringify(all, null, 2));
    const open = all.filter((q) => q.state === 'open');
    out(
      open.length
        ? `${open.length} question(s) wait for the person:`
        : 'No questions wait for the person.',
    );
    for (const q of open)
      out(
        `  ${q.id}${q.story ? ` (${q.story}${q.blocks ? ', which waits on it' : ''})` : ''}: ${q.question}${q.options.length ? `  [${q.options.map((o) => o.label).join(' / ')}]` : ''}`,
      );
    const answered = all.filter((q) => q.state === 'answered').slice(-10);
    if (answered.length) out('\nAnswered lately:');
    for (const q of answered) out(`  ${q.id}: ${q.question} → ${q.answer.text}`);
    return;
  }
  const question = rest.join(' ').trim();
  // A question reaches the person, so a flag or a stray word never becomes one.
  if (rest[0].startsWith('-'))
    die(`${rest[0]} isn't an option of ask; nothing was asked.\n${ASK_USAGE}`);
  if (!/\s/.test(question) && !question.endsWith('?'))
    die(
      `"${question}" isn't a question for the person; nothing was asked. Ask it as a sentence they can answer.\n${ASK_USAGE}`,
    );
  if (flag('--blocks') && !storyGiven) die('--blocks holds a story: name it with --story ST-n.');
  // VIBE-4: under vibe every decision is the lead's; the person is asked only for what nobody else can
  // give: an account, a key or secret, a payment, or an act outside the repository.
  const vibe = existsSync(sourcePath(file)) && loadConfig(root).config?.harness.autonomy === VIBE;
  if (needsGiven !== undefined && !VIBE_ASKS.includes(needsGiven))
    die(`--needs takes ${VIBE_ASKS.join(', ')}; nothing was asked.\n${ASK_USAGE}`);
  if (vibe && needsGiven === undefined)
    die(
      `Nothing was asked. Under vibe this is yours to decide, as the lead: choose what the spec, the principles and the architecture point to, record it in the brief's decision log with why, and carry on. Ask the person only for what you can't give yourself, naming it with --needs: ${VIBE_ASKS.map((k) => `${k} (${VIBE_ASK_WORDS[k]})`).join('; ')}.`,
    );
  const r = askQuestion(root, {
    by: 'lead',
    session: callerSession,
    question,
    why: whyGiven ?? null,
    story: storyGiven ?? null,
    blocks: flag('--blocks'),
    options: optionsGiven,
  });
  out(
    r.existed
      ? `${r.question.id} is already open: ${r.question.question}`
      : `Asked ${r.question.id}. It waits in the person's Decisions tab${r.question.blocks ? `, and ${r.question.story} waits on it` : ''}; their answer is sent to you as a prompt. Carry on with other work meanwhile.`,
  );
}

/**
 * REPORT-1 to REPORT-3: bug reports for code-kit itself. An agent drafts one (with harness.report.on);
 * the person reads it and sends or discards it, from the pane or their terminal: the hooks refuse
 * `report send` and `report discard` from every agent.
 */
function reportCommand() {
  const root = resolve('.');
  const [sub, id] = rest;
  if (sub === 'send') {
    const r = sendReport(root, id);
    if (!r.ok) die(`${r.why}${r.link ? `\nOpen this to file it yourself: ${r.link}` : ''}`);
    return out(
      r.comment ? `Someone had filed it already; added it there: ${r.url}` : `Filed ${r.url}`,
    );
  }
  if (sub === 'discard') {
    const r = discardReport(root, id);
    if (!r.ok) die(r.why);
    return out(`Discarded ${id}.`);
  }
  if (!rest.length) {
    const all = readReports(root);
    if (flag('--json')) return out(JSON.stringify(all, null, 2));
    const drafts = all.filter((r) => r.state === 'draft');
    out(
      drafts.length
        ? `${drafts.length} report(s) wait for the person to send or discard:`
        : 'No reports waiting.',
    );
    for (const r of drafts) out(`  ${r.id}: ${r.title}`);
    return;
  }
  const { config } = load();
  if (!config.harness.report.on)
    die(
      "Reporting code-kit's bugs is off (harness.report.on). Tell the person what went wrong instead: what you ran, what code-kit said, and what you expected.",
    );
  const r = draftReport(root, {
    title: rest.join(' '),
    what: whatGiven,
    expected: expectedGiven,
    command: commandGiven,
    refusal: refusalGiven,
    rule: ruleGiven,
  });
  if (!r.ok) die(r.why);
  out(
    r.existed
      ? `${r.report.id} already reports this; it waits for the person.`
      : `Drafted ${r.report.id}. The person reads it in the Decisions tab and sends it to code-kit's GitHub, or discards it. Carry on: work around it if you can, and say so.`,
  );
}

/**
 * The lead loop's pause (LOOP-6): `loop` says whether the person paused it; `loop pause|resume`, the
 * person's act from the code-kit band, records it, so other tools' background work pauses with it.
 * LOOP-10: `loop lead` takes or renews the lease of the one session that runs the loop, and `loop
 * release` gives it up; the mod runs both, and the hooks refuse all four to agents.
 */
function loopCommand() {
  const root = resolve('.');
  const [sub] = rest;
  if (sub === 'pause' || sub === 'resume') {
    writeLoop(root, sub === 'pause');
    return out(sub === 'pause' ? 'The lead loop is paused.' : 'The lead loop is running.');
  }
  // LOOP-10: one session in the project runs the loop; the mod takes and renews the lease.
  if (sub === 'lead' || sub === 'release') {
    if (!sessionId) die(`code-kit loop ${sub} needs the session: --session <id>.`);
    if (sub === 'release')
      return out(
        releaseLead(root, sessionId)
          ? 'This session no longer runs the lead loop.'
          : "This session wasn't running the lead loop.",
      );
    const r = claimLead(root, sessionId, { take: flag('--take') });
    if (!r.ok)
      die(
        r.lead
          ? `Another session (${shortSession(r.lead.session)}, seen ${r.lead.at}) leads this project and runs its loop. Leave it there, or lead from here with --take.`
          : 'No session leads this project now, and this is a working session: the loop runs only in the lead session. Lead from here with --take.',
      );
    return out('This session runs the lead loop.');
  }
  if (sub !== undefined)
    die(
      'code-kit loop [--json] | loop pause | loop resume | loop lead --session <id> [--take] | loop release --session <id>',
    );
  const state = readLoop(root, Date.now(), sessionId);
  // SESS-2: with --session, whether that session leads the project or works in it.
  const role = sessionId ? (readSession(root, sessionId)?.role ?? null) : null;
  out(
    flag('--json')
      ? JSON.stringify({ ...state, ...(sessionId ? { role } : {}) })
      : `${state.paused ? `The lead loop is paused (since ${state.at}).` : 'The lead loop is running.'}${state.lead ? ` Session ${state.lead.session} runs it.` : ''}`,
  );
}

/**
 * ONB-8: code-kit's own instructions (the lead's section of CLAUDE.md, each lane agent's "Always:" rules):
 * where each stands, `--write` to bring the marked ones up to date, `--show lead|lane` to print one.
 */
function instructionsCommand() {
  const { config } = load();
  const root = resolve('.');
  if (rest[0] === 'show') {
    if (!['lead', 'lane'].includes(rest[1])) die('code-kit instructions show lead|lane [<lane>]');
    if (rest[2] && !config.lanes[rest[2]])
      die(`No lane is called ${rest[2]}: ${Object.keys(config.lanes).join(', ') || 'none'}.`);
    // A named lane's rules carry the standards for its layers (spec 22, STD-3).
    return out(rest[1] === 'lead' ? leadSection(root, config) : agentRules(root, config, rest[2]));
  }
  const changed = flag('--write') ? writeInstructions(root, config) : [];
  const files = instructionsState(root, config);
  if (flag('--json'))
    return out(
      JSON.stringify(
        {
          version: INSTRUCTIONS_VERSION,
          files: files.map(({ file, kind, state, version }) => ({ file, kind, state, version })),
          written: changed,
        },
        null,
        2,
      ),
    );
  const said = {
    current: 'up to date',
    stale: 'from an older code-kit or config; --write brings it up to date',
    ahead:
      'from a newer code-kit than this one; --write leaves it. Run /plugin marketplace update code-kit and restart Claude Code',
    missing: 'none yet; --write adds it',
    legacy: 'written before code-kit marked its part; merge it once, by hand (below)',
  };
  if (changed.length) out(`Brought up to date: ${changed.join(', ')}.`);
  for (const f of files) out(`  ${f.file}: ${said[f.state]}`);
  if (files.some((f) => f.state === 'legacy'))
    out(
      '\nTo merge one: replace its old code-kit part (in CLAUDE.md from `## Enforced, not advised` to the line about changing the rules; in an agent file from `Always:` to the end of its list) with what `code-kit instructions show lead` or `show lane <lane>` prints. Keep every line the project wrote itself (its own rules, its layer order, its docs) outside the markers, under a heading of its own, so a later refresh never touches them.',
    );
}

/** LEAN-6: releases a worktree for a fresh agent: its report kept in the main checkout, its branch kept. */
function releaseWorktree(w) {
  if (!cleanOf(w))
    die(
      `${w.branch ?? w.path} has uncommitted changes; nothing was removed. Commit them on the branch, or have its agent do so, then release it.`,
    );
  const r = removeWorktree(resolve('.'), w);
  if (!r.ok) die(`git worktree remove failed: ${r.why}`);
  return `${w.branch ?? w.path}${w.report ? ` (its report kept at ${w.report})` : ''}`;
}

/**
 * LEAN-6, LEAN-8: `worktrees` lists the project's worktrees and why each one stays; `release <branch>`
 * frees one for a fresh agent on the same story; `prune` takes away every one that's done with;
 * `discard <branch>`, the person's act, takes away a merged one that still holds changes, keeping them
 * as a patch.
 */
function worktreesCommand() {
  const { config } = load();
  const root = resolve('.');
  if (rest[0] === 'branches') {
    if (rest.length !== 1 || (flag('--apply') && flag('--dry-run')) || option('--config'))
      die('Use code-kit worktrees branches [--apply] [--json] in the main checkout.');
    try {
      const r = pruneBranches(root, config, flag('--apply'));
      if (flag('--json')) return out(JSON.stringify(r, null, 2));
      out(
        r.candidates.length +
          ' eligible local branches merged into ' +
          r.base +
          '. ' +
          r.kept.length +
          ' merged branches retained.',
      );
      if (!flag('--apply')) {
        for (const e of r.candidates) out('  ' + e.branch + ' ' + e.tip.slice(0, 9));
        return out('Preview only. Add --apply to remove the eligible branches.');
      }
      out(
        'Removed ' + r.removed.length + '. ' + (r.receipt ? 'Recovery record: ' + r.receipt : ''),
      );
      if (r.refused.length) out('Git retained: ' + r.refused.join(', '));
      return;
    } catch (e) {
      die(e.message);
    }
  }
  const list = worktrees(root, config);
  if (rest[0] === 'release') {
    const w = list.find((x) => x.branch === rest[1] || x.path === rest[1]);
    if (!w) die(`No worktree has ${rest[1] ?? '<branch>'} checked out.`);
    if (agentBusy(root, w, config))
      die(
        `The ${w.branch.split('/')[0]} lane's agent is still at work on ${w.branch} (its last act is still running, or came under ${BUSY_MS / 60_000} minutes ago, with no hand-back); nothing was removed. Wait for it to hand back, or stop it with TaskStop, then release it.`,
      );
    return out(`Released ${releaseWorktree(w)}. The branch and its commits stay.`);
  }
  if (rest[0] === 'discard') {
    if (!rest[1]) die('code-kit worktrees discard <branch>');
    const r = discardWorktree(root, config, rest[1]);
    if (!r.ok) die(`${r.why} Nothing was removed.`);
    return out(
      `Removed ${rest[1]}'s worktree.${r.patch ? ` What it held is kept in ${r.patch}: \`git apply ${r.patch}\` on the branch brings it back.` : ''}${r.report ? ` Its report is kept at ${r.report}.` : ''}`,
    );
  }
  if (rest[0] === 'prune') {
    const { removed, kept } = pruneWorktrees(root, config);
    if (flag('--quiet')) return;
    if (!removed.length) out('Nothing was done with; nothing was removed.');
    for (const r of removed) out(`Removed ${r}.`);
    const decide = kept.filter((k) => k.kind === 'agent' && /uncommitted/.test(k.why));
    if (decide.length)
      out(
        `\n${decide.length} merged worktree${decide.length === 1 ? ' still holds' : 's still hold'} uncommitted changes, so ${decide.length === 1 ? 'it stays' : 'they stay'} for the person to keep or discard: ${decide.map((k) => k.label).join(', ')}.`,
      );
    return;
  }
  if (flag('--json'))
    return out(
      JSON.stringify(
        list.map((w) => ({ ...w, kept: keptBecause(w) })),
        null,
        2,
      ),
    );
  if (!list.length) return out('No worktrees besides the main checkout.');
  for (const w of list) {
    const why = keptBecause(w);
    out(
      `  ${w.branch ?? '(detached)'}${w.story ? ` · ${w.story}` : ''}: ${why ? `stays, as ${why}` : 'done with'}  ${w.path}`,
    );
  }
  const done = list.filter((w) => !keptBecause(w)).length;
  if (done)
    out(
      `\n${done} done with: \`code-kit worktrees prune\` removes ${done === 1 ? 'it' : 'them'}, keeping their reports. It runs by itself after each merge and as a session starts.`,
    );
}

/**
 * Spec 22: `standards` lists the standards that apply (the project's file, merged with what an
 * organisation's team provider supplies) and what's wrong with them (STD-1, STD-6); `--for <path>...`
 * keeps the ones for those files' layers, as a review reads them (STD-4). Exits 1 on a problem.
 */
// Spec 30: the code against the project's standards. With nothing more, where each standard stands:
// its recorded breaches, the refactor stories conforming to it, and what's left to plan (CONF-3).
// `record` and `fixed` keep the breaches (CONF-2); `plan` drafts the conformance milestone (CONF-4);
// `--for <path>...` and `--story <id>` say what a lane must fix (CONF-5, CONF-4); `moved` keeps each
// breach with a file the branch moved (CONF-10).
function conformCommand() {
  const { config } = load();
  const root = resolve('.');
  const { standards } = projectStandards(root, config);
  const { standards: breaches, layers: layerBreaches } = loadBaseline(root);
  // CONF-8: the layer rules' recorded violations go through the pathway beside the standards' breaches.
  const layered = Object.keys(layerBreaches).length > 0;
  const allBreaches = layered ? { ...breaches, [LAYER_RULES.id]: layerBreaches } : breaches;
  const stories = config.docs?.plan ? readStories(root, config.docs.plan) : [];
  const [sub, ...ids] = rest;
  const named = (id) =>
    (id === LAYER_RULES.id ? LAYER_RULES : null) ??
    standards.find((s) => s.id === id) ??
    die(
      `${id} isn't one of the project's standards (${standardsFile(config)}). Add it there first, with the person's standards approval; then record its breaches.`,
    );
  const fileArg = (f) => {
    const rel = posix.normalize(String(f ?? '').replace(/\\/g, '/'));
    if (!rel || rel.startsWith('..') || isAbsolute(rel))
      die(`${f} isn't a path in the project: give it from the project's root.`);
    return rel;
  };
  const cli = 'code-kit';
  // What this branch moved since it left its base, the checkout's uncommitted moves included.
  const movedHere = () => movedOnBranch(root, findBase(config, false)).to;
  // CONF-7: the code's structure, measured: the evidence for the structural standards.
  const measure = () => {
    const limit = linesGiven === undefined ? LARGE_LINES : Number(linesGiven);
    if (!Number.isInteger(limit) || limit < 1) die('--lines takes a whole number of lines.');
    const files = tracked()
      .filter((f) => SOURCE.test(f) && !isTestFile(f, config) && existsSync(f))
      .map((rel) => ({ rel, source: read(rel) }));
    const known = aliases();
    const own = tsconfigAliases(
      tracked().filter((f) => /(^|\/)[tj]sconfig(\.[^/]+)?\.json$/.test(f)),
      (f) => (existsSync(f) ? read(f) : null),
    );
    // Python: every tracked module resolves (tests too), and a pyproject's scripts are loaded by name.
    const python = pythonIndex(tracked().filter((f) => PYTHON.test(f)));
    // …and so are the modules a project's settings name: Celery's includes, plugin lists, workflows.
    const entries = tracked()
      .filter((f) => /\.(toml|cfg|ini|ya?ml)$/.test(f) && existsSync(f))
      .flatMap((f) => namedModules(read(f)).map((name) => pythonTarget(name, f, python)))
      .filter(Boolean);
    const tests = tracked()
      .filter((f) => SOURCE.test(f) && isTestFile(f, config) && existsSync(f))
      .map((rel) => ({ rel, source: read(rel) }));
    return structureFacts(files, {
      aliases: (rel) => ({ ...known, ...own(rel) }),
      lines: limit,
      python,
      entries,
      tests,
    });
  };
  if (sub === 'measure') {
    if (ids.length) return usage();
    const facts = measure();
    if (flag('--json')) return out(JSON.stringify(facts, null, 2));
    const few = (list) =>
      `${list.slice(0, 5).join(', ')}${list.length > 5 ? `, and ${list.length - 5} more` : ''}`;
    out(
      `Large files (over ${facts.limit} lines): ${facts.large.length}${facts.large.length ? `: ${few(facts.large.map((f) => `${f.file} ${f.lines}`))}` : ''}`,
    );
    out(
      `Import cycles: ${facts.cycles.length}${
        facts.cycles.length
          ? `: ${facts.cycles
              .slice(0, 3)
              .map((c) => c.join(' ↔ '))
              .join('; ')}`
          : ''
      }`,
    );
    out(
      `Imported by nothing (entry points left out): ${facts.unused.length}${facts.unused.length ? `: ${few(facts.unused)}` : ''}`,
    );
    out(
      `Imported only by tests: ${facts.testsOnly.length}${facts.testsOnly.length ? `: ${few(facts.testsOnly)}` : ''}`,
    );
    out(
      `Reading the environment themselves: ${facts.env.length}${facts.env.length ? `: ${few(facts.env.map((f) => f.file))}` : ''}`,
    );
    return out(
      `Each is evidence for a structural standard, not a breach yet. Once the person adopts the standard, record a kind as its breaches with \`${cli} conform record <standard> --measured <${FACT_KINDS.join('|')}>\`, after checking them.`,
    );
  }
  if (sub === 'record' && measuredGiven !== undefined) {
    if (ids.length !== 1 || !FACT_KINDS.includes(measuredGiven))
      die(
        `Usage: code-kit conform record <standard> --measured <${FACT_KINDS.join('|')}> [--lines N]`,
      );
    const s = named(ids[0]);
    if (s.id === LAYER_RULES.id || s.applied === 'enforced')
      die(`${s.id} is enforced by a rule, which finds its breaches itself. Nothing was recorded.`);
    let next = breaches;
    const found = factBreaches(measure(), measuredGiven);
    for (const b of found) next = withBreach(next, s.id, b.file, b.breach);
    saveBaseline('.', { standards: next });
    return out(
      `Recorded ${found.length} measured breach${found.length === 1 ? '' : 'es'} (${measuredGiven}) of ${s.id}. Take out any that the person excuses with \`${cli} conform fixed ${s.id} <path>\` before committing; breaches are only recorded on the branch that adopts ${s.id}.`,
    );
  }
  if (sub === 'record') {
    if (ids.length !== 2 || !breachGiven?.trim())
      die(
        'Usage: code-kit conform record <standard> <path> --breach "what breaks it, and where" [--split "<path>, <path>" | --move <path>]',
      );
    const s = named(ids[0]);
    const rel = fileArg(ids[1]);
    if (s.applied === 'enforced')
      die(
        `${s.id} is enforced by ${s.enforcedBy ?? 'a rule'}, which finds its breaches itself: the layer rules' go in the baseline with \`code-kit baseline --write\`. Record breaches only for checked and advice standards. Nothing was recorded.`,
      );
    if (!existsSync(rel)) die(`${rel} doesn't exist here. Nothing was recorded.`);
    // CONF-9: a breach fixed by splitting the file, or moving it, says where to.
    if (splitGiven !== undefined && moveGiven !== undefined)
      die('A breach is fixed by a split or a move, not both. Nothing was recorded.');
    let breach = breachGiven.trim();
    if (splitGiven !== undefined) {
      const to = splitGiven
        .split(',')
        .map((t) => fileArg(t.trim()))
        .filter(Boolean);
      if (to.length < 2)
        die(
          '--split names the two or more files it splits into, separated by commas. Nothing was recorded.',
        );
      breach = withReshape(breach, 'split', to);
    }
    if (moveGiven !== undefined) {
      const to = fileArg(moveGiven);
      if (to === rel) die(`${rel} can't move to itself. Nothing was recorded.`);
      if (existsSync(to))
        die(`${to} exists already: a move goes to a new path. Nothing was recorded.`);
      breach = withReshape(breach, 'move', [to]);
    }
    saveBaseline('.', { standards: withBreach(breaches, s.id, rel, breach) });
    return out(
      `Recorded a breach of ${s.id} in ${rel}. Breaches are only recorded on the branch that adopts ${s.id} (adds it to ${standardsFile(config)}, or tightens it), with the person's standards approval; verify refuses one recorded anywhere else.`,
    );
  }
  if (sub === 'fixed') {
    if (ids.length !== 2) die('Usage: code-kit conform fixed <standard> <path> [--breach "…"]');
    const rel = fileArg(ids[1]);
    if (ids[0] === LAYER_RULES.id)
      die(
        `The layer rules' violations leave the baseline by themselves: fix the imports, then run \`${cli} baseline --write\`.`,
      );
    // CONF-9: a split or a move is done when its files exist, and a moved file is gone.
    const going = (breaches[ids[0]]?.[rel] ?? []).filter(
      (b) => breachGiven === undefined || b === breachGiven,
    );
    const unfinished = going.map((b) => reshapeLeft(rel, b, (f) => existsSync(f))).filter(Boolean);
    if (unfinished.length) die(`Not yet: ${unfinished.join('; ')}. Nothing changed.`);
    const { breaches: left, removed } = withoutBreach(breaches, ids[0], rel, breachGiven ?? null);
    if (!removed)
      die(
        `No breach of ${ids[0]} is recorded for ${rel}${breachGiven ? ' in those words' : ''}. Nothing changed.`,
      );
    saveBaseline('.', { standards: left });
    return out(
      `Took ${removed} breach${removed === 1 ? '' : 'es'} of ${ids[0]} in ${rel} out of ${BASELINE_FILE}. Commit it with the fix; the review checks the file now meets ${ids[0]}.`,
    );
  }
  if (sub === 'moved') {
    if (ids.length) die('Usage: code-kit conform moved [--base ref]');
    // CONF-10: a breach is the file's, wherever the branch moves it.
    const { breaches: next, carried, done } = followMoves(breaches, movedHere());
    if (!carried.length && !done.length)
      return out(
        'No breach is recorded under a path this branch moved a file from. A move counts once git has it: the file itself moved (`git mv`, or deleted and added with most of its content), not written anew.',
      );
    saveBaseline('.', { standards: next });
    const listed = (list) =>
      [...new Set(list.map((b) => `${b.file} → ${b.to} (${b.id})`))].join(', ');
    return out(
      [
        carried.length
          ? `Moved ${carried.length} breach${carried.length === 1 ? '' : 'es'} with ${carried.length === 1 ? 'its file' : 'their files'}: ${listed(carried)}.`
          : null,
        done.length ? `Took out ${done.length} that the move itself fixed: ${listed(done)}.` : null,
        `Commit ${BASELINE_FILE} with the move; a baseline that only follows a move is anyone's to commit.`,
      ]
        .filter(Boolean)
        .join(' '),
    );
  }
  if (sub === 'plan') {
    const chosen = ids.length
      ? ids.map(named)
      : [...(layered ? [LAYER_RULES] : []), ...standards.filter((s) => breaches[s.id])];
    // CONF-6: the pathway: standards in order, each one's stories through the layers in order.
    const drafts = refactorPathway(chosen, allBreaches, config, {
      next: nextStoryNumber(stories),
      stories,
    });
    if (flag('--json'))
      return out(
        JSON.stringify(
          drafts.map((p) => ({
            standard: p.standard.id,
            milestone: p.milestone,
            stories: p.stories,
          })),
          null,
          2,
        ),
      );
    if (!drafts.length)
      return out(
        'Nothing to plan: every recorded breach is in an open refactor story already, or none is recorded. Audit a standard with /code-kit:conform <standard>.',
      );
    out(
      `The refactor pathway: a conformance milestone per standard, required ones first and structure before detail, each going through the layers others import first. For the plan (${config.docs?.plan ?? 'docs.plan'}); the person decides where the milestones go among the others, and the stories are dispatched like any other.\n`,
    );
    for (const p of drafts)
      out(
        `## ${p.milestone}\n\n${p.stories.map((st) => storyText(st, p.standard)).join('\n\n')}\n`,
      );
    return;
  }
  if (sub && !flag('--for')) return usage();
  // CONF-5: what a lane must fix in the files it changes; CONF-4: what a refactor story has left.
  if (flag('--for') || storyGiven) {
    let left;
    if (storyGiven) {
      const story = stories.find((s) => s.id === storyGiven.toUpperCase());
      if (!story) die(`${storyGiven} isn't in the plan.`);
      if (!story.conforms.length) die(`${story.id} conforms to no standard (no **Conforms:**).`);
      left = storyLeft(story, allBreaches, config);
    } else {
      const files = new Set(rest.map(fileArg));
      left = breachList(allBreaches).filter((b) => files.has(b.file));
    }
    if (flag('--json')) return out(JSON.stringify(left, null, 2));
    if (!left.length) return out('No breaches recorded there.');
    for (const b of left) out(`${b.file}: ${b.id} ${b.breach}`);
    return out(
      `Fix each, keeping what the code does, then run \`${cli} conform fixed <standard> <path>\` for it and commit the baseline with the fix.`,
    );
  }
  const summary = conformance(
    [...(layered ? [LAYER_RULES] : []), ...standards],
    allBreaches,
    stories,
  );
  const known = new Set(standards.map((s) => s.id));
  // CONF-10: a file that's gone may have moved; the branch's moves are only looked for when one is.
  let went = null;
  const wentTo = (f) => (went ??= movedHere()).get(f) ?? null;
  const problems = [
    ...conformProblems(standards, breaches, (f) => existsSync(f), wentTo),
    ...stories
      .filter((s) => s.conforms.some((id) => !known.has(id)))
      .map(
        (s) =>
          `${s.id} conforms to ${s.conforms.filter((id) => !known.has(id)).join(', ')}, which the standards don't have`,
      ),
  ];
  if (flag('--json')) {
    out(JSON.stringify({ standards: summary, problems }, null, 2));
    if (problems.length) process.exit(1);
    return;
  }
  if (!standards.length && !layered)
    return out(
      `This project has no standards yet (${standardsFile(config)}). /code-kit:conform suggests them, the ones the code already follows and the ones it should move to, and the person approves each.`,
    );
  const breached = summary.filter((s) => s.breaches);
  out(
    breached.length
      ? `${breached.length} of ${summary.length} standards have recorded breaches:`
      : `No breaches are recorded against the ${summary.length} standards. That shows conformance only for a standard that was audited: audit one with /code-kit:conform <standard>.`,
  );
  for (const s of breached) {
    const planned = s.stories.filter((st) => st.status !== 'done');
    out(
      `  ${s.id} ${s.title} (${s.level}, ${s.applied}): ${s.breaches} breach${s.breaches === 1 ? '' : 'es'} in ${s.files.length} file${s.files.length === 1 ? '' : 's'}${planned.length ? `; ${planned.map((st) => `${st.id} ${st.status}`).join(', ')}` : ''}${s.unplanned.length ? `; not planned yet: ${s.unplanned.slice(0, 3).join(', ')}${s.unplanned.length > 3 ? `, and ${s.unplanned.length - 3} more` : ''}` : ''}`,
    );
  }
  if (breached.some((s) => s.unplanned.length))
    out(`Draft the refactor stories with \`${cli} conform plan\`.`);
  for (const p of problems) out(`  Problem: ${p}`);
  if (problems.length) process.exit(1);
}

function standardsCommand() {
  const { raw, config } = load();
  const root = resolve('.');
  const team = teamOf(raw);
  let fetched = null;
  if (team && team.provider !== 'github') {
    const r = teamProvider(root, team).standards();
    if (r && r.ok !== false && Array.isArray(r.standards)) writeInherited(root, r);
    else fetched = r?.why ?? "The team provider didn't answer.";
  }
  const found = projectStandards(root, config);
  const { waivers } = readInherited(root);
  const files = flag('--for') ? rest : [];
  const layersOf = (f) =>
    config.layers.length ? [layerOf(f, config.layers)?.name].filter(Boolean) : null;
  const standards = files.length
    ? found.standards.filter((s) => files.some((f) => appliesTo(s, layersOf(f))))
    : found.standards;
  if (flag('--json')) {
    out(
      JSON.stringify(
        {
          file: found.file,
          exists: found.exists,
          version: found.version,
          ...(files.length ? { for: files } : {}),
          standards,
          waivers,
          problems: found.problems,
          ...(fetched ? { provider: fetched } : {}),
        },
        null,
        2,
      ),
    );
    if (found.problems.length) process.exit(1);
    return;
  }
  if (!found.exists && !found.standards.length)
    return out(
      `This project has no standards yet: ${found.file} doesn't exist. /code-kit:init suggests them from the specs or the code, and the person approves each.`,
    );
  if (fetched)
    out(`The organisation's standards weren't refreshed (${fetched}); using the last ones read.`);
  const inherited = found.standards.filter((s) => s.origin !== 'own').length;
  out(
    `${found.standards.length} standard${found.standards.length === 1 ? '' : 's'} apply${files.length ? `; ${standards.length} to ${files.join(', ')}` : ''}: ${found.standards.length - inherited} from ${found.file}${inherited ? `, ${inherited} from the organisation${found.version ? ` (version ${found.version})` : ''}` : ''}.`,
  );
  for (const s of standards) {
    const rule = s.applied === 'enforced' && s.enforcedBy ? ` · enforced by ${s.enforcedBy}` : '';
    const where = s.layers?.length ? ` · ${s.layers.join(', ')}` : '';
    const origin = s.origin === 'own' ? '' : ` · ${s.origin}`;
    out(`  ${standardLine({ ...s, origin: 'own', waiver: null })}${where}${rule}${origin}`);
    if (s.waiver)
      out(
        `    waived${s.waiver.paths?.length ? ` for ${s.waiver.paths.join(', ')}` : ''}${s.waiver.expires ? ` until ${s.waiver.expires}` : ''}${s.waiver.approvedBy ? `, approved by ${s.waiver.approvedBy}` : ''}${s.waiver.reason ? `: ${s.waiver.reason}` : ''}`,
      );
  }
  if (!found.problems.length) return;
  out(`\nProblems:`);
  for (const p of found.problems) out(`  ${p}`);
  process.exit(1);
}

/**
 * HAND-12: the approved designs a story's screens are built from: its own entries and its design
 * stories' (designsFor), and every registered screen its branch changes, which verify and the merge
 * queue ask the review's evidence for whichever design story the entry names.
 */
function storyDesigns(root, config, entries, storyId, stories) {
  const own = designsFor(entries, storyId, stories);
  const story = stories.find((s) => s.id.toLowerCase() === String(storyId).toLowerCase());
  const branch = story ? `${story.lane}/${story.id.toLowerCase()}` : storyId;
  const base = config.branches.protected[0];
  const diff = spawnSync('git', ['-C', root, 'diff', '--name-only', `${base}...${branch}`], {
    encoding: 'utf8',
  });
  const changed = new Set(diff.status === 0 ? diff.stdout.split('\n').filter(Boolean) : []);
  return [...own, ...entries.filter((e) => changed.has(e.file) && !own.includes(e))];
}

/**
 * HAND-3, HAND-5: the approved designs, from the design register. `designs <story>` gives the designs a
 * story's screens are built from (its own entries and its design stories'), each state's files and
 * viewport, for the lane's brief; `designs` lists every entry and what's wrong with it.
 */
function designsCommand() {
  const { config } = load();
  const root = resolve('.');
  if (!config.designGate) die('The project has no design gate (designGate in the config).');
  const { entries, error } = readRegister(root, config);
  if (error) die(error);
  if (rest[0] === 'evidence') return designEvidence(root, config, entries);
  if (rest[0] === 'moved') return designsMoved(root, config, entries);
  const story = rest[0];
  const stories = config.docs?.plan ? readStories(root, config.docs.plan) : [];
  const shown = (story ? storyDesigns(root, config, entries, story, stories) : entries).map(
    (e) => ({
      ...e,
      handedOver: handedOver(e),
      problems: entryProblems(root, e, config.docs?.specs),
    }),
  );
  if (flag('--json')) return out(JSON.stringify(shown, null, 2));
  if (!shown.length)
    return out(
      story ? `No approved design is for ${story}'s screens.` : 'No approved designs yet.',
    );
  for (const e of shown) {
    out(
      `${e.file}: ${e.screen ?? '(no screen name)'}, approved ${e.approved ?? '?'} in ${e.story}`,
    );
    if (!e.handedOver)
      out(`  only in ${toolOf(e)}: hand it over with /code-kit:design --hand-over`);
    for (const st of e.states ?? [])
      out(
        `  ${st.name ?? '(unnamed)'} (${st.viewport ?? 'no viewport'}): ${[st.image, st.code].filter(Boolean).join(', ') || 'no files'}${st.why ? ` (no code: ${st.why})` : ''}`,
      );
    if (e.tokens) out(`  tokens: ${e.tokens}`);
    for (const p of e.handedOver ? e.problems : []) out(`  ✗ ${p}`);
  }
}

/**
 * HAND-13: `designs moved`: each register entry whose screen this branch moved is given the screen's
 * new path, and nothing else of the register changes, so the approved design stays with its screen.
 */
function designsMoved(root, config, entries) {
  if (rest.length > 1) die('Usage: code-kit designs moved [--base ref]');
  const register = config.designGate.register;
  const stranded = strandedEntries(entries, movedOnBranch(root, findBase(config, false)).to);
  if (!stranded.length)
    return out(
      'No approved design is under a path this branch moved a screen from. A move counts once git has it: the file itself moved (`git mv`, or deleted and added with most of its content), not written anew.',
    );
  const file = join(root, register);
  const quoted = (v) => JSON.stringify(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // The entries' `file` only, where it stands in the text, so the register reads as it did otherwise.
  let text = readFileSync(file, 'utf8');
  for (const { entry, to } of stranded)
    text = text.replace(
      new RegExp(`("file"\\s*:\\s*)${quoted(entry.file)}`, 'g'),
      (_, key) => `${key}${JSON.stringify(to)}`,
    );
  // Written another way (an escape this doesn't write): the register as JSON, each entry re-keyed.
  const went = new Map(stranded.map(({ entry, to }) => [entry.file, to]));
  const raw = JSON.parse(text);
  if (raw.screens.some((e) => went.has(e?.file))) {
    raw.screens = raw.screens.map((e) =>
      went.has(e?.file) ? { ...e, file: went.get(e.file) } : e,
    );
    text = `${JSON.stringify(raw, null, 2)}\n`;
  }
  writeFileSync(file, text);
  out(
    `${register} follows ${stranded.length} moved screen${stranded.length === 1 ? '' : 's'}: ${stranded.map(({ entry, to }) => `${entry.file} → ${to}`).join(', ')}. Commit it with the move; a register that only follows a move is anyone's to commit.`,
  );
}

/**
 * HAND-7: `designs evidence <story> <screen> <state> <screenshot.png>`: the review's screenshot of a
 * built state, taken at its design's viewport and set beside the design's PNG, recorded for the story's
 * branch at its current commit. verify, and so the merge queue, report each approved state of the
 * screens a branch builds that has none.
 */
function designEvidence(root, config, entries) {
  const [, storyArg, screenArg, stateArg, png] = rest;
  if (!storyArg || !screenArg || !stateArg || !png)
    die(
      'Usage: code-kit designs evidence <story> <screen file or name> <state> <screenshot.png>, after setting the screenshot of the built state beside its design.',
    );
  const stories = config.docs?.plan ? readStories(root, config.docs.plan) : [];
  const story = stories.find((s) => s.id.toLowerCase() === storyArg.toLowerCase());
  const branch = story ? `${story.lane}/${story.id.toLowerCase()}` : storyArg;
  const sha =
    spawnSync('git', ['-C', root, 'rev-parse', '--verify', '--quiet', `${branch}^{commit}`], {
      encoding: 'utf8',
    }).stdout?.trim() ?? '';
  if (!sha)
    die(
      `${storyArg} has no branch here (${branch}): name the story whose branch you reviewed, or its branch.`,
    );
  const designs = (story ? storyDesigns(root, config, entries, story.id, stories) : entries).filter(
    handedOver,
  );
  const key = (v) =>
    String(v ?? '')
      .trim()
      .toLowerCase();
  const byFile = designs.filter((e) => e.file === screenArg);
  const matching = byFile.length ? byFile : designs.filter((e) => key(e.screen) === key(screenArg));
  if (!matching.length)
    die(
      `${screenArg} isn't a screen with an approved design ${story ? `for ${story.id}` : 'in the register'}. \`code-kit designs${story ? ` ${story.id}` : ''}\` lists them; name its file or its screen.`,
    );
  if (matching.length > 1)
    die(
      `${screenArg} names more than one screen file (${matching.map((e) => e.file).join(', ')}): name the file the screenshot is of.`,
    );
  const [entry] = matching;
  const state = entry.states.find((st) => key(st?.name) === key(stateArg));
  if (!state)
    die(
      `${entry.screen ?? entry.file} has no approved ${stateArg} state; its states are ${entry.states.map((st) => st.name).join(', ')}.`,
    );
  let bytes;
  try {
    bytes = readFileSync(resolve(png));
  } catch {
    die(`${png} isn't there: take the screenshot of the built state first.`);
  }
  const size = pngSize(bytes);
  if (!size) die(`${png} isn't a PNG: save the screenshot as a PNG.`);
  if (!atViewport(size, state.viewport))
    die(
      `${png} is ${size.width}x${size.height}, not taken at the design's viewport (${state.viewport}, at 1x to 4x): take it again at ${state.viewport}, so it can be set beside ${state.image}.`,
    );
  const slug = (v) => String(v).replace(/[^\w.-]+/g, '_');
  const kept = posix.join(slug(branch), slug(entry.file), `${slug(state.name)}.png`);
  const dir = evidenceDir(root);
  mkdirSync(join(dir, posix.dirname(kept)), { recursive: true });
  writeFileSync(join(dir, kept), bytes);
  const image = posix.join(statePath(root, 'reviews'), kept);
  recordEvidence(root, {
    branch,
    sha,
    story: story?.id ?? null,
    file: entry.file,
    screen: entry.screen ?? null,
    state: state.name,
    design: state.image,
    image,
    sha256: sha256Of(dir, kept),
    viewport: state.viewport ?? null,
    size: `${size.width}x${size.height}`,
  });
  out(
    `Recorded: ${entry.screen ?? entry.file}'s ${state.name} state on ${branch} at ${sha.slice(0, 7)}, beside ${state.image} (kept as ${image}).`,
  );
}

/**
 * PROM-1 to PROM-3: module code that belongs in core. `promote` lists the candidates; `promote scan`
 * looks for them (with --branch, in what the branch changes against the base: a review's findings);
 * `promote --story ST-n` lists what other streams' specs already require that the story's repeat;
 * `promote accept|reject` is the platform lead's decision.
 */
function promoteCommand() {
  const { config } = load();
  const root = resolve('.');
  const [sub, id] = rest;
  const stories = config.docs?.plan ? readStories(root, config.docs.plan) : [];
  const done = new Set(stories.filter((st) => st.status === 'done').map((st) => st.id));
  if (!hasStreams(config) && sub !== undefined)
    die("This project isn't built as streams, so there's no core to promote code into.");
  if (sub === 'scan') {
    const base = branchName ? findBase(config, false) : null;
    const files = branchName
      ? execFileSync('git', ['-C', root, 'diff', '--name-only', `${base}...${branchName}`], {
          encoding: 'utf8',
        })
          .split('\n')
          .filter(Boolean)
      : null;
    // A review reads the branch as it's committed; its clones of another stream are candidates.
    const r = scanForPromotions(root, config, { files, ref: branchName ?? null });
    if (flag('--json')) return out(JSON.stringify(r, null, 2));
    if (flag('--quiet')) return;
    if (branchName) {
      const mine = r.clones.map(cloneCandidate);
      if (!mine.length)
        return out(`${branchName} repeats no other stream's code, and no core code.`);
      for (const c of mine)
        out(
          c.signal === 'core-clone'
            ? `${c.what}: use core's.`
            : `${c.what}: proposed for core (code-kit promote).`,
        );
      return;
    }
    return out(
      r.raised.length
        ? `${r.raised.length} candidate${r.raised.length === 1 ? '' : 's'} for core raised or added to: ${r.raised.map((c) => c.id).join(', ')}.`
        : 'Nothing new for core.',
    );
  }
  if (sub === 'accept' || sub === 'reject') {
    const me = callerSession ? readSession(root, callerSession) : null;
    const platform = platformOf(config);
    const candidate = promotions(root).find((x) => x.id === id);
    const owner = candidate ? decidedFor(config, candidate) : null;
    if (me?.stream && owner && me.stream !== owner)
      die(`${id} is the ${owner} lead's to decide${platform ? ': the platform owns core' : ''}.`);
    const r = decidePromotion(root, id, {
      how: sub === 'accept' ? 'promoted' : 'rejected',
      story: storyGiven?.toUpperCase() ?? null,
      reason: reason ?? null,
      by: callerSession,
    });
    if (!r.ok) die(r.why);
    return out(
      sub === 'accept'
        ? `Promoted ${id}: ${r.promotion.decided.story} moves it into core and switches each stream to it; it closes when that story merges.`
        : `Rejected ${id}: ${reason.trim()}. It isn't proposed again until its evidence changes.`,
    );
  }
  if (sub !== undefined)
    die(
      'code-kit promote [--json] [--story ST-n] | promote scan [--branch b] [--json|--quiet] | promote accept <id> --story ST-n | promote reject <id> --reason "…"',
    );
  if (storyGiven) {
    const story = stories.find((st) => st.id.toUpperCase() === storyGiven.toUpperCase());
    if (!story) die(`${config.docs?.plan ?? 'The plan'} has no story ${storyGiven}.`);
    const found = config.docs?.specs
      ? repeatedRequirements(config, readRequirements(root, config.docs.specs), story)
      : [];
    for (const m of found)
      raise(root, {
        key: `requirement:${[m.requirement, m.matches].sort().join('|')}`,
        signal: 'requirement',
        what: `${story.id}'s ${m.requirement} repeats ${m.stream}'s ${m.matches} (${m.title})`,
        where: [m.file],
        streams: [...new Set([m.stream, streamOfLane(config, story.lane)].filter(Boolean))],
        evidence: `${Math.round(m.score * 100)}% alike`,
      });
    if (flag('--json')) return out(JSON.stringify(found, null, 2));
    if (!found.length) return out(`No other stream's spec requires what ${story.id} does.`);
    for (const m of found)
      out(
        `${m.requirement} repeats ${m.stream}'s ${m.matches} (${m.title}, ${m.file}): build it once, in core, or reuse ${m.stream}'s through the platform.`,
      );
    return;
  }
  const all = promotions(root).map((c) => ({
    ...c,
    state: c.state === 'promoted' && done.has(c.decided?.story) ? 'done' : c.state,
    decides: decidedFor(config, c),
  }));
  if (flag('--json')) return out(JSON.stringify(all, null, 2));
  const open = all.filter((c) => c.state === 'open');
  if (!all.length) return out('No candidates for core.');
  out(
    open.length
      ? `${open.length} candidate${open.length === 1 ? '' : 's'} for core:`
      : 'No open candidates for core.',
  );
  for (const c of open)
    out(
      `  ${c.id} (${c.kind}, ${c.streams.join(' and ')}; the ${c.decides} lead decides): ${c.what}`,
    );
  for (const c of all.filter((x) => x.state !== 'open').slice(-10))
    out(
      `  ${c.id} ${c.state}${c.decided?.story ? ` as ${c.decided.story}` : ''}${c.decided?.reason ? `: ${c.decided.reason}` : ''}`,
    );
}

/**
 * STRM-1: the project's streams: each one's lanes, plan, lead session and what its lanes are running; the
 * core lanes the streams share, and the stream that owns core.
 */
function streamsCommand() {
  const { config } = load();
  const root = resolve('.');
  const all = streamsOf(config);
  const claims = laneClaims(root);
  // STRM-10: what the mod scopes a stream lead's views to: each stream's stories and requirements, the
  // stories core holds, and what it asks of core or has to decide for it.
  const stories = config.docs?.plan ? readStories(root, config.docs.plan) : [];
  const requirements = config.docs?.specs ? readRequirements(root, config.docs.specs) : [];
  const held = heldByCore(
    root,
    stories.map((s) => ({ id: s.id, state: s.status })),
  );
  const asks = coreRequests(root).filter((r) => r.state === 'open');
  const candidates = promotions(root).filter((c) => c.state === 'open');
  const me = callerSession ? readSession(root, callerSession) : null;
  const rows = all.map((st) => {
    const lead = leadSession(root, Date.now(), st.name);
    const own = stories.filter((s) => streamOfStory(config, s) === st.name);
    const cited = new Set(own.flatMap((s) => s.requirements));
    return {
      ...st,
      lead: lead
        ? { session: lead.id, member: memberOf(lead), own: lead.stream === st.name }
        : null,
      running: claims
        .filter((c) => st.lanes.includes(c.lane))
        .map((c) => ({ lane: c.lane, story: c.story })),
      stories: own.map((s) => s.id),
      requirements: requirements
        .filter((r) => cited.has(r.id) || (st.specs.length && matchesAny(r.file, st.specs)))
        .map((r) => r.id),
      held: own.filter((s) => held.has(s.id)).map((s) => ({ story: s.id, why: held.get(s.id) })),
      asks: asks.filter((r) => r.stream === st.name).map((r) => r.id),
      toDecide: [
        ...(st.platform ? asks.map((r) => r.id) : []),
        ...candidates.filter((c) => decidedFor(config, c) === st.name).map((c) => c.id),
      ],
    };
  });
  const shared = sharedLanes(config).map((lane) => ({
    lane,
    running: claims.find((c) => c.lane === lane)?.story ?? null,
    turn: lastTurn(root, lane),
  }));
  // The streams this session leads, or, a working session's, the one it works in.
  const mine = rows
    .filter((r) => (callerSession && r.lead?.session === callerSession) || r.name === me?.stream)
    .map((r) => r.name);
  if (flag('--json')) return out(JSON.stringify({ streams: rows, shared, mine }, null, 2));
  if (!all.length)
    return out(
      "This project isn't built as streams: one lead runs every lane. docs/specs/31-streams-and-platform.md says how to add them.",
    );
  for (const r of rows) {
    out(
      `${r.name}${r.platform ? ' (platform: owns core)' : ''}: ${r.lanes.join(', ') || 'no lanes'}; plan ${r.plan}`,
    );
    out(
      `  lead: ${r.lead ? `${r.lead.member}${r.lead.own ? '' : ', leading with no stream of its own'}` : 'none now (/code-kit:lead ' + r.name + ' in a session)'}`,
    );
    for (const x of r.running) out(`  ${x.lane}: ${x.story ?? 'a story'}`);
  }
  if (shared.length)
    out(
      `core, shared in turns: ${shared.map((x) => `${x.lane}${x.running ? ` (${x.running})` : ''}`).join(', ')}`,
    );
}

/**
 * STRM-7: change requests to core. With a platform stream, a stream's lead asks for what its story needs
 * from core (`core ask`), the story waits, and the platform's lead accepts it with the story that builds
 * it, or declines it with why.
 */
function coreCommand() {
  const { config } = load();
  const root = resolve('.');
  const [sub, id] = rest;
  const platform = platformOf(config);
  const me = callerSession ? readSession(root, callerSession) : null;
  if (sub === 'ask') {
    const what = rest.slice(1).join(' ').trim();
    if (!platform)
      die(
        hasStreams(config)
          ? "Nothing was asked: there's no platform stream, so core's lanes are the streams' own, shared in turns. Plan the change as a story on a core lane in your stream's plan."
          : "Nothing was asked: this project isn't built as streams, so core is the lead's.",
      );
    if (!storyGiven)
      die('Name the story that needs it, with --story ST-n: it waits on the decision.');
    if (me?.stream === platform.name)
      die('This session leads the platform: core is yours to change.');
    const r = askCore(root, {
      stream: me?.stream ?? null,
      session: callerSession,
      story: storyGiven.toUpperCase(),
      what,
      why: whyGiven ?? null,
    });
    if (!r.ok) die(r.why);
    const lead = leadSession(root, Date.now(), platform.name);
    return out(
      r.existed
        ? `${r.request.id} already asks this; ${r.request.story} waits on it.`
        : `Asked ${r.request.id} of the platform${lead ? ` (${memberOf(lead)})` : ' (no session leads it now: it waits for one)'}. ${r.request.story} waits on its decision; carry on with other stories.`,
    );
  }
  if (sub === 'accept' || sub === 'decline') {
    if (!platform) die("There's no platform stream to decide change requests to core.");
    if (me && me.stream && me.stream !== platform.name)
      die(
        `${id ?? 'A change request'} is the platform's to decide, in the ${platform.name} lead's session.`,
      );
    const r = decideCore(root, id, {
      how: sub === 'accept' ? 'accepted' : 'declined',
      story: storyGiven?.toUpperCase() ?? null,
      reason: reason ?? null,
      by: callerSession,
    });
    if (!r.ok) die(r.why);
    return out(
      sub === 'accept'
        ? `Accepted ${id}: ${r.request.decided.story} builds it, and ${r.request.story} waits for that story.`
        : `Declined ${id}: ${reason.trim()}. ${r.request.story} no longer waits on it.`,
    );
  }
  if (sub !== undefined)
    die(
      'code-kit core [--json] | core ask "<what>" --story ST-n [--why "…"] | core accept <id> --story ST-n | core decline <id> --reason "…"',
    );
  const all = coreRequests(root);
  if (flag('--json')) return out(JSON.stringify(all, null, 2));
  const open = all.filter((r) => r.state === 'open');
  if (!all.length) return out('No change requests to core.');
  for (const r of open)
    out(
      `${r.id} (${r.stream ?? 'a lead'}, for ${r.story}): ${r.what}${r.why ? `, because ${r.why}` : ''}`,
    );
  for (const r of all.filter((x) => x.state !== 'open').slice(-10))
    out(
      `${r.id} ${r.state}${r.decided.story ? ` as ${r.decided.story}` : ''}${r.decided.reason ? `: ${r.decided.reason}` : ''} (${r.what})`,
    );
}

/**
 * The line the person types at their terminal, waited for. It's read from the terminal opened afresh:
 * Node leaves its own standard input non-blocking, where a read with nothing typed yet fails at once
 * (EAGAIN) in place of waiting. Where the terminal can't be opened by name, standard input is read, and
 * tried again until there's a line.
 */
function typedLine() {
  let fd = 0;
  let own = false;
  try {
    fd = openSync('/dev/tty', 'r');
    own = true;
  } catch {
    fd = 0;
  }
  const line = Buffer.alloc(256);
  const pause = new Int32Array(new SharedArrayBuffer(4));
  try {
    for (;;) {
      try {
        return line.toString('utf8', 0, readSync(fd, line, 0, line.length, null));
      } catch (e) {
        if (e.code !== 'EAGAIN') return '';
        Atomics.wait(pause, 0, 0, 100);
      }
    }
  } finally {
    if (own) closeSync(fd);
  }
}

/**
 * The config the cloud commands read. A machine can be made for a repository whose config names no
 * platform, or that has no config yet (CLOUD-13): the workflow that makes it names the platform with
 * `--platform`, and on the machine its own marker does.
 */
function cloudConfig(root) {
  const marker = readMarker(root);
  const named = platformGiven ?? (marker?.here ? marker.adapter : null);
  const withPlatform = (raw) => {
    const said = machineAdapterOf({ [named]: {} });
    if (said?.problem) die(said.problem);
    return effectiveConfig({ ...raw, cloud: { [named]: {} } }, '.');
  };
  if (!existsSync(sourcePath(file))) {
    if (!named && location.layout === 'none' && !option('--config'))
      die(
        'No ' +
          LAYOUTS.new.config +
          ' or ' +
          LAYOUTS.old.config +
          '. Set up the project or give --platform.',
      );
    if (!named) return load().config;
    return withPlatform({ version: 1, lead: { paths: [] }, lanes: {} });
  }
  const { raw, config } = load();
  if (!named || raw.cloud === undefined) return named ? withPlatform(raw) : config;
  if (platformGiven && !(platformGiven in raw.cloud))
    die(
      `\`--platform ${platformGiven}\` isn't the platform ${file} names in its "cloud". A project's work runs on one.`,
    );
  return config;
}

/** CLOUD-15: the machine workflow, printed, or with `--write` put where a repository keeps it. */
function cloudWorkflow(config) {
  const cloud = cloudOf(config);
  if (!cloud)
    die(
      `Which platform's workflow? Name one in ${file}, such as "cloud": { "sprites": {} }, or here: code-kit cloud workflow --platform sprites`,
    );
  const text = machineWorkflow(cloud.adapter);
  if (!text)
    die(`${cloud.adapter.label} has no machine workflow: its machines are made from a computer.`);
  if (!flag('--write')) return process.stdout.write(text);
  const had = existsSync(resolve(WORKFLOW_FILE)) ? read(WORKFLOW_FILE) : null;
  if (had === text) return out(`${WORKFLOW_FILE} is code-kit's already.`);
  mkdirSync(dirname(resolve(WORKFLOW_FILE)), { recursive: true });
  writeFileSync(resolve(WORKFLOW_FILE), text);
  out(
    `${had === null ? 'Wrote' : 'Brought up to date'} ${WORKFLOW_FILE}. Commit it to the default branch, add the ${cloud.adapter.workflow.secret} secret to the repository (Settings, Secrets and variables, Actions), then make the machine from the Actions tab, or: gh workflow run code-kit-machine.yml -f act=up`,
  );
}

/**
 * Spec 32: the project's work on a cloud machine the person owns. `cloud` says where the work is and what
 * the machine is doing; `up` makes the machine ready, `signin` and `console` join the person's terminal
 * to it, `open` is the lead's session there, `stop` ends it so the machine sleeps, and `down` brings the
 * project home. `here`, `watch`, `page` (which makes the page its terminal serves), `gate` (what serves
 * that terminal) and `join` (what it runs) run on the machine itself.
 */
async function cloudCommand() {
  const root = resolve('.');
  const [sub, ...more] = rest;
  // The machine makes its terminal's page before it's marked as the project's, and needs no config for it,
  // nor does the gate in front of its terminal, which serves what `up` left it.
  const config = ['page', 'gate'].includes(sub) ? null : cloudConfig(root);
  // CLOUD-13: run by a workflow, with nobody to ask and a checkout that's thrown away afterwards.
  const unattended = flag('--unattended');
  if (unattended && process.env.CLAUDECODE)
    die(
      "`--unattended` is for the machine workflow, where nobody is there to ask and what it removes was the person's own choice. In a session, run the command without it.",
    );
  if (
    stageGiven !== undefined &&
    !(sub === 'up' && unattended && ['machine', 'clone'].includes(stageGiven))
  )
    die('`--stage machine` and `--stage clone` go with `cloud up --unattended`: each stops there.');
  // CLOUD-16: the hosted team provider that asked for the machine, as the workflow passes it on. A run
  // nobody asked through passes nothing.
  let provider = null;
  if (providerGiven !== undefined && !(sub === 'up' && unattended))
    die(
      '`--provider` goes with `cloud up --unattended`: the machine workflow passes on who asked.',
    );
  if (providerGiven) {
    const [, key, address] = providerGiven.match(/^([a-z][\w-]*)=(\S+)$/) ?? [];
    const named = key ? providerAdapterOf({ [key]: address }) : null;
    if (!named?.adapter?.machine || named.problem || !address.startsWith('https://'))
      die(
        `\`--provider ${providerGiven}\` isn't a hosted team provider this code-kit pairs a machine with. It's given as name=address, the address an https one. Nothing was done: take the input out of the run, or start it from the provider.`,
      );
    provider = { [key]: named.url };
  }
  const terminal = Boolean(process.stdin.isTTY && process.stdout.isTTY) && !process.env.CLAUDECODE;
  const io = {
    say: out,
    terminal,
    // A yes or no from the person at their terminal; null where there's none to ask in.
    ask(question) {
      if (!terminal) return null;
      process.stdout.write(`${question} [y/N] `);
      return /^y(es)?$/i.test(typedLine().trim());
    },
    local: (cmd) => spawnSync(cmd, { shell: true, stdio: 'inherit' }).status ?? 1,
  };
  const gb = (bytes) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  try {
    if (more.length) usage();
    if (sub === 'here') return out(JSON.stringify(hereState(root, config), null, 2));
    if (sub === 'watch') {
      const ended = await watch(root, config, { once: flag('--once') });
      return out(ended.ended ? `The lead's session ${ended.why}.` : `Watching: ${ended.why}.`);
    }
    if (sub === 'page') return process.exit(cloudPage(root));
    if (sub === 'gate') return gateTerminal(root);
    if (sub === 'join')
      return process.exit(
        cloudJoin(root, io, { attach: !flag('--detached'), visit: flag('--visit') }),
      );
    if (sub === 'up')
      return cloudUp(root, config, io, { unattended, stage: stageGiven ?? null, provider });
    if (sub === 'workflow') return cloudWorkflow(config);
    if (sub === 'signin') return process.exit(cloudSignin(root, config, io));
    if (sub === 'console') return process.exit(cloudConsole(root, config));
    if (sub === 'open') return process.exit(cloudOpen(root, config, io, { unattended }));
    if (sub === 'stop') return cloudStop(root, config, io, { unattended });
    if (sub === 'down')
      return cloudDown(root, config, io, { discard: flag('--discard'), unattended });
    if (sub !== undefined) usage();
    const status = cloudStatus(root, config);
    if (flag('--json')) return out(JSON.stringify(status, null, 2));
    if (!status.platform)
      return out(
        `This project names no cloud platform, so its work runs on this computer. To move it to a machine of your own, name one in ${file}, such as "cloud": { "sprites": {} }, then: code-kit cloud up`,
      );
    if (status.here)
      return out(`This is the project on its machine (${status.name}, ${status.platform}).`);
    if (!status.reachable)
      return die(
        `${status.platform} didn't answer, so ${status.name} can't be read: ${status.why}`,
      );
    if (!status.up)
      return out(
        status.exists
          ? `The project's work is on this computer. ${status.name} exists on ${status.platform}, from an earlier move or another computer: code-kit cloud up carries on with it.`
          : `The project's work is on this computer. Move it to a machine of your own on ${status.platform}: code-kit cloud up`,
      );
    out(
      `The project's work is on ${status.name} (${status.platform}), since ${String(status.since).slice(0, 10)}.`,
    );
    if (!status.exists)
      return out(
        `That machine isn't there any more. Bring the project home (code-kit cloud down), then make another if you want one (code-kit cloud up).`,
      );
    const s = status.state;
    if (s.problem)
      return die(`The machine didn't report: ${s.problem}. code-kit cloud up puts it right.`);
    if (status.terminal) out(`  Its terminal, in a browser: ${status.terminal}`);
    out(
      s.claude.signedIn
        ? `  Claude: signed in${s.claude.account ? ` (${s.claude.account})` : ''}${s.claude.ends ? `, until ${s.claude.ends.slice(0, 10)}` : ''}`
        : '  Claude: not signed in. The person signs in: code-kit cloud signin',
    );
    out(
      s.github.login
        ? `  GitHub: ${s.github.login}${s.github.scopes.length ? `, with a token for ${s.github.scopes.join(', ')}${s.github.scopes.includes('repo') ? ' (every repository that account has)' : ''}` : ''}`
        : '  GitHub: not signed in: code-kit cloud up',
    );
    if (s.apiKey)
      out(
        '  An ANTHROPIC_API_KEY is set there: Claude Code bills it in place of the subscription.',
      );
    const ours = s.sessions.map(
      (x) => `${x.name} since ${x.since.slice(0, 16).replace('T', ' ')} UTC`,
    );
    const theirs = status.sessions.map((x) => `${x.command} (${x.started})`);
    out(
      ours.length || theirs.length
        ? `  Open on it: ${[...ours, ...theirs].join('; ')}. It stays awake, and bills, while anything is open.`
        : "  Nothing is open on it: it sleeps, and bills its disk only. Open the lead's session: code-kit cloud open",
    );
    if (s.activity?.asking && ours.length)
      out(
        `  The lead's session waits on your answer to a question. Unanswered for ${cloudOf(config)?.idleMinutes ?? 30} minutes, it's ended so the machine sleeps, and the next open asks it again.`,
      );
    if (s.ended && !ours.length)
      out(
        `  The last session there ${s.ended.why} (${String(s.ended.at).slice(0, 16).replace('T', ' ')} UTC).`,
      );
    if (s.wait)
      out(
        s.wait.for === 'limit'
          ? `  Claude's usage limit stopped the work there. It resets at ${s.wait.until.slice(0, 16).replace('T', ' ')} UTC.`
          : `  ${s.wait.story} is held until ${s.wait.until.slice(0, 16).replace('T', ' ')} UTC.`,
      );
    for (const r of s.running) out(`  Working: ${r.story ?? 'a story'} in the ${r.lane} lane`);
    if (s.merging) out('  The queue is merging.');
    if (s.awake)
      out(
        `  Awake: ${(s.awake.seconds / 3600).toFixed(1)} hours this month, counted since ${s.awake.since.slice(0, 10)}`,
      );
    out(
      `  Load ${s.load} on ${s.cores} cores; memory ${gb(s.memory.total - s.memory.free)} of ${gb(s.memory.total)}${s.disk ? `; disk ${gb(s.disk.used)} of ${gb(s.disk.size)}` : ''}`,
    );
    out(
      `  code-kit ${s.version} there, ${status.version} here${s.version !== status.version ? ': code-kit cloud up brings it level' : ''}`,
    );
    const held = heldThere({ notOnRemote: s.notOnRemote });
    out(
      held.length
        ? `  Not on the remote yet:\n${held.map((h) => `    ${h}`).join('\n')}`
        : '  Everything there is on the remote.',
    );
  } catch (e) {
    if (e instanceof Stop) die(e.message);
    throw e;
  }
}

// The skill drafts and reviews the rules. Activation is the only step that makes them live.
function initialise() {
  if (resolve('.') !== location.root) die('Run code-kit init in the main checkout.');
  const paths = location.layout === 'old' ? LAYOUTS.old : LAYOUTS.new;
  if (flag('--dry-run')) {
    const selected = option('--config') ?? (existsSync(paths.draft) ? paths.draft : paths.config);
    const config = option('--config') || existsSync(selected) ? load(selected).config : null;
    const base =
      config?.branches.protected[0] ??
      (spawnSync('git', ['symbolic-ref', '--short', 'HEAD'], { encoding: 'utf8' }).stdout?.trim() ||
        'main');
    const files = existsSync('.git') ? tracked() : [];
    const plan = validationPlan(location.root, config, files, base);
    plan.file = config ? selected : null;
    plan.baseMode = committedConfig('.', base, paths.config).config?.product?.mode ?? 'off';
    return out(
      flag('--json')
        ? JSON.stringify(plan, null, 2)
        : 'Preview of ' +
            (plan.file ?? 'a new configuration') +
            '. Protected base mode is ' +
            plan.baseMode +
            '.\n' +
            validationPlanText(plan),
    );
  }
  if (paths === LAYOUTS.new) maintain(location.root);
  const draft = paths.draft;
  if (existsSync(draft)) {
    if (!lstatSync(draft).isFile()) die('The draft must be a plain file.');
    const reviewed = load(draft);
    if (paths === LAYOUTS.new)
      instructionsState(location.root, reviewed.config, { restore: true, tools: true });
    if (paths === LAYOUTS.new) activateDraft(location.root, callerSession);
    else renameSync(draft, paths.config);
  } else if (!existsSync(paths.config)) die('Prepare ' + draft + ' with /code-kit:init first.');
  const { config } = load(paths.config);
  const changed = writeInstructions(location.root, config, { restore: true });
  out('Using ' + paths.config + '. Updated ' + (changed.join(', ') || 'no instructions') + '.');
  out(
    'Epic validation is ' +
      (config.product?.mode ?? 'off') +
      '. Run code-kit init --dry-run to inspect story checks, broad suites and proof gaps.',
  );
}

function saveReport() {
  load();
  const branch = currentBranch('.');
  if (!branch || branch === 'HEAD' || !['report', 'spec-check'].includes(rest[0]))
    die(
      'On a story branch run code-kit save-report spec-check or code-kit save-report report with Markdown on stdin.',
    );
  const rel = (rest[0] === 'report' ? reportFile : specCheckFile)('.', branch);
  const body = readFileSync(0, 'utf8');
  if (!body.trim() || (rest[0] === 'spec-check' && !/\|\s*Requirement\s*\|/i.test(body)))
    die('Supply the full report. A spec-check needs a | Requirement | table.');
  const job = liveRun(location.root, process.cwd());
  if (job && job.session !== caller()) die('Only the active lane session can save its report.');
  const target = join(job ? job.cwd : location.root, rel);
  mkdirSync(dirname(target), { recursive: true });
  if (realpathSync(dirname(target)) !== dirname(target))
    die('Reports cannot be saved through a symbolic link.');
  const tmp = target + '.' + process.pid + '.tmp';
  writeFileSync(tmp, body, { flag: 'wx' });
  renameSync(tmp, target);
  out(target);
}
async function migrateCommand() {
  if (
    rest.length ||
    (storyGiven !== undefined && sessionId !== undefined) ||
    (flag('--apply') && flag('--dry-run')) ||
    Object.keys(given.options).some(
      (key) =>
        !['--session', '--story'].includes(key) &&
        given.options[key] !== undefined &&
        !Array.isArray(given.options[key]),
    )
  )
    die(
      'Use code-kit migrate [--paused | --story ST-n] [--json] for a preview. Add --apply to commit the migration.',
    );
  const { migrate } = await import('../hooks/lib/migrate.mjs');
  try {
    const result = migrate({
      root: location.root,
      session: storyGiven === undefined ? callerSession : caller(),
      story: storyGiven,
      version: codekitVersion(),
      apply: flag('--apply'),
      paused: flag('--paused'),
      writers: withsGiven,
    });
    if (flag('--json')) out(JSON.stringify(result, null, 2));
    else {
      out(result.message);
      for (const step of result.steps) out((step.done ? 'Done  ' : '      ') + step.description);
      for (const item of result.carry ?? []) out('Keep: ' + item);
      for (const finding of result.preflight ?? [])
        if (!finding.blocking) out('Review. ' + finding.message);
      for (const why of result.problems) out('Blocked. ' + why);
      if (result.commit) out('Committed ' + result.commit);
    }
    if (flag('--apply') && result.problems.length) process.exitCode = 1;
  } catch (e) {
    die(e.message);
  }
}
async function runCommand() {
  try {
    if (option('--config') || option('--session'))
      die('Use the active project and session to run a lane.');
    // A word that looks like an option is never part of the brief: routing given as text would
    // reach the worker as an instruction instead of choosing its model.
    const argv = process.argv.slice(2);
    const options = argv.includes('--') ? argv.slice(0, argv.indexOf('--')) : argv;
    const twice = given.strays.find((word) => OPTIONS.includes(word.split('=')[0]));
    if (twice) die(`Give ${twice.split('=')[0]} once.`);
    if (given.strays.length)
      die(
        `code-kit run doesn't take ${given.strays.join(' ')}. Choose the worker's model with --model <name>, and put the brief after --.`,
      );
    if (options.some((word) => word.split('=')[0] === '--provider'))
      die("code-kit run doesn't take --provider. Choose the worker's model with --model <name>.");
    if (options.includes('--model') && !modelGiven)
      die('Give --model a value, for example --model <name>, before --.');
    const result = await runLane({
      root: location.root,
      session: caller(),
      story: rest[0],
      tool: toolName,
      brief: rest.slice(1).join(' '),
      dryRun: flag('--dry-run'),
      route: { model: modelGiven ?? null },
    });
    out(flag('--json') ? JSON.stringify(result, null, 2) : result.message);
  } catch (e) {
    die(e.message);
  }
}
function leadCommand() {
  try {
    if (rest.length === 1 && rest[0] === 'step') {
      const data = leadStep(
        location.root,
        callerSession,
        toolName ?? readSession(location.root, callerSession)?.cycle?.tool,
      );
      return out(flag('--json') ? JSON.stringify(data, null, 2) : (data.prompt ?? data.why));
    }
    if (rest[0] === 'checkpoint') {
      if (sessionId || !caller()) die('Record a checkpoint from the active lead session.');
      const note = checkpoint(location.root, caller(), rest.slice(1).join(' '), storyGiven);
      return out(flag('--json') ? JSON.stringify(note) : 'Saved the lead checkpoint.');
    }
    if (rest.length || flag('--take'))
      die(
        'Use code-kit lead [--json] to read the handover. To switch, send code-kit lead as a message in the chosen session.',
      );
    const data = leadBrief(location.root, callerSession);
    out(flag('--json') ? JSON.stringify(data, null, 2) : leadText(data));
  } catch (e) {
    die(e.message);
  }
}
function skillCommand() {
  try {
    if (!rest.length)
      return out(flag('--json') ? JSON.stringify(skillNames()) : skillNames().join('\n'));
    if (rest.length !== (rest[0] === 'resource' ? 2 : 1))
      die('Usage: code-kit skill [name] [--tool <tool>] | skill resource <path>');
    const content =
      rest[0] === 'resource'
        ? skillResource(rest[1])
        : skillText(rest[0], toolName ?? readSession(location.root, callerSession)?.tool);
    out(flag('--json') ? JSON.stringify({ name: rest[0], content }) : content.trimEnd());
  } catch (e) {
    die(e.message);
  }
}
function impactCommand() {
  const { config } = load();
  if (!config.product) die('Set product.mode to preview and choose sources or map in the config.');
  let root = resolve('.');
  const from = findBase(config, false);
  let prior, selected;
  try {
    if (branchName) {
      if (!branchTip(branchName)) throw Error('Choose a local branch to inspect.');
      selected = freshCheckout(root, branchTip(branchName), {
        prefix: 'code-kit-branch-impact-',
        installsFrom: null,
      });
      root = selected.dir;
    }
    const model = productModel(root, config);
    const stories = storyGiven ? model.stories.filter((s) => s.id === storyGiven) : [];
    if (storyGiven && !stories.length) throw Error('Choose a story from ' + config.docs.plan + '.');
    const paths = flag('--for') ? rest : from ? changedPaths(root, from) : [];
    let previous = null;
    const target = from && configAt(from);
    if (target?.product && paths.length && !flag('--for')) {
      prior = freshCheckout(root, from, { prefix: 'code-kit-impact-', installsFrom: null });
      previous = { root: prior.dir, model: productModel(prior.dir, target) };
    }
    const report = impact(root, config, model, {
      paths,
      stories,
      previous,
      all: flag('--all') || (!paths.length && !stories.length),
    });
    if (flag('--json')) return out(JSON.stringify(report, null, 2));
    for (const p of report.proposals)
      out(
        p.feature + ' (' + p.owner + ') ' + p.outcome + ' ' + p.stories.map((s) => s.id).join(', '),
      );
    for (const o of report.obligations)
      out(
        '  ' +
          o.id +
          ' ' +
          o.expect +
          ' → ' +
          o.proof +
          ' (' +
          (o.check ?? o.reviewer ?? 'unbound') +
          ')',
      );
    for (const c of report.checks) out(c.phase + ' check ' + c.id);
    if (report.unmapped.length)
      out('Expanded to every feature for ' + report.unmapped.join(', ') + '.');
    if (report.drift.length) out('Changed definitions ' + report.drift.join(', ') + '.');
    for (const gap of report.gaps) out(gap);
  } catch (e) {
    process.stderr.write(e.message + '\n');
    process.exitCode = 1;
  } finally {
    prior?.remove();
    selected?.remove();
  }
}

function epicCommand() {
  const root = mainCheckout(resolve('.'));
  const [id] = rest;
  if (!id) die('Use code-kit epic <id> [--json] to read an integrated result.');
  const record = evidence(root, id);
  const { config } = load();
  const into = intoName ?? config.branches.protected[0];
  if (!record) {
    if (!config.product) die('Preview or adopt product contracts before planning an epic.');
    const { stories } = buildStatus('.', config, into, tracked());
    const planned = epicDecisions(root, config, stories, readQueue(root), into).find(
      (e) => e.id === id,
    );
    if (!planned) die('Choose an active Epic from ' + config.docs.plan + '.');
    if (flag('--json')) return out(JSON.stringify(planned, null, 2));
    out(id + ' ' + planned.action + '. ' + planned.reason);
    for (const o of planned.obligations)
      out(o.id + ' ' + o.proof + ' → ' + (o.check ?? o.reviewer ?? 'unbound'));
    for (const check of planned.checks) out(check.phase + ' check ' + check.id);
    return;
  }
  const view = validationView(record);
  const landed =
    branchTip(into) &&
    record.tips.every(
      (t) =>
        spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', t.commit, into]).status === 0,
    );
  if (landed && view.action === 'merge') {
    view.action = 'integrated';
    view.reason =
      'The protected base contains all reviewed commits. This record describes the validated candidate.';
  } else if (
    branchTip(into) !== record.base ||
    record.tips.some((t) => branchTip(t.branch) !== t.commit)
  ) {
    view.action = 'reassess';
    view.reason =
      'The base or a reviewed tip changed. Recalculate impact before relying on these results.';
  }
  if (flag('--json')) return out(JSON.stringify({ ...view, runs: record.runs }, null, 2));
  out(id + ' ' + view.coverage.passed + '/' + view.coverage.total + ' obligations. ' + view.reason);
  for (const r of view.results)
    out(r.check + ' ' + r.where + ' ' + r.outcome + ' ' + (r.reason ?? ''));
  for (const d of view.decisions) out(d.reviewer + ' ' + (d.signature ? 'accepted' : d.challenge));
  out(
    view.metrics.executions +
      ' executions, ' +
      view.metrics.reused +
      ' avoided, ' +
      view.metrics.executionMs +
      ' ms executing, ' +
      view.metrics.elapsedMs +
      ' ms elapsed.',
  );
}

const commands = {
  impact: impactCommand,
  epic: epicCommand,
  skill: skillCommand,
  lead: leadCommand,
  run: runCommand,
  hook: () => routeHook(rest[0], rest[1]),
  init: initialise,
  migrate: migrateCommand,
  'save-report': saveReport,
  check,
  designs: designsCommand,
  standards: standardsCommand,
  conform: conformCommand,
  worktrees: worktreesCommand,
  instructions: instructionsCommand,
  loop: loopCommand,
  approve: () => (rest.length ? approve(rest) : usage()),
  merge: () => (rest.length === 1 ? merge(rest[0]) : usage()),
  publish: () => (rest.length === 0 ? publish() : usage()),
  requests,
  stops,
  settings,
  lanes: lanesCommand,
  sessions: sessionsCommand,
  streams: streamsCommand,
  core: coreCommand,
  promote: promoteCommand,
  decisions: decisionsCommand,
  board: boardCommand,
  read: readCommand,
  task: taskCommand,
  hold: () => (rest.length === 1 ? hold(rest[0]) : usage()),
  defer: deferCommand,
  queue,
  team: teamCommand,
  intend: intendCommand,
  ask: askCommand,
  point: pointCommand,
  report: reportCommand,
  story: () => (rest.length === 1 ? story(rest[0]) : usage()),
  map: () => (rest.length === 1 ? mapCommand(rest[0]) : usage()),
  trail: trailCommand,
  journal: journalCommand,
  timeline,
  'sent-back': () => (rest.length === 1 ? sentBackCommand(rest[0]) : usage()),
  ci: ciCommand,
  cost: () => (rest.length === 0 ? costCommand() : usage()),
  health: () => (rest.length === 0 ? healthCommand() : usage()),
  cloud: cloudCommand,
  release: () => (rest.length === 1 ? releaseCommand(rest[0]) : usage()),
  replay: () => (rest.length === 1 ? replayCommand(rest[0]) : usage()),
  reconcile: () => (rest.length <= 1 ? reconcileCommand(rest[0]) : usage()),
  trace: () => (rest.length ? trace(rest) : usage()),
  adapters,
  next,
  verify,
  security,
  status,
  unowned,
  diff,
  baseline,
  graph,
  who: () => (rest.length ? who(rest) : whoAmI()),
};
function usage() {
  die(
    'Usage: code-kit board [--json] [--watch] [--stream <name>] | skill [name] [--tool <tool>] | skill resource <path> | lead [step] [--json] | lead checkpoint [--story ST-n] -- text | run ST-n --tool <tool> [--dry-run] | init [--dry-run [--config <file>] [--json]] | migrate [--paused | --story ST-n] [--with <evidence-test>] [--apply] [--json] | save-report spec-check|report | check | who <path>... | unowned | diff | baseline [--write] | graph [--depth N]\n' +
      '              | verify [--base ref] [--branch name] [--no-checks] | status [--base ref] [--json]\n' +
      '              | security [--base ref] [--branch name] [--json]\n' +
      '              | next [--base ref] [--json] | adapters | trace <path>... [--json]\n' +
      '              | instructions [--write] [--json] | instructions show lead|lane [<lane>]\n' +
      '              | standards [--json] [--for <path>...] | designs [<story>] [--json]\n' +
      '              | conform [--json] [--for <path>...] [--story <id>] | conform plan [<standard>...] [--json]\n' +
      '              | conform record <standard> <path> --breach "…" [--split "<path>, …" | --move <path>]\n' +
      '              | conform record <standard> --measured <large|cycles|unused|env> [--lines N]\n' +
      '              | conform fixed <standard> <path> [--breach "…"] | conform measure [--json] [--lines N]\n' +
      '              | conform moved [--base ref] | designs moved [--base ref]\n' +
      '              | designs evidence <story> <screen file or name> <state> <screenshot.png>\n' +
      '              | worktrees [--json] | worktrees branches [--apply] [--json] | worktrees release|discard <branch> | worktrees prune [--quiet]\n' +
      '              | approve <name>... --reason "…" [--lane name]   [--config file]\n' +
      '              | merge <branch> --delegated|--person [--into branch] | publish --delegated|--person\n' +
      '              | replay <story> [--json|--brief] | reconcile [--json] | reconcile <story>|lead --act <id> --found done|not-done --how "…"\n' +
      '              | requests [--json] | requests drop <id>|<n>|all [--json]\n' +
      '              | ask "<question>" [--story ST-n] [--blocks] [--why "…"] [--option "Label: effect"]... | ask [--json]\n' +
      '              | ask answer <id> "<answer>" | ask withdraw <id> --reason "…"\n' +
      '              | point --session <id> [--json] | point set <kind>:<id>... --session <id> | point clear --session <id>\n' +
      '              | report "<title>" --what "…" [--expected …] [--command …] [--refusal …] [--rule …]\n' +
      '              | report [--json] | report send|discard <id>\n' +
      '              | stops [--session id] [--json] | sent-back <branch> [--reason "…"]\n' +
      '              | settings [--json] | settings set <key> <value> --reason "…" [--via pane]\n' +
      '              | lanes [--json] | lanes release <lane> | sessions [--json] | sessions lead [stream] | sessions stream <name>\n' +
      '              | promote [--json] [--story ST-n] | promote scan [--branch b] [--json|--quiet] | promote accept <id> --story ST-n | promote reject <id> --reason "…"\n' +
      '              | streams [--json] | core [--json] | core ask "<what>" --story ST-n [--why "…"] | core accept <id> --story ST-n | core decline <id> --reason "…"\n' +
      '              | who | task "<what>" --touches globs | task done | task take <session>\n' +
      '              | decisions [--json] [--all] | read --json [--stream <name>]\n' +
      '              | ci check [--json] | ci usage [--days N] [--json] | release <version>\n' +
      '              | cost [--json] | health [--json] [--clean]\n' +
      '              | cloud [--json] | cloud up | cloud signin | cloud open | cloud console | cloud stop | cloud down [--discard] | cloud workflow [--write]\n' +
      '              | hold <id> [--minutes N] | hold <id> --answer approved|refused\n' +
      '              | impact [--story <id>] [--for <paths>...] [--json] | epic <id> [--json]\n' +
      '              | queue [--json] | queue add|drop <branch> | queue rules | queue validate | queue accept <id> <challenge> <signature> --person | queue merge --delegated|--person\n' +
      '              | queue pause --reason "…" | queue resume\n' +
      '              | defer <story>... --reason "…" [--until <date|ISO time>] | defer release <story>... | defer [--json]\n' +
      '              | loop [--json] | loop pause|resume | loop lead|release --session id [--take]\n' +
      '              | map <story>|project [--json] | trail [--json] | journal [--json]\n' +
      '              | story <id> [--json] | timeline [--json]\n' +
      '              | team [--json] [--fresh] | team since [--json] [--peek]\n' +
      '              | team init --tech-lead <handle> [--owner <lane>=<handles>] [--write] | team init --off [--write]\n' +
      '              | team claim <story> [--lease globs] | team keep|release <story>\n' +
      '              | team reassign <story> <handle> | team codeowners [--write] | team board\n' +
      '              | intend "<what and why>" [--touches globs] | intend agree|drop|duplicate <id> [--reason "…"] | intend record <id>',
  );
}
if (command !== 'hook' && command !== 'migrate') {
  if (location.blocked) {
    if (command === 'next' || command === 'status') {
      if (flag('--json'))
        out(
          JSON.stringify({
            migration: location.message,
            step: 'wait',
            why: location.message,
            attention: [location.message],
            then: [],
            stories: [],
            problems: [location.message],
          }),
        );
      else out(location.message);
      process.exit(0);
    }
    if (command === 'check') process.stderr.write(location.message + '\n');
    else if (
      !(
        [
          'who',
          'read',
          'requests',
          'sessions',
          'lanes',
          'stops',
          'queue',
          'defer',
          'ask',
          'worktrees',
          'loop',
          'instructions',
          'adapters',
          'graph',
          'unowned',
          'settings',
          'baseline',
        ].includes(command) &&
        !rest.length &&
        !writeBaseline
      ) &&
      !(command === 'who' || command === 'replay')
    )
      die(location.message);
  } else {
    if (
      !(command === 'init' && flag('--dry-run')) &&
      (location.layout === 'new' || (location.layout === 'none' && file === LAYOUTS.new.draft))
    )
      maintain(location.root);
    if (command === 'check' && location.message && !flag('--json'))
      process.stderr.write(location.message + '\n');
  }
}
await (commands[command] ?? usage)();
