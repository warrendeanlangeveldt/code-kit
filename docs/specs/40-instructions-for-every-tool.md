# 40. Instructions for every tool

**Status:** built and tested on 14 December 2026  
**Outcome:** The same project record supplies Claude Code and Codex with current rules. A managed lane cannot start when Codex would skip its hooks.  
**Depends on:** 17, 36 and 38.

## Requirements

### WIRE-1 Render instructions without losing project text

`code-kit init` and `code-kit instructions --write` use the lane template, project settings and standards. A new-layout checkout gets a versioned section in `AGENTS.md` and six command groups in `.codex/hooks.json`. Spec 43 adds the managed Codex skills to that same refresh. The existing Claude instructions keep their own tool and commit guidance. An old layout continues to use its existing wiring. After migration run init to add the new wiring.

**Acceptance**

- Repeating setup produces no diff. Preserve authored text, newer instructions and unrelated hooks.
- Refuse conflicting entries, broken markers and symbolic links in the generated Codex paths. A failed check before activation leaves the reviewed draft in place.
- Include the wiring paths in kit protections and show their state in `instructions --json`.

### WIRE-2 Verify the effective hook registry

Use the Codex app server to inspect effective hooks before dispatch. Each of SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, Stop and SessionEnd must resolve to a single enabled, synchronous, trusted or managed Code-Kit command from the project's wiring. Check the linked checkout again before the process starts.

**Acceptance**

- Missing wiring, a disabled or untrusted definition, duplicate commands or an unreadable registry prevent launch. Tell the person to review the project and its hooks.
- A preview checks the main checkout without claiming a lane. Production code never changes the person's trust decisions.

### WIRE-3 Report capabilities and attribution

`code-kit adapters agents --json` lists both agents, tested versions, events and stoppable actions. Existing project adapter facts keep their CLI contract. The run records the actual session, tool and model reported by the CLI. A bare CLI exit cannot supply evidence for an absent Stop.

**Acceptance**

- The new session, dispatch, event log and hand-back identify Codex. Existing Claude sessions and approvals retain their tool identity.
- CI runs the installed CLI against a local protocol driver. The test keeps trust, history and Git changes in an isolated temporary project.

## Evidence

The checks in `test/phase-two.mjs`, `test/codex-cli.mjs` and `test/units.test.mjs` cover the wiring, trust decisions and template version.
