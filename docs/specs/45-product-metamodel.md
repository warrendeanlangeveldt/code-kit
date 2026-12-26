# 45. A product metamodel and module and feature manifests

**Status:** Implemented on the multi-agent branch, 16 December 2026

**Depends on:** 14, 18, 31, 36 and 43.

## Decision

A story ends. The feature it changes keeps its identity, owner, observable behaviour and proof obligations. Every change preserves approved behaviour across the affected features unless a person explicitly accepts a change to that contract. The project supplies its own domain vocabulary, source layout and test runner.

### MODEL-1 Describe a capability before scheduling it

Spec design establishes the outcome and numbered requirements. The `contract-design` skill translates those requirements into observable behaviour. Capture the starting conditions, action, result and prohibited effects in each expectation. Use the same step independently for a new capability in an existing project. The manifest preserves that agreement across implementations. Epic validation consumes it.

Use versioned JSON records, individually or in arrays. A project can supply the same records through its own read-only mapping command. Keep one source of truth. Keep generated links, health and execution history out of the definitions.

```json
[
  {
    "dsl": { "type": "module", "version": 1 },
    "id": "catalogue",
    "owner": "data",
    "files": ["lib/catalogue/**"],
    "provides": [
      {
        "id": "catalogue.lookup@1",
        "kind": "contract",
        "files": ["lib/catalogue/lookup.py"],
        "guarantees": [
          { "id": "absent", "expect": "An unknown key returns no match.", "proof": ["missing-key"] }
        ]
      }
    ]
  },
  {
    "dsl": { "type": "feature", "version": 1 },
    "id": "lookup",
    "owner": "tools",
    "status": "approved",
    "outcome": "A caller can distinguish an absent key from a stored empty value.",
    "requirements": ["LOOKUP-1"],
    "files": ["cli/**"],
    "through": ["catalogue.lookup@1"],
    "scenarios": [
      {
        "id": "empty",
        "expect": "A stored empty value exits successfully.",
        "proof": ["empty-value"]
      }
    ]
  }
]
```

A feature can stand alone. An owner names a lane, stream or the lead. A module owns code and provides typed surfaces. A surface has a stable ID and a project-defined kind such as action, event, table or screen. A contract carries a positive version after `@` and explicit guarantees. A module can use another surface through `uses`. A surface can name upstream surfaces in `uses` and a feature can name surfaces in `through` and features in `depends_on`. A feature can name its `module`. Reject invalid versions, repeated identities and unresolved links, including requirements missing from the specs. Inferred records start unreviewed. Proposed and unreviewed behaviour needs review before acceptance.

### MODEL-2 Derive work and impact in both directions

`code-kit impact` shows the owners, expected outcomes, obligations, bindings and reverse story links before edits. With no stories, propose work from each feature. A plan story names a stable `**Epic:**` and one or more `**Scenarios:** feature/id` links. Use the existing lane, requirements, dependencies and files. Renaming a heading cannot reassign a story. Scope follows the links when stories move.

Combine planned scope with changed paths, typed links and transitive dependencies. Reuse the code map's import resolution. Include both sides of moves, removed records and prior consumers. Widen to all features when the change cannot be mapped. A project mapper can emit precise operation dependencies even when many operations share a file. Import discovery alone cannot establish completeness.

### MODEL-3 Protect the agreement

Use preview mode to inspect a mapping without changing existing gates. In enforcement mode the protected base sets policy, scope and approval authority. Record an explicit person decision for changes to approved definitions. Missing criteria, missing bindings and withdrawn approvals cannot be resolved by a green unrelated suite. A removed or changed guarantee still brings its consumers into the review. Bind results to the actual candidate, independently of how many agents have worked on it.

### MODEL-4 Route uncontracted work to contract design

`code-kit next` compares each ready story's requirements with the requirements the feature records name. In enforcement mode a story delivering a requirement no feature names waits, and the next step is `contract-design` with those requirement IDs; stories already under contract are dispatched after it. Records that fail to load hold every ready story with the reason. Preview mode holds nothing and names the stories and requirements in the step's attention. A project mapper runs here only in enforcement mode.

## Evidence

Run the disposable repositories in `test/product.mjs` through the CLI, including a native model and a project-owned mapping.

The model test starts without stories, rejects a dangling requirement and a missing contract version, changes the owning lane, maps an existing inventory without rewriting it and follows a Python import. A changed shared guarantee reaches both consumers. Unmapped files widen the scope.

For a new project, commit the agreed feature definitions, binding policy and plan on the protected base before enabling enforcement. For an existing project, inspect `impact --all --json` in preview and keep the source that the project already maintains. Built-in import analysis covers JavaScript, TypeScript and Python. Other languages can supply file and operation links through the manifests or mapper. Treat unmapped behaviour as a coverage gap.
