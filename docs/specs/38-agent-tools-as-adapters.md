# 38. Agent tools as adapters

**Status:** draft
**Outcome:** code-kit's rules judge what an agent does, not what Claude Code calls it: each agent tool reaches the rules through an adapter that turns its hook input into one neutral act and turns the rules' answer back into that tool's form. Claude Code's becomes the first adapter, with every rule behaving exactly as it does today, so Codex (spec 39) is one more adapter and no change to the rules.
**Actors:** the agent tools (Claude Code now, Codex in spec 39), which run code-kit's hooks; the rules in the core; the event log, sessions and approvals, which record which tool acted
**Depends on:** 04-cards-and-commands (the refusals), 19-lead-at-the-helm (sessions), 26-durable-lanes (the event log), 36-the-projects-own-folder; every hook

Every hook today starts by reading Claude Code's JSON from stdin, and the rules read its fields directly: `tool_input.file_path`, `agent_id`, `session_id`, `CLAUDE_PROJECT_DIR`, and Claude's transcript for the model and a usage limit's reset. Codex's hooks are close (the same event names, exit 2 to refuse, `session_id`, `cwd`, `transcript_path`), but its edits arrive as one `apply_patch` call naming several files in patch text, it has no hook for making a worktree, its `Stop` takes JSON to continue, and its transcript is a different format. If the rules keep reading Claude's fields, each of those differences becomes a branch inside the rules. An adapter per tool keeps them out.

## Decisions

| Date       | Decision                                                                                                                                        | Why                                                                                                                                                               |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-13 | Written from Claude Code's hooks and Codex's published hook reference (learn.chatgpt.com/docs/hooks, read 13 Dec 2026), before the Codex spike  | The person's call; the two tools' hooks share their shape, and spec 39 starts with the spike, which can amend this spec                                           |
| 2026-12-13 | The rules see one neutral **act** per hook event, and answer with one neutral **answer**; only adapters read a tool's input or write its output | The rules stay one set, judged once; a tool's quirks live in one file                                                                                             |
| 2026-12-13 | An edit touching several files is one act with every path; the act is refused if any path is                                                    | Codex's `apply_patch` changes several files at once; refusing only some of them would leave a half-applied patch                                                  |
| 2026-12-13 | Agent-tool adapters live with code-kit's other adapters, under `hooks/lib/adapters/`                                                            | `AGENTS.md`'s rule: the core never names another tool                                                                                                             |
| 2026-12-13 | Claude Code's adapter keeps today's wiring and behaviour exactly; `test/hooks.test.mjs` is the proof, run unchanged                             | A refactor of every hook must not change one refusal                                                                                                              |
| 2026-12-13 | A before-act hook that can't read its tool's input refuses the call                                                                             | Today a malformed input throws and the call goes through. With more than one tool and tool versions moving, failing open would let an unread call past every rule |

## In scope

- The act and the answer, for every event code-kit wires today.
- Claude Code's adapter, and every hook going through it.
- Reading the project, the model and a usage limit through the adapter, not from Claude's environment and transcript.
- Which tool acted, in sessions, the event log and approvals.
- What a tool's adapter supplies, and saying what code-kit can't do for a tool that lacks an event.

## Out of scope

- Codex's adapter, its wiring and `apply_patch`'s parsing: spec 39.
- Starting lanes as processes: spec 41.
- The mod: it reads the CLI and stays Claude Code's.

## Data

The **act**, what every rule receives:

| Field        | Holds                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `tool`       | the agent tool, `claude` or `codex`                                                                                            |
| `event`      | `session-start`, `session-end`, `prompt`, `before`, `after`, `failed`, `stop`, `agent-stop`, `worktree`                        |
| `session`    | the session's id                                                                                                               |
| `agent`      | for a sub-agent's act, `{ id, type }`; else null                                                                               |
| `project`    | the main checkout, as the tool gives it (Claude's `CLAUDE_PROJECT_DIR`, else the `cwd`)                                        |
| `cwd`        | the folder the act runs in                                                                                                     |
| `call`       | for `before`, `after` and `failed`: `{ kind, paths, command, agent, raw }`, below                                              |
| `prompt`     | for `prompt`: the person's text                                                                                                |
| `source`     | for `session-start`: `startup`, `resume`, `clear` or `compact`                                                                 |
| `model`      | the model, when the tool gives it                                                                                              |
| `stoppedOn`  | for `stop` and `agent-stop`: null, or `{ error, resetsAt }` when the turn ended on an API error (a usage limit with its reset) |
| `transcript` | the transcript's path, read only by the adapter                                                                                |

A **call**'s `kind`: `write` (an edit or new file, `paths` each file), `shell` (`command` the command line), `agent` (starting a sub-agent, `agent` its type and prompt), `read`, or `other` (any other tool, by its name). `raw` is the tool's own input, for the event log only.

The **answer**: `allow`; `refuse` with the reason; `context` with text added to the agent's next turn; or, for `stop` and `agent-stop`, `continue` with the prompt that carries the turn on. For `worktree`, the path. The adapter renders each in its tool's form: for Claude Code, exit 2 with the reason on stderr to refuse, as today.

## Requirements

### ADPT-1 One act per event

Every hook event code-kit wires reaches the rules as one act (Data). Each wired Claude Code event maps to one: `SessionStart` to `session-start`, `SessionEnd` to `session-end`, `UserPromptSubmit` to `prompt`, `PreToolUse` to `before`, `PostToolUse` to `after`, `PostToolUseFailure` to `failed`, `Stop` to `stop`, `SubagentStop` to `agent-stop`, `WorktreeCreate` to `worktree`. A write tool (`Edit`, `MultiEdit`, `Write`, `NotebookEdit`) is a `write` with its file, `Bash` a `shell`, `Agent` and `Task` an `agent`.

**Acceptance**

- Given Claude Code's `PreToolUse` input for `Write` on `src/a.ts`, when the adapter reads it, then the act is `before` with a `write` call whose `paths` are `["src/a.ts"]` made absolute.
- Given an act with a `write` call naming two files, when one is outside the lane's paths, then the act is refused, naming that file.

### ADPT-2 Answers in the tool's form

The rules answer every act with one answer (Data), and the adapter renders it in the tool's form. Claude Code's adapter renders a refusal as exit 2 with the reason on stderr, `context` and `continue` as Claude Code takes them today, and a worktree as its path, so every message an agent sees is word for word what it is today.

**Acceptance**

- Given every refusal checked in `test/hooks.test.mjs`, when run through Claude Code's adapter, then each exits 2 with the same text.

### ADPT-3 The rules read no tool's input

No file in the core outside `hooks/lib/adapters/` reads a hook's stdin, a tool's input fields (`tool_input`, `tool_name`, `agent_id`, `agent_type`, `session_id`, `transcript_path`, `agent_transcript_path`, `hook_event_name`), a tool's environment (`CLAUDE_PROJECT_DIR`) or a tool's transcript. The project, the model and a usage limit's reset (CLOUD-8, today read from Claude's transcript) come in the act.

