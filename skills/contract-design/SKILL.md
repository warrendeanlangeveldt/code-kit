---
name: contract-design
description: Turn a feature specification into an observable behaviour contract. Use before planning delivery, when changing a shared guarantee or when adopting an existing capability. Connect scenarios, owners and consumers to proof in the project's manifests.
---

# Design the behaviour contract

Start with one capability. Read its requirements, existing manifests and tests. Use `code-kit check --json` for the record layout and docs paths. Where the project has a product model, inspect `code-kit impact --all --json` after reviewing any mapping command. Keep its existing source of truth.

## Describe what must keep working

For each behaviour identify who acts, the relevant starting state, what they do and the result they can observe. Include the important denial, boundary or recovery case. Say which side effects must occur and which must never occur. Use the same scenario ID when the implementation or delivery story changes.

For example, a spec limits agents to listings in their own agency. A scenario gives an agent the ID of a listing belonging to another agency. The lookup must respond exactly as it would for a missing listing and disclose no listing details. A successful lookup alone cannot prove that guarantee.

For an existing capability, trace the current implementation and callers. Separate intended behaviour from bugs and observations awaiting review. If a requirement is missing or ambiguous, bring that decision to spec design for this capability. Keep unrelated features and completed stories intact.

## Record the agreement

Use the version 1 DSL documented in `code-kit skill resource README.md` under Product contracts and epic validation. Follow the project's naming and layout. For a new native model use JSON files under `docs/product/` and give init the relative paths.

- A feature has a stable `id`, `owner`, `outcome`, `requirements` and `scenarios`. Each scenario needs an `id`, an observable `expect` and `proof` IDs. Name relevant `files`, surfaces in `through` and upstream features in `depends_on`.
- Put a shared guarantee on its provider's versioned contract in the module's `provides`. Trace each consumer through the contract or an action that `uses` it. Show affected consumers before changing or retiring an agreement.
- Mark inferred behaviour `unreviewed` and new proposals `proposed`. Reserve `approved` for an explicit decision. Keep tests, health and execution receipts separate from those decisions.
- Map each proof to its actual assertion or a named human review. Group proofs executed by the same broad command into one epic check. Keep feedback needed during development immediate. Report missing coverage and never claim an unexecuted proof passed.

## Hand off to planning

Run `code-kit init --dry-run` and `code-kit impact --all --json` with the live config or `--config <draft>` when available. Show the owner the scenarios, consumers, changed guarantees, unresolved requirements and proof gaps. For a change to a shared surface, also inspect `impact --for <path> --json`. Preserve existing gates during adoption.

Give the planner the exact requirement IDs and `feature/scenario` links. Plan the stories delivering one usable change under a stable epic ID. The contract remains in force after delivery.
