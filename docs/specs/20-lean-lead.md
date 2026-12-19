# 20. A lean lead

**Status:** specified
**Outcome:** The lead's context holds what it needs to run the build, not the lanes' working. A lane's detail waits in a file the lead reads when it needs it, lanes speak to the lead once per story, and when a milestone finishes the lead's context is compacted before the next one.
**Actors:** lane agents (report); the lead (reads reports when it reviews or decides); the person (chooses whether to compact); the mod (offers or runs the compaction); the stop hook (requires the report)
**Depends on:** 05-lead-loop, 12-settings, 19-lead-at-the-helm

Found measuring a lead session on a project of 138 stories: about 780k tokens since its last compaction. Lanes' final reports and messages were about 236k of it, 103 of them at a median of 4,500 characters and up to 16,000, because the lane template asked for "the commands you ran with their output", and one lane pasted a whole migration it was waiting to write. Context Graph's "became active" note was injected 118 times, because its hooks undid each other's session state (fixed in Context Graph). Nothing ever trimmed what a finished milestone left behind.

## In scope

- A lane's full report in a file, and a short hand-back (LEAN-1).
- Lanes speak to the lead once per story (LEAN-2).
- Compacting the lead's context when a milestone finishes (LEAN-3), and whenever it's past a threshold (LEAN-4).
- A lane agent's context limit, one agent per story, and worktrees released (LEAN-5, LEAN-6).
- Lanes reading what they need, and reviewers on Sonnet (LEAN-7).
- Worktrees taken away as their work is done, without anyone asking (LEAN-8).
- Every agent on the model its work is planned for, no higher (LEAN-11).
- No forks of the lead (LEAN-12), and the lead's own work done by the lead engineer from a brief (LEAN-13).
- The lead's compaction threshold in tokens (LEAN-14).

## Out of scope

- Claude Code's own task notifications.
- Trimming the lead's own reads and commands.

## Requirements

### LEAN-1 The report in a file, a short hand-back

Before a lane on a story's branch finishes, it writes its full report to `.claude/state/reports/<branch with / as _>.md` in its worktree: what it did and why, the spec section, the commands it ran with their output, what's left, and anything it needs decided, with the choices and any text it would otherwise paste. Its hand-back to the lead is at most ten lines: the story and branch, done or blocked, any decision the lead must make, and the report's path. The stop hook refuses to let a lane on a story branch finish without the report (in its worktree, or by its path in the main checkout), and refuses a hand-back of more than ten lines or 1,200 characters, three times at most, as for every block it repeats. The review, dispatch and decide skills read the report when they need its detail.

**Acceptance**

- Given the platform lane on `platform/st-5` with its work committed and no report, when it finishes, then it's refused, and told where to write the report and what the hand-back holds; with the report written, it finishes.
- Given a hand-back of 15 lines, then it's refused with its length and what to keep; one of three lines finishes.

### LEAN-2 One word per story

A lane doesn't message the lead while it works. It hands back once, when it finishes or when it's blocked on something only the lead or the person can settle.

**Acceptance**

- Given the lane template, then it tells lanes not to message the lead while they work, and to finish when blocked.

### LEAN-3 Compacting when a milestone finishes

When every story of a milestone is done during the session, at the end of the lead's next turn, before the loop's next step, the lead's context is compacted, as `harness.compact.milestone` says: `ask` (the default) asks in Claude Code's dialog with Compact now and Not now; `auto` compacts at once; `off` leaves it. The summary keeps the milestone in a line, every story in flight with its lane, branch and state, the decisions and questions waiting on the person, and what the person asked for that still applies, and drops the finished stories' details, reports and output. A context under 25% full isn't compacted, a milestone done before the session began isn't offered, and none is offered twice. The loop's step follows.

**Acceptance**

- Given M0's last story merging and the lead's context 62% full, when the lead's turn ends, then the person is asked whether to compact; Compact now compacts with the milestone's instructions, and the loop's next step follows.
- Given the context 10% full, then nothing is asked.

### LEAN-4 Compacting at a threshold

Milestones take days, and a lead's context reached 968k tokens before Claude Code compacted it on its own. So whenever the lead's context is past `harness.compact.at` (40% of its window by default; 0 for never), or past `harness.compact.tokens` (LEAN-14), at the end of its turn, it's compacted at once, between turns and before the loop's next step, keeping what's in flight and what waits on the person. Nothing is asked: the milestone compaction (LEAN-3) asks, this one doesn't.

**Acceptance**

- Given the lead's context 35% full, then nothing is compacted; at 46%, it's compacted at the turn's end, without a question, with instructions keeping what's in flight.

### LEAN-5 A lane agent's context limit

When a lane agent's request carries more than `harness.agents.lanes.contextLimit` tokens of context (120,000 by default; 0 for no limit), it's told once to finish the step it's on, commit, write its report and hand back, starting the hand-back with `Not finished:` if the story isn't done. A hand-back that starts so is carried on: the loop prompts the lead to release its worktree and dispatch the story again to a fresh agent, which reads the report first. Any other hand-back finished the story, which goes to review like any other; review sends back what's missing. Nor is a story carried on that has since merged, waits in the merge queue or was sent back, nor one whose agent's turn ended on an API error (LOOP-14). A long-lived agent rereads its whole context on every request, which is most of what a build costs.

