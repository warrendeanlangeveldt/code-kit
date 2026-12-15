#!/usr/bin/env node
// PreToolUse on Agent (docs/specs/23-the-team.md, SCHED-1): a lane runs one story at a time, across every
// session in the project. Starting a lane's agent claims the lane; a second agent for a claimed lane is
// refused, naming the story and the session that has it. Any other agent starts as before. A lane agent
// that starts is logged with the model it runs on, and why (SCHED-3). LEAN-10: a lane agent started with
// a worktree gets its lane's (worktree-create.mjs): the lane is noted here for that hook, so agents
// with worktrees start one at a time, each in a message of its own.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { plannedModel, recordDispatch, storyModels } from './lib/dispatches.mjs';
import { elsewhere, elsewhereWords } from './lib/cloud.mjs';
import { block, start } from './lib/hook.mjs';
import { CLI, FORK_AGENT, isLeadAgent } from './lib/rules.mjs';
import { record, LAYOUTS } from './lib/record.mjs';
import { isSecurityReviewer } from './lib/security.mjs';
import { claimLane, shortSession } from './lib/laneclaims.mjs';
import { dropNextLane, mainCheckout, nextLane, noteNextLane } from './lib/lanetrees.mjs';
import { readStories, storyBranch } from './lib/plan.mjs';
import { agentFileModel, modelAbovePlan } from './lib/schedule.mjs';
import { leadSession, memberOf, readSession } from './lib/sessions.mjs';
import { hasStreams, platformOf, recordTurn, streamOfLane, streamOfStory } from './lib/streams.mjs';

const { input, project, config, error } = start({ hint: 'Agent' });
// A broken config is reported by the other hooks; it doesn't stop agents starting.
if (error) process.exit(0);
const call = input.call.agent ?? {};
const lane = Object.entries(config.lanes).find(([, l]) => l.agent === call.type)?.[0];
const isolated = call.isolation === 'worktree';
const main = isolated ? (mainCheckout(input.cwd || project) ?? project) : project;
const story =
  String(call.description ?? '')
    .match(/\bST-\d+\b/i)?.[0]
    ?.toUpperCase() ?? null;
// LEAN-12: a fork copies the session's whole conversation, on its model, into an agent that rereads it
// at every step. The lead's own work goes to the lead engineer with a brief instead.
if (call.type === FORK_AGENT && config.harness.agents.forks !== 'allow')
  block(
    `Blocked: a fork copies this session's whole conversation into an agent on this session's model, and rereads all of it at every step: the costliest way to start work. Start the agent the work belongs to, with a brief instead:\n` +
      `- the lead's own work (a contract, a plan or spec edit, shared config, fixes on your own branches, a design comparison, an export): \`code-kit:lead-engineer\`, with the story's id in its description, what you decided and why, the files to read first and the branch to work on. It writes the lead's paths; approving, merging and asking stay yours.\n` +
      `- a lane's story: its lane agent (/code-kit:dispatch).\n` +
      `- research or a question about the code: Explore, read-only.\n` +
      `A person who wants forks sets "harness": { "agents": { "forks": "allow" } }.`,
  );
// LEAN-11: an agent runs on the model code-kit plans for its work, no higher. A model above it is the
// lead's choice only through the plan: a story that needs more gets a bigger **Size:**.
{
  const setting = config.harness.agents.lanes.model;
  const planned = story ? plannedModel(project, config, story) : null;
  let own = null;
  try {
    own = agentFileModel(readFileSync(join(project, '.claude/agents', `${call.type}.md`), 'utf8'));
  } catch {
    // a plugin's agent, or none in the project
  }
  const reviewer = config.harness.agents.reviewer.model;
  const cap = isSecurityReviewer(call.type)
    ? own && own !== 'inherit'
      ? null
      : modelAbovePlan(planned?.model, reviewer)
        ? planned
        : reviewer && { model: reviewer, why: "the reviewers' model" }
    : isLeadAgent(call.type)
      ? (planned ?? { model: 'sonnet', why: 'lead work with no story named' })
      : lane && !(own && own !== 'inherit') && setting
        ? setting === 'story'
          ? (planned ?? { model: 'sonnet', why: 'no story named' })
          : { model: setting, why: 'the lane model set' }
        : null;
  const over = cap && modelAbovePlan(call.model, cap.model);
  if (over)
    block(
      `Blocked: ${story ?? 'this work'} is planned for ${cap.model} (${cap.why}), and the call asks for ${call.model}. Every step an agent takes rereads its context on that model, so a bigger one costs on every step. Leave \`model\` out (code-kit sets it) or name ${cap.model}.${story ? ` If ${story} truly needs more, raise its **Size:** in the plan first, and say why.` : ' Name the story in the description when the work is one, and it runs on what that story is planned for.'}`,
    );
}
// LEAN-10: the worktree hook is told only the worktree's name, so it takes the one note waiting: every
// agent with a worktree is noted, a lane's or not, and a second started before the first one's worktree
// is made is refused, so it can't take the other's.
if (isolated && !noteNextLane(main, { lane: lane ?? null, story: lane ? story : null })) {
  const waiting = nextLane(main);
  block(
    `Blocked: ${waiting?.lane ? `the ${waiting.lane} lane's agent${waiting.story ? ` for ${waiting.story}` : ''}` : 'another agent'} is still being given its worktree. Start agents that work in worktrees one at a time, each in a message of its own: start this one again in your next message.`,
  );
}
if (!lane) process.exit(0);
// CLOUD-6: a project is worked in one place at a time: while it's up on its machine, no lane starts here.
const away = elsewhere(project);
if (away) {
  if (isolated) dropNextLane(main);
  block(`Blocked: the ${lane} lane's agent wasn't started. ${elsewhereWords(away)}`);
}
const session = input.session ?? null;
// STRM-2, STRM-6: a stream's lanes are started by its own lead; a shared core lane by any stream's.
const me = session ? readSession(project, session) : null;
if (me?.role === 'working' && record(project) === LAYOUTS.new) {
  if (isolated) dropNextLane(main);
  block('Blocked: only the current lead dispatches a lane. Run code-kit who to see the lead.');
}
const laneStream = streamOfLane(config, lane);
// A lead with no stream of its own leads the streams without a lead of theirs, not the others.
const theirs = laneStream ? leadSession(project, Date.now(), laneStream) : null;
const othersLane =
  laneStream &&
  (me?.stream ? laneStream !== me.stream : theirs?.stream === laneStream && theirs.id !== session);
