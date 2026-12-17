# Plan: code-kit in the session

`code-kit status` reads this file. Keep each story's heading and field lines in this form. Stories covered by the [product manifests](product/features.json) also name an epic and its scenarios.

## Lanes

| Lane | Agent              | Owns                 | Proves its work with                 |
| ---- | ------------------ | -------------------- | ------------------------------------ |
| lead | (the main session) | the whole repository | `npm test && npx prettier --check .` |

## Milestone 1: the facts and acts the mod needs

### ST-1 The hooks record approval requests, and `code-kit requests` lists them

**Lane:** lead
**Requirements:** BAND-1, CARD-2
**Depends on:** none
**Status:** done

Every refusal a person's approval would allow writes one request to `.claude/state/requests.jsonl` in the main checkout, without duplicates. `code-kit requests [--json]` lists open requests and approvals in force, with minutes left.

### ST-2 `approve --via pane`, `merge --person` and `verify --json`

**Lane:** lead
**Requirements:** ACT-2, CARD-3
**Depends on:** none
**Status:** done

- **`approve --via pane`:** marks approvals "(approved in the code-kit pane)".
- **`merge <branch> --person`:** verifies, then merges, as in `--delegated`, but without delegation. The hooks refuse it for every agent.
- **`verify --json`:** prints the grouped problems.

## Milestone 2: the mod

Needs Claude Code 2.1.287 or later on the machine that builds it.

### ST-3 The mod's skeleton

**Lane:** lead
**Requirements:** PANE-1, PANE-5, CARD-4
**Depends on:** ST-1, ST-2
**Status:** done

`hooks.json` gains the module. The mod registers `/lanes`, opens and closes the pane, draws nothing outside a code-kit project, and reports an unreadable config or plan. It passes `claude plugin validate`, and `claude plugin test` runs its tests.

### ST-4 The Lanes pane

**Lane:** lead
**Requirements:** PANE-2, PANE-3, PANE-4
**Depends on:** ST-3
**Status:** done

A row per lane with its agent, story, branch and state, the active mark from subagents starting and finishing, and what's ready. Refreshes on change, at most every 10 seconds otherwise.

### ST-5 The waiting band

**Lane:** lead
**Requirements:** BAND-2, BAND-3, BAND-4
**Depends on:** ST-3
**Status:** done

One line per kind of thing waiting, with counts, actions and digit hotkeys. Absent when nothing waits, and clears itself when causes go.

### ST-6 Approve, review and merge

**Lane:** lead
**Requirements:** ACT-1, ACT-3, ACT-4
**Depends on:** ST-4, ST-5
**Status:** done

- **Approve:** a confirmation with the prefilled, editable reason.
- **Review:** a prompt to the lead to run the review skill.
- **Merge:** a confirmation, then `merge --person`, with failures shown.

### ST-7 Refusal cards and `/approvals`, `/verify-branch`

**Lane:** lead
**Requirements:** CARD-1, CARD-2, CARD-3
**Depends on:** ST-6
**Status:** done

code-kit refusals redrawn as cards, with Approve… where an approval would allow them, and the raw text a press away. `/approvals` and `/verify-branch` print without a model call.

## Milestone 3: spikes for the harness

The riskiest assumptions in the brief, checked before building on them.

### ST-8 Spike: prompting the lead when idle

**Lane:** lead
**Requirements:** none
**Depends on:** none
**Status:** done

Submit a prompt on `turn.complete` and while a turn runs; record what happens (assumption A).

### ST-9 Spike: holding a call and letting it through

**Lane:** lead
**Requirements:** none
**Depends on:** none
**Status:** done

Against the real hooks: hold a refused install, write the approval, continue the same call; else the re-run fallback (assumption B).

### ST-10 Spike: a background agent, its usage and activity

**Lane:** lead
**Requirements:** none
**Depends on:** none
**Status:** done

Spawn a cheap agent beside a lead turn; read its usage per request and its last tool call (assumptions C and D).

### ST-11 Spike: the probe in VS Code’s terminal

**Lane:** lead
**Requirements:** none
**Depends on:** none
**Status:** todo

Run the probe pane in the person’s VS Code terminal; note what draws (assumption E).

## Milestone 4: code-kit's harness

### ST-12 Reading refusals for hold

**Lane:** lead
**Requirements:** HOLD-1
**Depends on:** ST-9
**Status:** done