**Acceptance**

- Given the web lane's agent at 130k tokens, then it's told to wrap up, once; when it hands back with "Not finished: the confirmation email is left", the lead is prompted to release `web/st-4` and dispatch ST-4 again, reading `.claude/state/reports/web_st-4.md` first.
- Given the agent past its limit hands back "ST-4 done: committed, checks and verify pass", then nothing is carried on and ST-4 goes to review.
- Given a `Not finished:` hand-back for ST-4, when ST-4 is sent back, merged or waiting in the merge queue before the lead is next idle, then it isn't carried on.

### LEAN-6 One agent per story, and worktrees released

A lane agent builds one story. A send-back or a story carried on goes to a fresh agent, never to the one that built it. `code-kit worktrees` lists the project's worktrees with their story, whether each is merged and whether it holds anything uncommitted; `worktrees release <branch>` removes one so a fresh agent can check the branch out again, keeping its commits and moving its report to the main checkout; `worktrees prune` releases every merged and clean one. Neither removes a worktree with uncommitted work, and only the lead runs them. `next` names merged and clean worktrees under attention. The lead reads the loop's view of its reply (LOOP-11) with Sonnet from the reply itself, not a fork of its whole conversation on its own model.

**Acceptance**

- Given `web/st-2` with uncommitted work, then `worktrees release web/st-2` removes nothing; committed, it removes the worktree, keeps the branch and moves its report to the main checkout.
- Given `web/st-1` merged and clean, then `worktrees prune` removes it, keeping its report.
- Given the lead's reply at a turn's end, then the loop reads it with Sonnet from the reply, not a fork.

### LEAN-7 Lanes read what they need, and reviewers run on Sonnet

A lane agent reads every file it changes in full, and of what it imports and what calls it, what the change needs; a context tool's fresh card stands for reading a file whole. It runs the narrowest tests for each step with failures only in the output, and the full suite once before committing. The lead's review starts from the lane's report, the reviewer's findings and the diff's summary, and opens the diff a file at a time. `harness.agents.reviewer.model` defaults to Sonnet and covers the security reviewer too, unless its agent file names a model.

**Acceptance**

- Given no reviewer model set, then the security reviewer starts on Sonnet; given its agent file names Opus, it starts on Opus.

### LEAN-8 Worktrees go once they're done with

Each lane agent's worktree has its own install, a gigabyte or more in a project with a JavaScript and a Python service, so worktrees left behind fill the disk within weeks. A worktree is done with when its branch's own commits are merged into the base (here or on its remote: where the base only moves through pull requests, the local base can be weeks behind), it holds nothing uncommitted, and no agent of its lane still claims its story. A branch made for an agent just dispatched has no commits of its own, so it isn't merged, however much of the base it contains. A lock Claude Code holds on an agent's worktree doesn't keep it once its agent has finished; a lock without a process, which a person set, does.

`worktrees prune` removes every worktree that's done with, keeping each report in the main checkout and each branch. It also removes a temporary merge checkout more than 30 minutes old that an interrupted merge left, git's record of a worktree whose folder is gone, and folders under `.claude/worktrees` that aren't worktrees. It runs by itself after each merge and, in the background, as each session starts. `worktrees` says why each one that stays is staying.

A merged worktree that still holds uncommitted changes stays, and the band puts it to the person with what it holds: Keep leaves it until the next session, and Discard removes it, first keeping what it held as a patch under `.claude/state/discarded`. Discarding is the person's act alone; the hooks refuse it to every agent, the lead included.

**Acceptance**

- Given `web/st-3` made from main for an agent just dispatched, then prune keeps it.
- Given `api/st-6` merged and clean, locked by Claude Code for an agent that has finished, then prune removes it and keeps the branch.
- Given `web/st-5` merged and clean, with its lane's claim on ST-5 still held, then prune keeps it; once the claim ends, the next session's start removes it.
- Given `web/st-8` merged into `origin/main` through a pull request, with the local `main` behind, then prune removes it.
- Given `web/st-4` merged with two uncommitted changes, then prune keeps it, and the band shows it with its two files; Discard removes it and keeps both changes in a patch.

### LEAN-11 Every agent on the model its work is planned for, no higher

Measured on 4–6 December 2026 across eleven projects: the lead named a model when it started nearly every agent, and named Opus far more often than the plan asked. On one project about 190 lane agents and reviewers were started on Opus or Fable, 37 on Sonnet and none on Haiku, and the security reviewer ran on Opus or Fable every time but once, although the plan sized most stories smaller and the reviewers' model was Sonnet. Every step an agent takes rereads its whole context on its model, so the model it starts on sets what each of its steps costs.

