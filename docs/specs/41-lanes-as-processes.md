# 41. Lanes as processes

**Status:** Implemented on the multi-agent branch, 14 December 2026  
**Depends on:** 05, 20, 23, 26 and 38 to 40.

A person or an active lead can use `code-kit run ST-n --tool claude` or `code-kit run ST-n --tool codex` from the main checkout. The lead and worker can use different tools. Native Claude dispatch remains available.

## Requirements

### PROC-1 Start one assigned worker

Use the same story, requirements, ownership rules, claim, branch, worktree and instruction renderer for either process. The adapter owns the executable, model flags, environment and event format. The Claude adapter invokes `claude -p` with process-specific hooks and the project's lane model. The Codex adapter invokes `codex exec` after checking trust.

- A dry run reports the selected story, tool and lane without starting a model or taking the claim.
- Refuse an existing live claim, an uncommitted setup or a worker attempting to start another lane. Keep the child a working session even when it is the first agent to start.
- Bind its first session event to the assigned checkout. Accept later events only from that session and tool. Keep the chosen lead in place.

### PROC-2 Protect and verify the hand-back

Use the existing guards for writes, shell commands and completion. Require the current assignment's spec-check table before edits and the final report before acceptance. The runner stages and commits verified changes on the story branch. Review and merge keep their usual gates.

- A refused edit leaves the target untouched. Accepted changes must stay within the lane.
- A successful process returns the branch, commit, report and session and records one hand-back. Release only the matching claim. A stopped run keeps local edits and cannot report success.
- Exercise the installed CLIs against local protocol endpoints in disposable Git projects. Check the branch content and session records independently of the final reply.

### PROC-3 Run the worker on the chosen model

The person or lead may choose the worker's model (`--model`). The adapter turns the choice into the tool's own flag, so the worker runs on the model chosen. Without a choice, a Claude lane runs on its planned model as before, and a Codex lane on the model in its configuration, else the CLI's default, passed by name. Local model servers are out of scope.

- Refuse, before anything starts, a model name that could be read as a flag, an option the runner doesn't know (`--provider` included), and a Codex model, chosen or configured, that the installed CLI and its account don't list, naming the ones they do, so an outdated CLI never silently runs another model. Never pass a routing word to the worker as part of its brief.
- A dry run checks the route and the tool, and reports the worker command exactly as a launch would build it, without taking the claim, making the worktree or starting the worker.
- An explicit model still passes the agent rules at launch, so a Claude worker can't run above the model its story is planned for.

## Evidence

`test/claude-cli.mjs` drives a Claude worker under a Codex lead. `test/codex-cli.mjs` verifies Codex, including a failed run and recovery. `test/runner-routing.mjs` checks PROC-3 on every host with a stand-in `codex` that records the command it was started with. These checks exercise the installed tools and Code-Kit without measuring provider costs or model quality.