**Acceptance**

- Given the code, when the units test searches `hooks/` and `bin/` outside `hooks/lib/adapters/` and the tests for those names, then it finds none.
- Given a lane's turn ending on Claude's usage limit, when `agent-stop` reaches the rules, then `stoppedOn` carries the reset, and the machine's status (CLOUD-8) shows it as it does today.

### ADPT-4 Claude Code is the first adapter

Claude Code's hooks run through its adapter, wired as today in `hooks/hooks.json`, and every rule behaves exactly as on 0.46: the whole of `test/hooks.test.mjs`, which feeds Claude Code's own input, passes unchanged, and the mod's tests pass.

**Acceptance**

- Given the adapter in place, when `npm test` runs with the tests as they were before this spec, then every test passes.

### ADPT-5 What a tool supplies

Each adapter says which events its tool supplies and which call kinds it can refuse before they run. Where a tool lacks one a feature needs, the feature says so rather than failing quietly: `code-kit adapters` lists each agent tool with the versions it was checked against and what it supplies, and a session in a tool lacking an event code-kit needs for that session's role is told what it won't get, once, as it starts (a tool with no `worktree` event can't give a lane agent its lane's worktree as a sub-agent; spec 41 starts it as a process instead).

**Acceptance**

- Given `code-kit adapters`, then Claude Code is listed with every event in ADPT-1 and `write`, `shell` and `agent` refusable before they run.
- Given an adapter whose tool lacks `worktree`, when a session in that tool starts as a lead, then it is told lane agents can't be started as its sub-agents, and what starts them instead.

### ADPT-6 Which tool acted

Sessions (SESS-1), the event log (DUR-1), approvals given and requests record the act's `tool`. Records written before this spec, which have none, read as `claude`. `code-kit sessions`, `replay` and `requests` show the tool beside each.

**Acceptance**

- Given a Claude Code session editing a file, when `code-kit replay` runs, then the act shows `claude`.
- Given an event log written on 0.46, when it is replayed, then every act shows `claude`.

### ADPT-7 An unreadable call is refused

A `before` act whose input the adapter can't read (not JSON, a field missing, a tool it doesn't know) is refused, saying the adapter couldn't read the call, which tool and version it was, and that code-kit may not support that version yet. Other events that can't be read are logged and let through, since they can't stop a call anyway.

**Acceptance**

- Given `PreToolUse` input that isn't JSON, when the hook runs, then it exits 2, naming the adapter and the problem.
- Given `PostToolUse` input that isn't JSON, then the hook exits 0 and the event log records the unreadable input.

## Threat model

- **Sensitive:** the hook path is how every rule is enforced; whatever reaches the rules decides what an agent may do.
- **Who might attack it:** a lane agent that runs a hook's entry itself with input it wrote (claiming to be the lead, or another session), or that uses a tool the adapter doesn't know to write files the rules never see.
- **Trust boundary:** the adapter's input. Only the agent tool, running its own hooks, supplies it.

## Security requirements

### ADPT-8 An agent can't feed the rules

A shell command that runs one of code-kit's hook entries or adapters is refused, saying hooks run only from the agent tool. A call of `kind` `other` is judged by the rules for any paths it names, and a tool name an adapter doesn't know that writes files is refused as unreadable (ADPT-7).

**Acceptance**

- Given a lane agent, when it runs `echo '{…"session_id":"lead"…}' | node hooks/guard-paths.mjs`, then the command is refused.
- Given a tool call named `MultiWrite` the adapter doesn't know, with a `file_path` in its input, then it is refused as unreadable.

## Open questions

| Question                                                                                                                                                               | Owner           | Blocks  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------- |
| Codex's hook reference doesn't say whether hooks run under `codex exec`, or how its hook trust applies there. The spike (spec 39) answers it; ADPT-5 lists the result. | the Codex spike | spec 39 |
