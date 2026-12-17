# 34. A read for another tool

**Status:** built, with its end-to-end checks in `test/hooks.test.mjs` and `test/units.test.mjs`
**Outcome:** A tool the person keeps beside their sessions (a desktop window onto their projects, say) shows each project's record and the decisions waiting on them, and follows a change within 2 s, by asking code-kit once per change.
**Actors:** the person's own tool, which runs code-kit's CLI in the project's folder; code-kit
**Depends on:** 15-decisions-and-journal (questions), 23-the-team (sessions, OWN-1), 31-streams-and-platform (streams)

A tool showing the record today has to call `next`, `decisions`, `sessions`, `status`, `designs` and `requests`, each reading the plan, the specs and git afresh. On a large project (three streams, hundreds of stories) that's more than 15 s for one refresh: `next --json` alone took 11.7 s and `decisions --json` 3.2 s with 0.41.0. And `decisions` gives a session only a count of the other sessions' decisions, so nothing outside the sessions can list everything waiting on the person. Most of the time goes on asking git the same thing again and again: one `next` listed the worktrees 26 times and found the git folder 13 times.

## Decisions

| Date       | Decision                                                                                                                                                                                         | Why                                                                                                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-06 | One command, `read --json`, assembled from what the other commands already compute                                                                                                               | A second way of working out a story's state would drift from the first; the tool would show what `status` doesn't say                                                                                    |
| 2026-12-06 | The command is named for what it does, not for the tool that asked for it                                                                                                                        | The core never names another tool (AGENTS.md)                                                                                                                                                            |
| 2026-12-06 | Git is asked each thing once while the read runs, and nothing is kept after it                                                                                                                   | The repeats are where the time goes; keeping answers between commands would show a hook a worktree list from before it added one                                                                         |
| 2026-12-06 | What a commit's history gives (the stories its commits name, the files story commits changed) is kept on disk under that commit, and an event log with nothing left open under its size and time | A commit's history never changes, and a log that hasn't changed has nothing new: on a large project these took seconds on every read                                                                     |
| 2026-12-06 | The plan, the requirements and the screens are read in one pass each                                                                                                                             | Each story looked for its end from the plan's top, and each field built its pattern afresh: the plan's reading grew with the square of its length                                                        |
| 2026-12-06 | Every session's decisions, each with its session; the questions, and the approvals that are the person's                                                                                         | The person answers from their tool for any session (OWN-1 limits what a session sees, not what the person sees)                                                                                          |
| 2026-12-07 | A session's turn (`working`, `idle`, `ended`, each with `since`) is noted by code-kit's own `UserPromptSubmit`, `Stop` and `SessionEnd` hooks, and read with the sessions                        | A tool beside the sessions may not read their screens to tell whether one is mid-turn; Claude Code already runs these hooks, so this connects what exists. A Stop code-kit refuses isn't the turn ending |
| 2026-12-06 | A `schema` number the tool checks, raised whenever a field changes meaning or goes                                                                                                               | The tool reads code-kit as the version Claude Code loads, which may be older or newer than the one it was built against                                                                                  |

## In scope

- `code-kit read --json [--stream <name>]`.
- A memory for one read: the worktrees, the main checkout, the git folder, the plan, the screens and the status, each asked once.
- Kept on disk in `.claude/state/cache/`: what the base's commits name and the story commits' files, under the base's commit; the event logs with nothing open, under each log's size and time.
- Reading the plan, the requirements and the screens in one pass, for every command.
- `decisions --all`, which the flag list didn't accept until now.

## Out of scope

- What the tool shows, and how it watches for a change: the tool's own.
- Text a view opens on demand (a requirement's whole text, a lane's rules): the tool reads the files code-kit names, or a later command.

## Data

The read, one JSON object:

