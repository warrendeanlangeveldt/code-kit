# 42. The lead engine and project continuity

**Status:** Continuity and turn scheduling implemented on the multi-agent branch, 14 December 2026

**Decision:** The project can change its lead tool or model throughout its lifetime. The incoming lead resumes from the project record.

**Depends on:** 05, 15, 20, 23, 26, 31, 36, 38 and 40.

The person can start in Claude Code, continue in Codex after a usage limit and return to Claude Code. Both use the same local checkout and its linked worktrees. The CLI and hooks identify sessions through the tool adapters. The model name is descriptive only. The choice of lead does not select the model for a lane.

## Requirements

### CONT-1 One active lead per stream

Keep the existing session election, stream membership and main checkout rules. Serialise competing starts and switches. A person can send `code-kit lead` as the entire message in the chosen interactive session. An optional stream name selects the stream. The Claude skill and the band's action use the same election. A shell read of `code-kit lead` cannot move the role.

**Acceptance**

- Starting a second session leaves a healthy lead in place. The person can transfer the role in either direction with both sessions open.
- The former lead becomes a working session. It cannot dispatch another lane, change the main checkout through guarded writes or replace the checkpoint. The selected stream keeps its place in the order for the main checkout.
- A managed lane cannot take the lead. A nested prompt cannot elect a lead. A handover never starts a process or changes the selected provider.

### CONT-2 The next lead gets the work

Both generated instruction files tell the lead to save a checkpoint when accepting the goal and as progress changes. `code-kit lead checkpoint [--story ST-n] -- "text"` is restricted to the current session. Keep the last successful turn excerpt across an observed quota error. Apply the event log's masking rules and 300-character bound. Exclude transcripts and raw user messages.

**Acceptance**

- The first message after a transfer receives the goal, progress, last turn, branch and edits, active work, recorded tests and commits, unresolved actions, decisions and next plan step. When no checkpoint exists, show the available evidence without guessing the goal.
- The prompt is bounded. `code-kit lead --json` reads current facts again. Dirty lane worktrees list the actual files, including untracked files after an interrupted run. A handover preserves edits, claims, reports, reviews, deferrals and queue and loop pauses.
- The prompt hook stays inside its time limit on a project of any size. A brief that isn't ready within the budget is replaced by a note to run `code-kit lead --json`. Either way the handover is marked delivered, so a slow brief is never rebuilt on the next prompt. With `--auto`, the loop's first step is then read when the turn ends.
- Recorded text is evidence. An approval remains subject to its normal scope and expiry. A handover cannot approve, merge, claim, repeat or complete a story. The Claude band rechecks ownership before prompting and honours the project pause on startup.

### CONT-3 Decisions follow the work

On the new layout, stamp lead questions and approval requests with their stream. Use the dispatching lead's stream for managed lane requests. Resolve the current owner when reading a decision. Keep the origin in the existing append-only logs.

**Acceptance**

- The new lead can see pending questions and requests. Repeating the same open question preserves its id. An answer is available after the return switch and a dismissed request stays dismissed.
- The audit log names the tool that recorded each new grant. Returning to another tool leaves the original grant and expiry intact.
- Private working tasks retain their questions and leases. A change in one stream leaves other leads alone. A session returning to a stream recovers its checkpoint.
- Older records without a lead scope keep their original session ownership.

### CONT-4 Recover after interruption

When a session ends or its 15-minute liveness window expires, the next eligible session can take over. An already open, unassigned working session can resume on a short continuation message. If a live lead has a recorded usage-limit failure, the same message can switch while it is idle and the reset time, when known, is still ahead. Other live switches require the person's explicit choice.

**Acceptance**

- Two simultaneous starts elect a single lead. An old session returning later cannot silently replace it.
- A working session with a private task keeps it. The other tool can continue without the previous tool writing a final message.
- Recovery is driven by a person using the next session. No provider polling, paid calls or background retries are necessary.

### CONT-5 Exercise the installed CLI

Use the existing offline wire test to check a trusted project with the installed Codex CLI. Verify that the first outgoing request actually includes the previous lead's checkpoint, that the command uses the same thread as the hooks and that the returning lead reads the new checkpoint and last reply.

### CONT-6 Name the app terminal a session runs in

An app that launches a tool for the person, such as code-kit Studio, sets `CODE_KIT_TERMINAL` to the id of the terminal it started. The tool's hooks inherit it, and the session's record keeps it as `terminal`, so an app can tie a session whose id the tool chooses itself (Codex's thread) to its own terminal, then resume or hand over that session by its real id.

**Acceptance**

- A session started with an id-shaped `CODE_KIT_TERMINAL` records it; `code-kit sessions --json` includes it with the session's `tool`.
- A later act from another named terminal records the new one at once. A new launch without one, or with a value that isn't id-shaped, records none.
- Lane processes never inherit the launching session's terminal. The installed Codex CLI passes it to its hooks (CONT-5's run).

### ENGINE-1 Select one action from the shared plan

`code-kit lead step --json` reads the current lead and runs the same scheduler, in-flight filtering and step selection used by the Claude mod. Return the step, explanation, prompt when available and whether the autonomy setting allows action. Read the selected worker tool separately from the lead's tool.

- A person can send `code-kit lead [stream] --auto [--tool claude|codex]` as a message to a Codex lead. The default worker uses the lead tool. A terminal read never starts the cycle.
- For dispatch, use the checked process runner. Continue to review after hand-back. Offer a merge only for a reviewed queue head when the base delegates it. The existing command rechecks the branch, tests and delegation at merge time.
- The lead can also handle its own stories, delegated decisions, reconciliation and promotions. Keep setup, rules, design approvals and updates under explicit control.

### ENGINE-2 Stop at a boundary and preserve the handover

After the normal Stop checks succeed, read the project again. Continue within the current thread only while the step changes and the lead still owns this cycle. Keep one cycle token per turn and compare it under the session lock. The Claude mod retains its own timers.

- Stop on a pause, a blocking person-only decision, a stale claim, unowned local edits, an unresolved non-repeatable lead act, a wait or an unchanged step. Keep replay's classification of repeatable checks. Use `code-kit reconcile lead --act <id> --found done|not-done --how "<evidence>"` for an inspected lead action.
- A new human prompt, restart or transfer cancels the previous cycle. The incoming session receives the project's checkpoint and evidence. It cannot inherit permission to continue automatically.
- An idle Codex thread does not poll in the background. After a waiting condition clears, the person can start a new automatic turn.

## Evidence and scope

`test/lead.mjs` exercises both sets of hooks and the CLI in a disposable Git project. `test/codex-cli.mjs` checks the Codex process with an isolated home and a local Responses endpoint. The installed Claude CLI loads the actual plugin against a local Messages endpoint and receives the Codex checkpoint. The plugin test runner also checks a change of owner during the loop lease. These tests do not evaluate live model reasoning.

`test/claude-cli.mjs` takes a checked Claude lane through review and delegated merge using Codex hook events. `test/codex-cli.mjs` checks continuation and revalidation inside the installed Codex thread. Automatic selection by price, provider capacity or remaining quota is a separate roadmap phase.
