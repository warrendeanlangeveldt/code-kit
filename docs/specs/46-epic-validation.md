# 46. Validate one usable capability together

**Status:** Implemented on the multi-agent branch, 16 December 2026

**Source:** Code-Kit change request R-73, 16 December 2026

**Depends on:** 09, 18, 23, 41, 42, 44 and 45.

### EPIC-1 Plan proof from the product and the existing record

An epic is a stable delivery ID across lanes, streams and sessions. Group stories around an outcome someone can use. Derive obligations from affected scenarios and guarantees, including dependants, journeys and human reviews. Keep every link when a check covers several stories. A name in a test is a trace link. Only an execution or explicit acceptance supplies evidence.

### EPIC-2 Keep the inner loop focused

Preserve immediate checks, ownership, approvals and security rules. Defer only checks explicitly classified for integrated validation in an adopted project. A reviewed tip that passed focused checks can supply a dependency in the same epic. It remains provisional. Other epics wait for integration. A fix runs the exact regression with and without the correction. Require a positive selection and the named failing assertion. A runner error, empty selection, skip or unrelated failure cannot establish reproduction.

### EPIC-3 Validate and land the reviewed set

Use the existing queue lock and grouped checkout to assemble all required reviewed tips against the pinned base. Check each lane's changes and each fix separately. Evaluate impact again on the integrated tree. Refuse incomplete groups, an empty plan, gaps, failures, changed tips, a changed base or a modified checkout. A direct merge cannot evade the group. Validation can stop before landing. Recheck the evidence at merge and land the tested tree together.

### EPIC-4 Recover and explain

Keep execution records separate from definitions. Identify the epic, stories, criteria, command and selector fingerprints, environment, candidate tree, base, times, result, reason and evidence reference. Do not persist command output or secrets. For reuse, require a successful result and matching inputs including a project fingerprint for resolved tools, dependencies, environment and fixtures. Missing information and fresh policies require a new run. Interrupted work, failed checks and changes to an input leave that work outstanding. Recover completed independent checks across processes. Count avoided executions separately from elapsed time.

### EPIC-5 Give the lead and board one decision

Show the remaining development, missing binding, focused failure, combined validation, human decision or permitted merge together with the affected IDs. Count obligations, outstanding work, total execution time, elapsed time and time to first complete evidence. Compare equivalent workloads by counting executions. Never infer a wall-clock saving by summing overlapping runs.

### EPIC-6 Show the trade-off at setup and keep broad suites out of lane instructions

During spec design, propose one group per usable outcome. In init show immediate checks, focused fix checks, shared suites, conditions for reuse, open story links, missing bindings and repeated CI work. A draft is a proposal. A dry run must leave the repository untouched and must never run a mapper, fingerprint or check. Existing projects and projects in preview retain their current checks. In enforcing projects both interactive and managed lane instructions leave the broad suites to the queue.

Compare the same three reviews and grouped landing under both policies. Check the resulting application trees, count actual executions and measure elapsed time independently. Keep short suites immediate when grouping costs more than the repeats it removes.

## Evidence

`node test/epic-timing.mjs` compares three story reviews and one grouped merge. Add `--with-units` to include Code-Kit's unit and record-read suites in each broad execution. The test checks execution counts and identical application trees. Elapsed time depends on the host.

`test/product.mjs` exercises the CLI in real Git repositories and is part of `test/hooks.test.mjs`. Existing projects keep their normal behaviour until adoption.

The landing test builds three stories in two lanes, including a dependent branch based on a reviewed provider. Separate CLI processes run validation twice and merge once. The journey executes once, its receipt is reused twice and it retains all three story links. The test compares the landed tree with the validated candidate. This counts avoided executions without estimating time saved on another project.

The recovery tests change one runtime fingerprint, move the base, reject an empty selection, interrupt a running validator and start a competing lead. A changed base during execution prevents landing. Separate cases refuse an unauthorised owner and a missing binding, verify a signed manual proof and distinguish a failing regression assertion from a startup error.

The [adoption guide](../../README.md#product-contracts-and-epic-validation) describes the JSON runner protocol, input fingerprints and reviewer keys.