| Field                   | Holds                                                                                                                                                                                                    |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema`                | 1                                                                                                                                                                                                        |
| `codekit`               | code-kit's version                                                                                                                                                                                       |
| `root`, `at`            | the folder read, and when                                                                                                                                                                                |
| `error`                 | only when the read failed (READ-4): code-kit's message, and no other field but the four above                                                                                                            |
| `stream`, `base`        | the stream asked for (or null), and the base the stories are read against                                                                                                                                |
| `next`, `lead`          | the next step (`step`, `why`, `args`, `attention`) for that stream or the project, and the session leading it                                                                                            |
| `streams`               | each stream's `name`, `label`, `lanes`, `platform`, `lead` and `next` (`next` only for the stream asked for, or all with none asked)                                                                     |
| `waiting`, `decisions`  | how many decisions wait on the person, and each, newest first: `id`, `kind`, `session`, `member`, `stream`, `subject`, `what`, `context`, `options`, `blocks`, `count`, `opened`, `names`, `by` (person) |
| `leadRequests`          | delegated approval requests in the same order and shape, with `by` set to `lead`                                                                                                                         |
| `sessions`              | each session's `id`, `member`, `role`, `stream`, `live`, `task`, `started`, `turn` (READ-5: `{ state: "working" \| "idle" \| "ended", since }`, or null before its hooks have noted one)                 |
| `specs`, `requirements` | the specs (`readSpecs`) and each requirement's state, as `status --json` gives them                                                                                                                      |
| `stories`, `slices`     | as `status --json` gives them, each story with `since` (READ-6): an ISO time or null, when it entered its state, and `specCheck` (READ-10)                                                               |
| `planProblems`, `drift` | `status --json`'s `problems` and `drift`                                                                                                                                                                 |
| `lanes`                 | each lane's `name`, `agent`, `label`, `paths`, `exclude`, and (READ-7) `line`, `layers`, `skills`, `proves`, `rules`, `approval`                                                                         |
| `reviewer`              | READ-8: `{ agent, line }` for the security reviewer, or null                                                                                                                                             |
| `designs`               | the register's path, its read error, and each entry with its `problems`, and (READ-11) its `approval` and `feedback`                                                                                     |
| `reviews`               | the merge queue, whether it's paused, the branches sent back, and (READ-9) `evidence`: the screenshots the reviews recorded                                                                              |
| `preview`               | null without the config's `preview`; otherwise its fields, each register screen's preview entries, and each lane building screens in its worktree (spec 35, PREV-7)                                      |

## Requirements

### READ-1 One read of the project

`code-kit read --json`, run in a project's folder, gives everything above in one call. Without `--json` it says to use it.

**Acceptance**

- Given a project with a plan, sessions and decisions, when the tool runs `read --json`, then one object holds the schema, code-kit's version, the next step, the stories, the requirements, the specs, the lanes, the designs, the reviews and the sessions.

### READ-2 Every decision waiting on the person

`decisions` lists every open question, and every approval request whose approval is the person's (as `requests` marks it), from every session, the ended ones' too, each with the session that raised it and that session's stream. `waiting` is how many.

**Acceptance**

- Given a question asked in session C and the same words asked in session D, which has ended, when the tool reads, then both are listed, each with its session.
- Given a lane's refusal in C asking for the person's `design` approval, then it's listed as an `approve` decision of C's, and `waiting` counts it.
- Given the same request delegated to the lead, its id and session stay the same. It appears only in `leadRequests` and is excluded from `waiting`. Questions always stay with the person.

### READ-3 Git is asked once

While the read runs, each helper lists the worktrees, finds the main checkout, parses the plan and builds the status once, however many stories and streams ask; nothing of that is kept once the read ends. What only a commit's history decides is kept under that commit, and read from git again once the base moves; an event log with no act left open isn't replayed again until it changes.

**Acceptance**

- Given a project, when the tool reads, then git lists the worktrees at most three times and finds the main checkout at most twice.
- Given the memory used twice inside one read and once after it, then what it remembers is asked once inside and again after.
- Given the base moves on with a commit naming a story, when the tool reads again, then that story reads as on the base.

### READ-4 A read that can't be done says why

A config that's missing, not JSON or invalid, or a stream the project lacks, gives a JSON object with `schema`, `codekit`, `root`, `at` and `error` holding code-kit's message, and exits 1. It never gives part of a read.

**Acceptance**

- Given the config made invalid, when the tool reads, then it gets code-kit's message in `error`, and no stories or decisions.
- Given `--stream school` in a project without streams, then `error` says there is no stream "school".

### READ-5 Whether a session is mid-turn

A tool that asks before ending a session mid-turn, or sends an answer once the turn is over, needs to know which, and may not read the screen for it. code-kit's own hooks note it per session, in `.claude/state/turns/<session>.json`, and `read --json` gives it as each session's `turn`: `{ state, since }`.

- `working`, from the `UserPromptSubmit` hook: a message sent starts the turn. Another message in the same turn leaves `since` as it was.
- `idle`, from the `Stop` hook of the session itself, when it lets the turn end. A Stop code-kit's own check refuses (the checks fail, or uncommitted changes break the ownership rules) sends Claude on with the turn, so the session stays `working`. A lane agent's `SubagentStop` is its agent's, not the session's. A turn Claude's API cut off (a usage limit) ended, so it's `idle`. A session that has just started is `idle`, unless it started again because Claude Code compacted it mid-turn.
- `ended`, from the `SessionEnd` hook.
- `since` is when it entered that state.

What the hooks can't see: a session that was closed without a `SessionEnd` (a crash, a killed terminal) stays as it was; `live` says whether it was seen lately.

**Acceptance**

- Given a session that has just started, when the tool reads, then its `turn` is `idle`.
- Given a message sent to it, then `working`, and a second message in the same turn leaves `since` as it was.
- Given a Stop that code-kit's check refuses, then it stays `working`; given the same session's Stop once the check passes, then `idle`, since then.
- Given an agent's `SubagentStop`, then the session's `turn` doesn't change.
- Given the session ends, then `ended`.

### READ-6 When a story entered its state

A tool showing "building since 10:42" or "done on Tuesday" may not guess the time. Each story in `stories` has `since`, an ISO time or null, from what code-kit already records, and `schema` stays 1 (an added optional field):

- `in progress` or `review`: the story's first dispatch in the dispatch log, or, when a review sent it back, its first dispatch at or after the latest send-back (its current build started there); without one, the author time of its branch's first commit ahead of the base;
- `done`: when the merge queue merged it (the queue's merged record); without one, the base's merge commit naming its branch;
- `sent back`: the latest send-back's time;
- any other state, or where nothing records it: null.

Git is asked at most twice for all the stories (the merge commits, and one log across the branches), never once per story.

**Acceptance**

- Given a story dispatched twice, when the tool reads, then its `since` is the first dispatch.
- Given a story dispatched, sent back, and dispatched again, then `since` is the second dispatch.
- Given a branch ahead of the base and no dispatch, then `since` is its first commit's author time.
- Given a story the merge queue merged, then `since` is the record's time; given one merged without a record, the merge commit's time.
- Given a story sent back twice, then `since` is the second send-back's.
- Given a ready story, or a done one nothing records, then `since` is null.

### READ-7 What a lane is

Each lane in `lanes` also gives, from what code-kit already owns, and `schema` stays 1 (added optional fields; an older tool ignores them):

- `line`: the lane's agent file's front-matter `description`, or null without the file;
- `layers`: `[{ name, paths, mayImport, mustNot }]`, the config's layers whose paths overlap the lane's (as the agent file's **Layers:** section is written); `mustNot` is the layer's `denyPackages`;
- `skills`: the names on the agent file's **Skills to use:** line, `[]` without one;
- `proves`: the command on the agent file's **Prove your work with:** line (without its backticks), else the `run` commands of the config's checks whose files overlap the lane's paths, joined with `&&` (each once), or null when neither;
- `rules`: `[{ text, requirements }]`, one per bullet under the agent file's **Lane rules:** (up to **Always:**), `requirements` the requirement and standard ids the bullet cites (`PRI-2`), `[]` without a file;
- `approval`: `{ words, at }` from the first approval-log entry for the lane's agent file (the one that added it; `at` is when the person gave it where the log records that, else when it was logged), or null.

**Acceptance**

- Given a lane whose agent file has a description, skills and rules citing ids, when the tool reads, then `line`, `skills` and `rules` carry them, each rule with the ids it cites and not the **Always:** section's.
- Given layers, only those overlapping the lane's paths are in its `layers`, with `mayImport` and `mustNot`.
- Given an agent file with a **Prove your work with:** line, `proves` is that command; given none, `proves` joins the commands of the checks covering the lane's paths.
- Given the agent file's first log entry, `approval` is its words and time; given a lane with no agent file, `line`, `proves`, `approval` are null and `layers`, `skills` and `rules` are lists, never guessed.

### READ-8 The security reviewer

`reviewer` is `{ agent: "security-reviewer", line }` (`line` its front-matter description) when `.claude/agents/security-reviewer.md` exists, else null.

**Acceptance**

- Given the file, then `reviewer` names it and its description; given none, null.

### READ-9 Review evidence

`reviews.evidence` is every `"verdict":"evidence"` line of `.claude/state/reviews.jsonl`, oldest first: `{ at, branch, sha, story, file, screen, state, design, image }`, paths as recorded (repository-relative). An absent file gives `[]`.

**Acceptance**

- Given evidence and other review lines, then only the evidence lines are given, with those fields and none other.

### READ-10 A story's spec-check

Each story has `specCheck`: `{ path, rows: [{ requirement, status, where, note }] }` from the `| Requirement |` table of `.claude/state/spec-check/<branch with / as _>.md` in the main checkout (`path` repository-relative), or null without one. `status` is as written (done, partial, missing, conflicts). Nothing is run per story: one file read each.

**Acceptance**

- Given a report, then its rows are given with requirement id, status, where and note; given none, null.

### READ-11 A design's approval

Each register entry in `designs.entries` has `approval`: `{ words, at }` from the latest `design` approval in the approval log made on the branch `design/<story>` or whose words name the entry's story (the approval of the setup, which approves no story, never counts), or null; and `feedback`: always `[]`. code-kit records what the person said about the drawings only as the words of the approval, so nothing is kept of earlier rounds; a tool says the feedback isn't recorded.

**Acceptance**

- Given a design approval on `design/st-7`, then the ST-7 entry's `approval` is its words and time, and `feedback` is `[]`.
- Given a story never approved, `approval` is null.

## Open questions

| Question | Owner | Blocks |
| -------- | ----- | ------ |
