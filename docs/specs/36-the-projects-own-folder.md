# 36. The project's own folder

**Status:** built, checked in `test/hooks.test.mjs`, `test/phase-one.mjs` and `test/units.test.mjs`
**Outcome:** A project's code-kit record (its config, its approvals and their log, its state and its lanes' worktrees) lives in one folder that belongs to no agent tool, so Claude Code and Codex read and write the same record, and a tool's own folder holds only what wires that tool to code-kit.
**Actors:** the person; the lead and the lanes, in whichever tool they run; every hook and CLI command that reads or writes the record; init, which writes the wiring
**Depends on:** 03-approve-review-merge (the approval log), 17-onboarding (init, the instructions), 20-lean-lead (worktrees), 26-durable-lanes (the event log), 31-streams-and-platform, 32-a-project-on-a-cloud-machine

Today everything code-kit keeps is under `.claude/`: the config, the approval log, the approvals, about 50 kinds of state and the lanes' worktrees. That folder is Claude Code's. A Codex session in the same project would have to read Claude's folder for its rules, and nothing would say which files are code-kit's record and which are Claude's settings. Moving the record into `.code-kit/` makes it neutral; `.claude/` and `.codex/` keep only the wiring each tool needs (its hooks, its agents, its instructions), which code-kit renders from the record and can always render again.

## Decisions

| Date       | Decision                                                                                                                       | Why                                                                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-13 | The record moves to `.code-kit/` at the project's root                                                                         | Neutral between tools, visible, and named after the product. A tool's folder holds only that tool's wiring                                                        |
| 2026-12-13 | `.code-kit/` carries its own `.gitignore` and `.gitattributes`, which code-kit writes and keeps                                | The project's own `.gitignore` is never edited again by code-kit; what is committed and what isn't is decided in one place, next to the files                     |
| 2026-12-13 | The config and the approval log are committed; approvals, state and worktrees aren't                                           | As today: the rules and their history are shared and reviewed; what one machine is doing right now isn't                                                          |
| 2026-12-13 | One module names every path in the record; nothing else builds one                                                             | About 60 paths are spelled out across 30 files today. One list makes the move one change, and the old layout one alternative of it                                |
| 2026-12-13 | A project in the old layout keeps working through every 1.x release, reading and writing the old paths, never a mix of the two | The person's projects move one at a time with `code-kit migrate` (spec 37); a project that isn't moved yet behaves exactly as on 0.46. The old layout goes in 2.0 |
| 2026-12-13 | Worktrees Claude Code makes for its own agents stay under `.claude/worktrees/`; only lanes' worktrees move                     | Those are Claude Code's, made by its Agent tool for agents that aren't lanes; code-kit only takes away the unchanged ones (LEAN-6)                                |

## In scope

- The layout of `.code-kit/`, and the one module that names its paths.
- Its `.gitignore` and `.gitattributes`.
- The hooks protecting the new paths as they protect the old.
- Lanes' worktrees under `.code-kit/worktrees/`.
- Reading and writing a project in the old layout, unchanged, through 1.x.
- Saying in every session of an old-layout project that a migration is due.

## Out of scope

- Moving a project from the old layout: spec 37.
- What the wiring in `.claude/` and `.codex/` says, and rendering `AGENTS.md`: spec 40. This spec only says the record isn't kept there.
- The specs, the plan, the standards and the design register: they stay where the config's `docs` and `designGate` say, as today.

## Data

The record, old and new:

| Holds                                  | Old (0.46)                               | New                               | Committed |
| -------------------------------------- | ---------------------------------------- | --------------------------------- | --------- |
| the config                             | `.claude/code-kit.json`                  | `.code-kit/config.json`           | yes       |
| init's draft config                    | `.claude/code-kit.draft.json`            | `.code-kit/config.draft.json`     | no        |
| the baseline of existing breaches      | `.claude/code-kit.baseline.json`         | `.code-kit/baseline.json`         | yes       |
| the approval log                       | `.claude/approval-log.jsonl`             | `.code-kit/approval-log.jsonl`    | yes       |
| approvals in force                     | `.claude/approvals/`                     | `.code-kit/approvals/`            | no        |
| state (every file and folder under it) | `.claude/state/`                         | `.code-kit/state/`                | no        |
| a lane's worktree                      | `.claude/worktrees/lane-<lane>`          | `.code-kit/worktrees/lane-<lane>` | no        |
| what git ignores in the record         | lines in the project's `.gitignore`      | `.code-kit/.gitignore`            | yes       |
| how the approval log merges            | a line in the project's `.gitattributes` | `.code-kit/.gitattributes`        | yes       |

`.code-kit/.gitignore` holds exactly `state/`, `approvals/`, `worktrees/` and `config.draft.json`. `.code-kit/.gitattributes` holds exactly `approval-log.jsonl merge=union`.

The wiring, which stays in each tool's folder and holds no record: `.claude/agents/<lane agent>.md`, `.claude/skills/<recipe>/`, code-kit's section of `CLAUDE.md`, and Claude Code's own settings. Codex's wiring is spec 40's.

A project's **layout** is `new` when `.code-kit/config.json` exists in its main checkout, `old` when only `.claude/code-kit.json` does, `both` when both do, and `none` when neither does.

## Requirements

### DIR-1 The record is in `.code-kit/`

A project in the new layout keeps its record where the Data table's New column says, in its main checkout, and nowhere else: every hook, every CLI command and the mod read and write those paths, and state is always the main checkout's, whichever worktree the act comes from, as today. Init on a project with no config writes the new layout.

**Acceptance**

