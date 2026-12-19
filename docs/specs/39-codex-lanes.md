# 39. Codex lanes

**Status:** built and tested on 14 December 2026

**Outcome:** A lead can assign a ready story to Codex and review the resulting local branch through the existing Code-Kit workflow.

**Depends on:** 05, 20, 23, 26, 36, 38 and the wiring in 40.

## CLI investigation

The local test uses Codex CLI 0.174.0, an isolated home, an actual Git repository and a loopback Responses endpoint with predetermined tool requests. It never opens a hosted model session. [Codex hooks](https://developers.openai.com/codex/hooks) describes the command protocol and [non-interactive mode](https://developers.openai.com/codex/noninteractive/) describes the execution environment.

- A project trusted by the test still had six untrusted hooks until their exact definitions were trusted in its disposable home. The local app server exposed that distinction through `hooks/list`. Production code only reads it.
- The CLI sent the whole patch in `tool_input.command` and identified shell calls as `Bash`. A pre-tool refusal reached the following request and left both files unchanged. A JSON block at Stop produced another turn. The CLI emitted SessionEnd before exit.
- A sandboxed attempt to stage a file could not create Git's index lock. The runner keeps workspace-write isolation. It owns staging and the local commit once the process has exited successfully and the checks have passed.

## Requirements

### CODEX-1 One decision for the whole change

Decode additions, updates, moves and deletions. Check the source and destination of a move and project the text of each change for layer and shared-list rules. A malformed patch, unsupported file tool or forbidden path refuses the call. Each changed file gets its own post-edit checks. Shell commands use the existing shell guard and audit.

**Acceptance**

- A batch adding an owned file and an unowned file changes neither. A forbidden import in the second file blocks the entire edit.
- Replay identifies the tool and the files in a permitted batch. A command refused by a project rule stays refused.

### CODEX-2 One process in the claimed lane

`code-kit run ST-n --tool codex` reads the project plan and the named specifications. A story must be ready or sent back, have a configured lane and have no open dependency, hold, question or traceability gap. The lead can add a brief after `--`. The lane agent's rules and proof command go with the assignment.

**Acceptance**

- Check project and worktree wiring before launch. Use the existing agent guard, lane claim and worktree. Check creation of the story branch through the shell guard.
- Bind one CLI session to the run, branch and checkout. Keep the session a working member. A second claim, moved head or dirty worktree prevents reuse.

### CODEX-3 A checked hand-back

A lane uses `save-report` for the requirement table and report. The runner collects the branch reports in the main checkout. The Stop event checks the hand-back, ownership and each changed file. A refusal returns the reason to the CLI. A repeated refusal without progress ends the run as stopped.

**Acceptance**

- A missing report prompts another turn. The final message is at most ten lines and 1,200 characters.
- A hand-back starting with `Not finished:` ends the run as stopped. Preserve the reason, reports and local edits. Only a completed hand-back runs project checks, once after the worker exits and before staging.
- On a Stop retry outside a managed run, repeat the prior check refusal only when the session, actor, checkout, revision, configuration and changed files still match. Fresh turns and independent verification run their own checks.
- Require the complete hook sequence, successful exit and unchanged checked files. Stage the named paths, run the existing commit guard and commit locally on the story branch. Run the regular Stop check on the clean checkout and record one hand-back. The review, queue and merge remain separate.
- A failed or interrupted process records a stop, releases its own claim and preserves the branch and worktree. A subsequent launch leaves dirty work for recovery.

## Boundaries

The launcher verifies the managed process. An independent invocation of Codex outside Code-Kit can skip hooks if the project or definitions are untrusted. A hook that never runs cannot enforce a rule. Spec 41 shares dispatch with Claude lanes. Spec 42 handles leadership and continuation. Capacity-based provider scheduling is separate.

## Evidence

`test/phase-two.mjs` exercises the wire protocol and guards. `test/codex-cli.mjs` exercises the installed CLI, hook trust, local commits, hand-back and interruption. Both run through `test/hooks.test.mjs` on a host with the CLI.