Recognise, from a refused call's result, the refusals a person's approval would allow (new packages, protected files, kit edits) and the approvals that would; the spike showed the same call can then be retried (`docs/spikes/harness.md`).

### ST-13 Harness settings

**Lane:** lead
**Requirements:** SET-1, SET-2, SET-3
**Depends on:** none
**Status:** done

The `harness` section, validated; `code-kit settings` (read and `set … --via pane`); the Settings view.

### ST-14 Hold and ask

**Lane:** lead
**Requirements:** HOLD-2, HOLD-3, HOLD-4, HOLD-5, HOLD-6
**Depends on:** ST-12, ST-13
**Status:** done

The mod holds what a person’s approval would allow (read from the refusal), asks in the band, and lets it through or refuses.

### ST-15 The loop engine

**Lane:** lead
**Requirements:** LOOP-1, LOOP-2, LOOP-3, LOOP-5, LOOP-6, LOOP-7
**Depends on:** ST-8, ST-10, ST-13
**Status:** done

Prompting the lead when idle, stalls, autonomy, pause and done.

### ST-16 The reviewer agent

**Lane:** lead
**Requirements:** REVW-1, REVW-2, REVW-3, REVW-4, LOOP-4
**Depends on:** ST-10, ST-15
**Status:** done

Started by prompting the lead (auto mode refuses a mod's own spawn) per finished branch; graded findings into the lead’s review.

### ST-17 The merge queue

**Lane:** lead
**Requirements:** MQ-1, MQ-2, MQ-3, MQ-4
**Depends on:** ST-15
**Status:** done

`code-kit queue` and its state; merges in order; conflicts sent back.

### ST-18 Usage per lane

**Lane:** lead
**Requirements:** USE-1, USE-2, USE-3, USE-4
**Depends on:** ST-10
**Status:** done

Usage per agent, story and lane; outliers; background agents paused near the plan’s limit.

### ST-19 Panes v2: header, keyboard, needs-you and tabs

**Lane:** lead
**Requirements:** VIEW-1, VIEW-4, VIEW-5, VIEW-6, VIEW-8
**Depends on:** ST-11
**Status:** done

The pane’s new frame and keyboard model.

### ST-20 Panes v2: timelines and characters

**Lane:** lead
**Requirements:** VIEW-2, VIEW-3
**Depends on:** ST-19
**Status:** done

Timelines per lane and the lane agents’ characters, animated in place.

### ST-21 Panes v2: the story drill-down

**Lane:** lead
**Requirements:** VIEW-7, REVW-5
**Depends on:** ST-16, ST-19
**Status:** done

Spec-check, diff, verify, findings, usage and steps for a story.

### ST-22 The traceability map

**Lane:** lead
**Requirements:** TRACE-1, TRACE-2, TRACE-3, TRACE-4
**Depends on:** ST-19
**Status:** done

Requirements by stories and tests, live, with drill-down.

## Milestone 6: the combined lane view

Milestone 5 is Context Graph's harness, planned in its own `docs/plan.md`.

### ST-23 The combined lane view

**Lane:** lead
**Requirements:** JOIN-1, JOIN-2, JOIN-3, JOIN-4
**Depends on:** ST-21
**Status:** done

With Context Graph installed: understanding, cards owed and rules per lane.

## Milestone 7: teams

Several people in one repository, each with their own agents, coordinated through GitHub with no server (spec 16). code-kit hub (private) plugs in later through the provider command.

### ST-24 The team in the config

**Lane:** lead
**Requirements:** TEAM-1
**Depends on:** ST-23
**Status:** done

`team.techLead`, `team.staleDays`, `team.provider` and `lanes.<name>.owners` in the config, validated, in the README's table, and reported by `check`. The developer's handle from `gh api user`, cached for the session.

### ST-25 The provider interface and the GitHub provider

**Lane:** lead
**Requirements:** TEAM-2, TEAM-3, TEAM-8
**Depends on:** ST-24
**Status:** done

`hooks/lib/team.mjs`: the interface, the built-in GitHub provider (claims as `refs/code-kit/claims/<story>`, pushed atomically; intents as issues labelled `code-kit:intent`, moved to discussions in ST-31; state read at most once a minute, cached in `.claude/state/team.json`), and a provider command for anything else. Unreachable, it fails open and says so once. `code-kit team [--json]`, `team claim|release <story>`. End-to-end tests with two clones of one bare repository; the GitHub API is stubbed.

### ST-26 Ownership, claims and leases enforced

**Lane:** lead
**Requirements:** TEAM-1, TEAM-4
**Depends on:** ST-25
**Status:** done

The hooks refuse another developer's agent editing the tech lead's paths (raise an intent instead), dispatching a story in a lane someone else owns, dispatching a story someone else claimed, and editing a path another person's claim leases, each naming who and what to do. A dispatch claims the story with the lease the lead gives it; making its branch claims it too; the lease grows with each commit by what the branch changed; a merge releases it.

### ST-27 Intents

**Lane:** lead
**Requirements:** TEAM-5
**Depends on:** ST-25
**Status:** done

`code-kit intend "<what and why>" --touches <globs>` raised an issue labelled `code-kit:intent` (a discussion since ST-31); `intend agree|drop <id>` is the tech lead's answer, which the hooks refuse from any agent. (The band and Team tab show intents in ST-30.)

### ST-28 Since you last looked

**Lane:** lead
**Requirements:** TEAM-6
**Depends on:** ST-25
**Status:** done

`code-kit team since [--json] [--peek]`: by person, in plain sentences, what was pushed, branched, opened, merged, reviewed, intended, agreed or dropped (GitHub's repository events), and claimed or released (the claims against those you last saw), since you last read it; the first time, the last day.

### ST-29 Stale claims

**Lane:** lead
**Requirements:** TEAM-9
**Depends on:** ST-26
**Status:** done

A claim with nothing on it (claimed, or its branch pushed) for `team.staleDays` working days is stale: `team` marks it, `team keep <story>` restarts its clock, the tech lead releases or reassigns it (`team reassign <story> <handle>`, never through an agent), and a refusal it causes says it's stale. (The band's Keep and Release are in ST-30.)

### ST-30 The Team tab and team lines in the band

**Lane:** lead
**Requirements:** TEAM-7
**Depends on:** ST-27, ST-28, ST-29
**Status:** done

A Team tab: each person with their claims, branches, pull requests and intents, what touches yours, and "since you last looked" at the top. The band names only what needs you: a collision, an intent touching what you own, a stale claim of yours, or a review you own.

### ST-31 Intents as discussions

**Lane:** lead
**Requirements:** TEAM-5
**Depends on:** ST-27
**Status:** done

Intents move from issues to discussions in the Intents category, through GitHub's GraphQL API (`gh api graphql`): raise, list, and the tech lead's agree, drop or duplicate (resolved, outdated, duplicate). A missing category says how to add it. `team since` reads intents raised and closed from the discussions.

### ST-32 Decision records

**Lane:** lead
**Requirements:** TEAM-10
**Depends on:** ST-31
**Status:** done

`code-kit intend record <id>` writes the agreed intent to `docs.decisions` as a numbered decision record from the discussion's facts. Agreeing in the pane prompts the tech lead's lead to record it, commit it on a branch and open a pull request.

### ST-33 CODEOWNERS from the config

**Lane:** lead
**Requirements:** TEAM-11
**Depends on:** ST-24
**Status:** done

`code-kit team codeowners [--write]`: the tech lead for the tech lead's paths, each owned lane's owners for its paths.

### ST-34 The plan on a Project board

**Lane:** lead
**Requirements:** TEAM-12
**Depends on:** ST-29
**Status:** done

`team.board` in the config; `code-kit team board` mirrors stories as draft items with Lane, Claimed by, Stale and State fields through `gh project`, editing only what changed since the last sync; the mod syncs it at most every 10 minutes.

### ST-35 The Team pane

**Lane:** lead
**Requirements:** TEAM-7
**Depends on:** ST-30
**Status:** done

`/team` opens the team's own pane in place of the Lanes pane's Team tab: a header naming the tech lead, you and the provider in its own words, and tabs for People, Since you looked, Claims (Keep, Release, and Reassign for the tech lead), Intents (Agree, Drop), Drift (only with a provider that checks for it) and Setup. The band's Team buttons open it on the tab their line is about.

### ST-36 Team init

**Lane:** lead
**Requirements:** TEAM-13
**Depends on:** ST-24
**Status:** done

`code-kit team init` shows, then (`--write`) writes, the team section and lane owners, and says what GitHub still needs; `--off` makes the project one developer's again. `/code-kit:team-init` asks the person and runs it; `/code-kit:init` offers it only when other developers work in the repository. The GitHub provider's state names itself and lists what's missing.

## Milestone 8: the lead at the helm

### ST-37 The lead decides inside the guardrails

**Lane:** lead
**Requirements:** HELM-1, HELM-2, HELM-3, HELM-4, HELM-5, HELM-6
**Status:** done

Refusals tell a lane what the lead decides, with no command for the person; `requests --json` marks each request the lead's or the person's; `approve --delegated` takes a package for a story, with the npm registry rules for npm's packages only; `next` returns `decide` while a lane waits on the lead, and the loop prompts `/code-kit:decide`; the band shows only the person's decisions, and the mod no longer approves within the delegated rules for the lead. Init proposes the split; the lead and lane templates, and the dispatch, review and next skills, send lanes to the lead.

### ST-38 A lean lead

**Lane:** lead
**Requirements:** LEAN-1, LEAN-2, LEAN-3
**Status:** done

Lanes write their full report to `.claude/state/reports/<branch>.md` and hand back a few lines, required by the stop hook; the lane template stops progress messages; the review, dispatch and decide skills read the report when they need it; `harness.compact.milestone` compacts the lead's context when a milestone finishes, asked by default.

## Milestone 9: code-kit 1.0, phase 1: a neutral record and adapters

Specs 36 to 38. The same in both 1.0 maps (`docs/code-kit-1.0-spec-map.html`, `docs/code-kit-1.0-spec-map-any-lead.html`). The record moves first behind one module of paths, then the hooks go through adapters, then the migration, which needs both.

### ST-39 One module names every record path

**Lane:** lead
**Requirements:** DIR-2
**Depends on:** none
**Size:** medium
**Slice:** The project's own folder
**Status:** done

Every path under `.claude/` that the record uses comes from one module, for the old layout only so far; nothing else spells one. The units test that searches for literal paths. No behaviour changes: `npm test` passes unchanged.

### ST-40 The record in `.code-kit/`, and the old layout beside it

**Lane:** lead
**Requirements:** DIR-1, DIR-3, DIR-5, DIR-6, DIR-7
**Epic:** record-migration
**Scenarios:** migration/worktrees
**Depends on:** ST-39
**Size:** large
**Slice:** The project's own folder
**Status:** done

The module gives both layouts and the project's layout (`new`, `old`, `both`, `none`); init writes the new layout with its `.gitignore` and `.gitattributes`; a project in the old layout behaves as on 0.46 and is told a migration is due; `both` refuses writes. `test/hooks.test.mjs` runs against a fixture in each layout.

### ST-41 The hooks protect the new paths, and lanes' worktrees move

**Lane:** lead
**Requirements:** DIR-4, DIR-8
**Epic:** record-migration
**Scenarios:** migration/worktrees
**Depends on:** ST-40
**Size:** large
**Slice:** The project's own folder
**Status:** done

Every protection of the old paths applies to the new; lanes' worktrees are made at `.code-kit/worktrees/lane-<lane>`; writing the layout code-kit isn't reading is refused.

### ST-42 The act and the answer

**Lane:** lead
**Requirements:** ADPT-1, ADPT-2, ADPT-7
**Depends on:** none
**Size:** large
**Slice:** Agent tools as adapters
**Status:** done

The neutral act and answer, and Claude Code's adapter turning its input into acts and answers into exit codes and output. An unreadable `before` is refused.

### ST-43 Every hook through Claude Code's adapter

**Lane:** lead
**Requirements:** ADPT-3, ADPT-4
**Depends on:** ST-42
**Size:** large
**Slice:** Agent tools as adapters
**Status:** done

Every hook's rules take the act; the project, model and usage limit come through it; nothing outside the adapters reads a tool's input, environment or transcript. `test/hooks.test.mjs` passes unchanged.

### ST-44 What a tool supplies, and which tool acted

**Lane:** lead
**Requirements:** ADPT-5, ADPT-6, ADPT-8
**Depends on:** ST-43
**Size:** medium
**Slice:** Agent tools as adapters
**Status:** done

`code-kit adapters` lists agent tools and what each supplies; sessions, the event log and approvals record the tool; running a hook entry from a shell is refused.

### ST-45 `code-kit migrate`: the dry run and the refusals

**Lane:** lead
**Requirements:** MIG-1, MIG-2, MIG-8
**Epic:** record-migration
**Scenarios:** migration/paused
**Depends on:** ST-41, ST-44
**Size:** medium
**Slice:** Moving a project to 1.0
**Status:** done

The dry run lists every move and what would refuse it; `--apply` refuses while anything is in flight, and for a lane agent.

### ST-46 `code-kit migrate --apply`: the move, the wiring, finishing

**Lane:** lead
**Requirements:** MIG-3, MIG-4, MIG-5, MIG-7
**Epic:** record-migration
**Scenarios:** migration/evidence, migration/paused
**Depends on:** ST-45
**Size:** large
**Slice:** Moving a project to 1.0
**Status:** done

The journal, the moves in order, the wiring rendered again, the one commit; an interrupted move carries on; sessions and `next` say a migration is due. Raises `INSTRUCTIONS_VERSION`.

### ST-47 Other clones, the cloud machine and the hub follow

**Lane:** lead
**Requirements:** MIG-6
**Epic:** record-migration
**Scenarios:** migration/evidence
**Depends on:** ST-46
**Size:** medium
**Slice:** Moving a project to 1.0
**Status:** done

A clone that pulled the migration moves only its local records; the cloud machine's status and the hub client read the new layout. Run on one of the person's own projects before the phase is called done.

**Phase 1 verification, 14 December 2026.** The hook suite runs the old layout and includes `test/phase-one.mjs` for setup, lane work, migration refusals, recovery after a locked worktree, and a second clone. An isolated clone of Code-Kit at `50143be`, configured for the lead lane described above, completed all eight migration steps in one commit. All 47 stories and the same 236 pre-existing traceability issues were readable on both sides. No issue named a phase-one story or a requirement from specs 36 to 38. The original checkout and other projects were left in place.

## Milestone 10: code-kit 1.0, phase 2: managed Codex lanes

The shared work in specs 39 and 40. Codex runs as a managed process. Claude Code continues to dispatch its lane agents with the Agent tool.

### ST-48 Check the Codex CLI protocol and guard multi-file edits

**Lane:** lead
**Requirements:** CODEX-1, WIRE-3
**Depends on:** ST-44
**Size:** large
**Slice:** Codex lanes
**Status:** done

Test the installed CLI in an isolated project. Route patches, commands and hand-back messages through the existing rules. List both tools and their capabilities.

### ST-49 Render project wiring and verify hook trust

**Lane:** lead
**Requirements:** WIRE-1, WIRE-2
**Depends on:** ST-47, ST-48
**Size:** medium
**Slice:** Instructions for every tool
**Status:** done

Render instructions from the shared template. Preserve project content. Refuse launch when the required hooks are missing, disabled or untrusted.

### ST-50 Run a story through the checked hand-back

**Lane:** lead
**Requirements:** CODEX-2, CODEX-3
**Depends on:** ST-49
**Size:** large
**Slice:** Codex lanes
**Status:** done

Claim one lane, use its worktree and branch, bind the CLI session, collect both reports and require guarded commits and normal Stop validation. Preserve interrupted work for recovery.

## Milestone 11: interchangeable project leads

The person chose the any-lead roadmap on 14 December 2026. The same checkout can move between Claude Code and Codex repeatedly. The project record owns continuity.

### ST-51 Transfer one lead role and its current work

**Lane:** lead
**Requirements:** CONT-1, CONT-2
**Epic:** lead-continuity
**Scenarios:** handover/transfer
**Depends on:** ST-49, ST-50
**Size:** large
**Slice:** Interchangeable project leads
**Status:** done

Use the existing session election in both tools. Deliver the handover with the first prompt. Rebuild the brief from Git, replay, claims, queues and the current plan. Keep lead guidance in a shared template.

### ST-52 Keep decisions and checkpoints with their stream

**Lane:** lead
**Requirements:** CONT-3, CONT-4
**Epic:** lead-continuity
**Scenarios:** handover/recover
**Depends on:** ST-51
**Size:** medium
**Slice:** Interchangeable project leads
**Status:** done

Follow ownership through switches, simultaneous starts, quota interruptions and stale sessions. Preserve the origin of each decision, private tasks and active work.

### ST-53 Prove the return trip on the installed Codex CLI

**Lane:** lead
**Requirements:** CONT-5
**Depends on:** ST-52
**Size:** medium
**Slice:** Interchangeable project leads
**Status:** done

Start from a Claude checkpoint with a dirty, interrupted lane. Check the context sent by the installed CLI, save the new checkpoint in the real thread and return the role with the file intact.

## Milestone 12: run the project from either tool

### ST-54 Run a managed Claude or Codex lane

**Lane:** lead
**Requirements:** PROC-1, PROC-2
**Depends on:** ST-50, ST-53
**Size:** large
**Slice:** Lanes as processes
**Status:** done

Start either process in the claimed lane. Apply the same story, ownership, proof, branch and hand-back checks. Test the installed CLIs in isolated projects.

### ST-55 Advance the plan through the active lead

**Lane:** lead
**Requirements:** ENGINE-1, ENGINE-2
**Epic:** lead-continuity
**Scenarios:** handover/stop
**Depends on:** ST-54
**Size:** large
**Slice:** Interchangeable project leads
**Status:** done

Expose the scheduled action. Let a Codex lead continue after a verified change. Honour pauses and person-only decisions. Cancel the old loop on transfer and preserve the evidence of interrupted work.

### ST-56 Render the skill catalogue for both tools

**Lane:** lead
**Requirements:** SKILL-1, SKILL-2
**Depends on:** ST-55
**Size:** medium
**Slice:** Skills for every tool
**Status:** done

Translate the existing plugin sources and install the project skills with the managed instructions. Refuse conflicts and preserve edits.

### ST-57 Read a live board in the terminal

**Lane:** lead
**Requirements:** BOARD-1, BOARD-2
**Epic:** lead-continuity
**Scenarios:** live-board/state, live-board/watch
**Depends on:** ST-55
**Size:** medium
**Slice:** Terminal board
**Status:** done

Project progress, decisions, lanes, queue and log through the shared panel code. Support a single read, a stream view and continuous refresh.

## Milestone 13. Keep product behaviour under contract

### ST-58 Define the product before planning work

**Lane:** lead
**Requirements:** MODEL-1, MODEL-2
**Epic:** product-contracts
**Scenarios:** change-impact/scope
**Depends on:** ST-57
**Size:** large
**Slice:** Product contracts
**Status:** done

Read native and mapped manifests. Trace owners, approved scenarios, shared contracts and obligations from a proposed change to every affected feature.

### ST-59 Bind proof and keep story work focused

**Lane:** lead
**Requirements:** MODEL-3, EPIC-1, EPIC-2
**Epic:** product-contracts
**Scenarios:** change-impact/binding, integrated-delivery/focused
**Depends on:** ST-58
**Size:** large
**Slice:** Focused handoff
**Status:** done

Carry stable epic and scenario IDs in the plan. Enforce ownership and targeted regression proof before a provisional handoff.

## Milestone 14. Accept the integrated outcome

### ST-60 Verify and land the reviewed candidate

**Lane:** lead
**Requirements:** EPIC-3, EPIC-4
**Epic:** product-contracts
**Scenarios:** integrated-delivery/land, integrated-delivery/resume, integrated-delivery/accept
**Depends on:** ST-59
**Size:** large
**Slice:** Integrated evidence
**Status:** done

Gate grouped merges on complete, attributable evidence. Reuse matching successful work across reviews and recover interrupted checks.

### ST-61 Show the next decision

**Lane:** lead
**Requirements:** EPIC-5
**Epic:** product-contracts
**Scenarios:** validation-decision/decision
**Depends on:** ST-60
**Size:** medium
**Slice:** Lead and board
**Status:** done

Show the affected scenarios, coverage, remaining decisions and repeat reasons from the same record in the scheduler and terminal board.

### ST-62 Plan epic validation during setup and compare repeated work

**Lane:** lead
**Requirements:** EPIC-2, EPIC-3, EPIC-6
**Epic:** validation-setup
**Scenarios:** integrated-delivery/focused, integrated-delivery/land
**Depends on:** ST-61
**Size:** medium
**Slice:** Epic validation
**Status:** done

Show which checks run per story and per epic before activating new or existing projects. Keep lane instructions aligned with enforcement. Compare the same three reviews and grouped merge under both policies.

## Milestone 15. Prepare existing projects for 1.0

### ST-63 Detect dependencies on the old record before migration

**Lane:** lead
**Requirements:** MIG-1, MIG-10
**Epic:** record-migration
**Scenarios:** migration/preflight
**Depends on:** ST-46, ST-49, ST-56
**Size:** medium
**Slice:** Migration preflight
**Status:** done

Report scripts and checks that depend on old paths, placement rules that reject the new record and ignore rules hiding agent files. Refuse an unsafe move before opening a journal.