- Given a new project, when init writes its config, then `.code-kit/config.json`, `.code-kit/.gitignore` and `.code-kit/.gitattributes` exist, and `.claude/code-kit.json` doesn't.
- Given a project in the new layout, when a lane approves a package, starts a story, is refused and hands back, then every file code-kit wrote is under `.code-kit/`, and nothing under `.claude/` changed except Claude Code's own files.
- Given a lane working in its worktree, when it records a spec-check report, then the report is in the main checkout's `.code-kit/state/spec-check/`.

### DIR-2 One module names every path

Every path in the record is named in one module of the core, for both layouts, and every hook, command and the mod gets its paths from it (the mod through the CLI, as it gets every fact). No other file in `hooks/` or `bin/` spells a path under `.claude/` or `.code-kit/` that the Data table lists.

**Acceptance**

- Given the code, when the units test searches `hooks/` and `bin/` (outside that module and the tests) for a literal path the Data table lists, then it finds none.

### DIR-3 Git keeps what it should

`.code-kit/.gitignore` and `.code-kit/.gitattributes` hold what the Data table says. Init writes them, and every hook and command that finds one missing or changed writes it again before it writes anything else in the record. Code-kit never writes the project's own `.gitignore` or `.gitattributes` in a project in the new layout.

**Acceptance**

- Given a project in the new layout, when `git status` runs after a lane's story, then state, approvals and worktrees aren't listed, and the approval log is.
- Given two branches that each added an entry to the approval log, when they merge, then both entries are kept and nothing conflicts.
- Given `.code-kit/.gitignore` deleted, when the next hook runs, then it is back as it was.

### DIR-4 The hooks protect the new paths

Every rule that protects a path in the old layout protects its new path the same way: an agent's edit or shell command that writes the config, the approval log, an approval or state is refused, saying the record is changed only through code-kit's commands, and naming the command; the CLI's own writes go through. A lane's worktree is made at `.code-kit/worktrees/lane-<lane>`, and every rule about where a lane may work treats that path as today's.

**Acceptance**

- Given a lane agent, when it writes `.code-kit/config.json` with an edit, or `echo {} > .code-kit/approvals/web/x` in a shell, then each is refused, naming the record and the command to use instead.
- Given the lead running `code-kit approve dayjs --lane web --reason "…"`, then the approval is written under `.code-kit/approvals/web/` and logged in `.code-kit/approval-log.jsonl`.
- Given a lane starting its story, when Claude Code asks for its worktree, then it gets `.code-kit/worktrees/lane-web`, and the lane's writes there pass the path rules as they did under `.claude/worktrees/`.
- Given every refusal of the old layout's protected paths in `test/hooks.test.mjs`, when run against a project in the new layout, then each refuses the new path.

### DIR-5 A tool's folder holds only wiring

In a project in the new layout, code-kit writes nothing under `.claude/` except the wiring the Data table names, and reads no record from there. Removing `.claude/agents/` and code-kit's section of `CLAUDE.md` loses nothing: init renders them again from the record.

**Acceptance**

- Given a project in the new layout after a story is built, reviewed and merged, when `.claude/` is listed, then it holds only agents, skills, settings and nothing code-kit records.
- Given `.claude/agents/` deleted, when init runs, then the lane agents are rendered again with the same text.

### DIR-6 The old layout keeps working through 1.x

In a project in the old layout, every hook, command and the mod reads and writes the old paths exactly as 0.46 does, and writes nothing to `.code-kit/`. Each session (whatever tool) says once, as it starts, that the project's record is still in `.claude/` and that `code-kit migrate` moves it (spec 37); `code-kit next` and `check` say the same. Nothing is refused for being in the old layout.

**Acceptance**

- Given a project in the old layout, when the whole of `test/hooks.test.mjs` runs against it, then every check passes as on 0.46.
- Given a project in the old layout, when a session starts, then it is told once that a migration is due and how to run it, and `.code-kit/` isn't created.

### DIR-7 Never a mix

A project in layout `both` is half moved. Every hook that would write the record refuses, saying the record is in two places and that `code-kit migrate` finishes the move (MIG-5); `check`, `next` and `status` say the same, and read-only commands read the new layout. A lane's worktree on a branch from before the move reads the record from the main checkout, as every worktree does, so its branch's own copy of `.claude/code-kit.json` is never read.

**Acceptance**

- Given `.claude/code-kit.json` and `.code-kit/config.json` both in the main checkout, when a lane edits a file, then the edit is refused, naming both files and `code-kit migrate`.
- Given a project moved while a lane's branch from before still has `.claude/code-kit.json`, when that lane works in its worktree, then the rules come from the main checkout's `.code-kit/config.json`.

## Threat model

- **Sensitive:** the config and the approvals decide what agents may do; the approval log is the record of who allowed what.
- **Who might attack it:** a lane agent writing its own approval or widening its paths, in an edit or a shell command, in either layout or in the gap between them.
- **Trust boundary:** every write into the record. Only code-kit's own commands, run by the lead or the person as today's rules allow, cross it.

## Security requirements

### DIR-8 No way round the rules through the other layout

An agent can't change the rules by writing the layout code-kit isn't reading: in the new layout, writing `.claude/code-kit.json`, `.claude/approvals/` or `.claude/approval-log.jsonl` is refused as writing their new paths is, and so is creating `.code-kit/` in a project in the old layout. Neither file is ever read as the record once the other is.

**Acceptance**

- Given a project in the new layout, when a lane writes `.claude/code-kit.json` granting itself `**`, then the write is refused, and had it been made, the rules would still come from `.code-kit/config.json`.
- Given a project in the old layout, when a lane runs `mkdir .code-kit && cp .claude/code-kit.json .code-kit/config.json`, then the command is refused, saying only `code-kit migrate` moves the record.

## Open questions

| Question | Owner | Blocks |
| -------- | ----- | ------ |
| None.    |       |        |