if (hasStreams(config) && me?.role === 'lead' && othersLane) {
  if (isolated) dropNextLane(main);
  block(
    `Blocked: the ${lane} lane is the ${laneStream} stream's${platformOf(config)?.name === laneStream ? ', which owns core' : ''}, and this session leads ${me.stream ?? 'the streams without a lead of their own'}. A stream's lanes are started by its own lead${theirs ? ` (${memberOf(theirs)})` : ''}.
` +
      (platformOf(config)?.name === laneStream
        ? `For a change to core, ask the platform: node "${CLI}" core ask "<what the story needs>" --story <ST-n>`
        : `Hand the ${laneStream} lead what you need, or build it in your own stream's lanes.`),
  );
}
const storyStream =
  story && config.docs?.plan
    ? (streamOfStory(
        config,
        readStories(project, config.docs.plan).find((s) => s.id === story),
      ) ??
      me?.stream ??
      null)
    : (me?.stream ?? null);
const claimed = claimLane(project, { lane, story, session: input.claimId ?? session });
if (!claimed.ok) {
  if (isolated) dropNextLane(main);
  const c = claimed.claim;
  // SESS-1: the session by its member and, where it has one, its task.
  const holder = readSession(project, c.session);
  const where =
    c.session && c.session === session
      ? 'in this session'
      : c.session
        ? `in another session (${holder ? memberOf(holder) : shortSession(c.session)}${holder?.task ? `, working on "${holder.task.title}"` : ''})`
        : 'here';
  block(
    `Blocked: the ${lane} lane is already running ${c.story ?? 'a story'} ${where}, since ${c.since.slice(11, 16)} UTC. A lane runs one story at a time across the project: two agents in one lane build on the same files in their worktrees and conflict at merge.\n` +
      `Start ${story ?? 'this story'} when ${c.story ?? 'that story'} is finished, or dispatch a ready story in another lane meanwhile. If that agent has stopped and the lane is free, release it first:\n  node "${CLI}" lanes release ${lane}`,
  );
}

// STRM-6: a shared core lane notes whose turn it ran, so the other streams' stories go next.
if (!laneStream && hasStreams(config)) recordTurn(project, lane, storyStream);

// SCHED-3: what it runs on. The lead's call wins, then the lane's agent file, then the setting: `story` is
// the model the story's size gives, which the mod sets where the call names none (SET-4).
try {
  const setting = config.harness.agents.lanes.model;
  const planned =
    story && config.docs?.plan
      ? (storyModels(
          project,
          config,
          readStories(project, config.docs.plan).filter((s) => s.id === story),
        )[story] ?? null)
      : null;
  let own = null;
  try {
    own = agentFileModel(readFileSync(join(project, '.claude/agents', `${call.type}.md`), 'utf8'));
  } catch {
    // no agent file in the project: a plugin's agent
  }
  const ran = call.model
    ? { model: call.model, why: planned?.model === call.model ? planned.why : 'the lead chose it' }
    : own && own !== 'inherit'
      ? { model: own, why: `its lane's agent file names ${own}` }
      : setting === 'story'
        ? (planned ?? { model: null, why: "the session's model" })
        : setting
          ? { model: setting, why: 'the lane model set' }
          : { model: null, why: "the session's model" };
  if (story && !input.claimId)
    recordDispatch(project, { story, lane, branch: storyBranch({ lane, id: story }), ...ran });
} catch {
  // a read-only checkout: the dispatch goes unlogged, and the agent still starts
}