The lane model is `story` by default: each story runs on the model its `**Size:**` gives (SCHED-3). When the lead starts an agent on a bigger model than code-kit plans for its work, the start is refused, naming the plan and the way up: raise the story's size in the plan, and say why. Leaving `model` out, code-kit sets it. What's planned:

- a lane agent: its story's model, with the lane model `story`; the lane model set, where it's a model; nothing held where it's the session's (`null`), or where the lane's agent file names its own;
- the security reviewer: the reviewers' model (`harness.agents.reviewer.model`, Sonnet by default), or its story's model where that is bigger, such as a story citing a security requirement (Opus);
- the lead engineer (LEAN-13): its story's model; Sonnet for lead work that names no story.

Models rank Haiku, Sonnet, Opus, Fable; a full id ranks as the model it names, and one code-kit can't place isn't held.

**Acceptance**

- Given ST-3 small, when the lead starts web's agent for it on Opus, then it's refused, saying ST-3 is planned for Haiku and how to raise it; on Haiku or with no model, it starts.
- Given ST-4 large, then its agent starts on Opus, and on Fable it's refused.
- Given the lane model set to the session's, then no lane agent's model is held.
- Given ST-3, the security reviewer started on Opus is refused (Sonnet); for ST-8, citing CLS-9 from a `## Security requirements` section, it starts on Opus.

### LEAN-12 No forks of the lead

A fork copies the session's whole conversation into an agent on the session's model. In the same measurement, one lead started 94 forks: for its own contracts and their security fixes, design stories, design comparisons, plan and spec edits, and Paper exports. Each began at the lead's size, often past 300k tokens, and together they made 3,491 Opus requests, more than any lane. The lead forked because its own work (`**Lane:** lead` and `design`) is the lead's to write, and a fork was the only agent with the lead's rights.

So code-kit refuses a fork in a project it runs, and says which agent the work belongs to: the lead engineer (LEAN-13) for the lead's own work, the lane agent for a lane's story, Explore for research. A person who wants forks sets `harness.agents.forks` to `allow`.

**Acceptance**

- Given a lead, when it starts a fork, then it's refused, naming `code-kit:lead-engineer` and what to brief it with; with `agents.forks` set to `allow`, it starts.

### LEAN-13 The lead's own work, from a brief

code-kit ships an agent, `code-kit:lead-engineer`, that does the lead's own work: writing a contract, a plan or spec edit, shared config, fixes on the lead's branches, a design comparison's evidence, an export. It writes the lead's paths, as the lead does, and does none of the lead's acts: approving, asking the person, dropping a request, queueing, merging, pushing the protected branch, releasing worktrees and setting up are refused for it. It starts from the lead's brief (the story, what the lead decided and why, the files to read, the branch), not the lead's conversation, so it starts small. It claims no lane, so several run at once. The lead decides; the lead engineer writes; the lead reviews what it made and does the acts.

`next` gives the lead's stories and designs a model as it does a lane's story, and the mod starts the lead engineer on its story's model when the call names none.

**Acceptance**

- Given the lead engineer on `lead/st-7`, then it writes `packages/schemas/booking.ts` (the lead's) and is refused `apps/office/book.ts` (the web lane's).
- Given the lead engineer, then `code-kit approve`, `queue add`, `ask` and `worktrees prune` are refused for it, and the lead runs them.
- Given two lead engineers started one after the other, then both start.

### LEAN-14 The lead's threshold in tokens

Compacting at 40% of the window waits for 400k tokens on a 1M window. The measured lead's requests carried a median of 311k tokens and up to 966k. So the lead is also compacted between turns once its context passes `harness.compact.tokens` (150,000 by default; 0 for never), whichever of the two it reaches first. Nothing under 60,000 tokens is compacted, at a milestone or a threshold, whatever share of a small window it is: a summary costs more than it saves there. Where Claude Code doesn't report the tokens, the share alone decides, as before.

**Acceptance**

- Given a 1M window, at 140k tokens (14%) nothing is compacted; at 160k, it's compacted at the turn's end.
- Given a 200k window at 82k tokens (41%), it's compacted.
- Given 50k tokens at 50% of a small window, nothing is compacted.

## Quality targets

- A lane's hand-back is at most ten lines.

### LEAN-15 Merged local branch cleanup

`worktrees branches` previews eligible refs. `--apply` records the branch tips in the Git directory and removes only local names with Git’s non-force deletion. Automatic cleanup uses the existing post-merge and session-start worktree pruning when `codekit.pruneMerged` is true in this clone.

- A completed or dropped story in the plan and a generated agent branch can be removed when merged into the local protected base.
- Keep arbitrary names, unmerged work, incomplete stories, active claims, queue entries and partners, deferrals, stream leads, protected branches, tracking branches, branches checked out anywhere and branches retained with `codekit.keepBranch` or a `keep/` tag.
- A preview changes no refs. A repeat removes nothing further until more work finishes. Each receipt records branch names and Git commit IDs for recovery.

## Open questions

| Question | Owner | Blocks |
| -------- | ----- | ------ |
