---
name: init
description: Set up code-kit in a project, or bring an existing setup up to date. Works from the project's docs (new builds) or from its code (brownfield), drafts .code-kit/config.json, the lane agents and the CLAUDE.md section, and shows the person exactly what changes before anything is enforced. Use when the person says to apply the kit to a project, to re-run or refresh it, or runs /code-kit:init [docs path].
---

# Set up or update code-kit

The argument, if given, is the path to the project's docs (a folder or one file).

Always the same shape: **read, draft, show, and switch on only once the person approves.** Start with `check --json` in the main checkout. For a new project draft `.code-kit/config.draft.json`. For an existing project use the reported `record.config`, `record.draft` and `record.baseline` paths throughout, including in the commands below. An old layout stays in place. If the record is split or moving, stop and show the person `code-kit migrate`.

The CLI is `node "${CLAUDE_PLUGIN_ROOT}/bin/code-kit.mjs"`, run from the project root. Its commands are `check`, `unowned`, `who`, `diff`, `baseline` and `graph`, each taking `--config <file>` to read the draft.

## Which situation

- **The reported live config exists** → **Update** (section 4). The lanes stay in step with the build.
- **No config, and the docs describe the architecture** → **New from docs** (sections 1–3).
- **No config, and the docs are thin or missing** → **Brownfield** (sections 1–3, with the brownfield steps). The code is the main source, and the docs fill in what they can.

- **No config, no code and no docs** (just an idea) → stop and suggest `/code-kit:spec-design` first. It writes the brief, specs, architecture, standards, principles and plan this skill works from.

Say which one applies and why before you start.

## Plan epic validation

For a capability that needs behaviour defined, use the `contract-design` skill. When adopting a project, start with the capability being changed and its shared dependencies. Keep inferred behaviour unreviewed.

Run `code-kit init --dry-run --json` before drafting. To inspect a live config when a draft already exists, pass its `--config` path. This reads the plan, test files, checks and CI. It does not run project commands. Treat suggested test commands as candidates to investigate. Check the project's scripts and CI logs for actual durations, overlap and coverage.

- **New project.** Plan one epic per usable outcome by default. Keep cheap checks and fast suites at story level. Propose shared integration and end-to-end suites for epic validation where several stories would repeat them. Use the feature definitions from spec design and link each delivery story to its epic and scenarios.
- **Existing project.** Show the current story checks and the ones that would move. Keep working tests, CI, the existing record layout and the project's source of truth. Map existing features if available. Start in preview, identify unlinked open stories and missing bindings, and leave current checks active until the person agrees to switch. Do not manufacture approval for inferred behaviour. A project without a plan or accepted scenarios can keep its existing checks.
- **Draft the policy.** Set `product.mode` to `preview` and supply `product.sources` or the reviewed `product.map`. Leave immediate checks unchanged. Give each broad suite a stable `id`, `phase: "epic"`, one command and the `proofs` it reports in JSON. Bind shared proofs once. Supply a project fingerprint for safe reuse across processes, or `fresh` with a reason when equivalence is uncertain. Give a fix its own `phase: "regression"` command, exact assertion and `**Regression:**` link. Keep ownership, approvals and security gates.
- **Show the decision.** Run `code-kit init --dry-run --config <draft> --json` and `code-kit impact --config <draft> --all --json` after reviewing any mapper. Show the person the immediate checks, focused fixes, broad suites, repeated CI work, unresolved links and conditions for reuse. Recommend enforcement only when the in-scope definitions, plan and bindings are ready. Add `product.mode: "enforce"` to the reviewed draft on agreement. Commit the accepted definitions and plan with the config on the protected base. Keep the agent's proving command focused on immediate work.

## 1. Read everything first

1. **The docs, in full.** Every file under the docs path, not excerpts. Note where each of these is described:
   - **Layers:** names, which folders each covers, which way dependencies point, what each may not use.
   - **Work split:** lanes, teams, packages, apps or services, and who owns which paths. An implementation plan or a sub-agent table is the best source.
   - **Principles:** engineering rules, definitions of done, what counts as a contract.
   - **Protected things:** registers, contracts and schemas that need a person's sign-off.
   - **Design-first rules:** screens designed before they are built, and where approvals are listed.
   - **Commands:** test, lint, typecheck, database and deploy commands, and which must never run locally.
2. **The repository.** Map the real layout: `git ls-files | cut -d/ -f1-3 | sort | uniq -c`, package manifests (`package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`), workspace files, existing lint, format and test scripts, CI workflows and CODEOWNERS.
3. **Existing kit.** If the project has `.claude/hooks`, agents or skills, read them. The kit replaces local hooks; agents and skills are kept and adapted, not rewritten. On an update (section 4), skills that came from the docs' recipes follow those recipes as they are now.
4. **Other tools.** Run `adapters --config .code-kit/config.draft.json` once the draft exists. It lists the tools code-kit has an adapter for (such as Context Graph, found by its `.ctx/` folder), what each adds to the rules, and the setup each needs. Don't copy an adapter's paths into the config; they're added automatically while the tool is present.

**Brownfield, in addition:**

5. **Find the layers in the code.** Run `graph` (default depth 2, and `--depth 3` for deeper packages). It lists which folders import which, most-used first. Look for:
   - folders nothing depends on (the edges: apps, UI, entry points);
   - folders everything depends on (the core: domain, schemas, shared types);
   - edges in both directions between two folders. These are existing tangles; record them, don't design around them.
6. **Find the work split in the history.** Use `git log --format='%an' -- <folder> | sort | uniq -c | sort -rn | head` per top-level folder, plus CODEOWNERS. Folders that change together and are worked on by the same people make a lane.
7. **Check the checks.** Run each candidate check command once on the current code, before proposing it. If a command already fails, that's a finding, not a check to switch on silently. Offer three options: fix first, leave it out for now, or scope `files` narrower so it guards only new work.

## 2. Draft the config

Write `.code-kit/config.draft.json`. Follow `${CLAUDE_PLUGIN_ROOT}/README.md` › Config for every field.

- **`docs`:**
  - `specs`, `principles` and `plan` as found. `plan` is the plan file itself; with stories in the `### ST-n` form, the dispatch, review and status skills work from it. Leave `specs` out if the project has no specs: without it, lanes aren't held to a spec-check report.
  - Brownfield: if there are no specs, say so, and offer the spec-check gate for later, once specs exist.
- **`layers`:** one entry per layer, documented or found in the graph. Each needs:
  - `paths`: globs matching where that layer's code really lives;
  - `mayImport`: the direction the docs set. For brownfield code, the direction most of the code already follows;
  - `denyPackages`: packages forbidden for that layer, for example `node:*` or a vendor SDK outside its adapter.
  - `label` (optional): what the layer delivers, in a few words ("API contract", "Data", "Service"), when its name doesn't say it.
  - Also add `importAliases` for path aliases in `tsconfig` `paths` that the graph can't see. Workspace package names are found automatically.
  - The import check reads JavaScript, TypeScript and Python. For another language, record the layers anyway (agents and spec-check use them), and say the import check doesn't cover that language yet.
- **`lanes`:** one per documented or discovered ownership area. Each needs:
  - `agent`: a kebab-case agent name, for example `api-engineer`;
  - `paths` and `exclude`: every path must have exactly one owner.
  - `label` (optional): what the lane delivers, in a few words ("Screens", "Tests"), when its name doesn't say it.
- **`streams` (spec 31), only when the product has separate product lines:** when the architecture lays out a core and a module per line, draft them. When the brief, the specs or the plan name more than one product line or offering (for different users, on a shared platform), or there are no specs, ask once: "Do separate teams, or sessions, build separate product lines of this product?", naming the lines you found. If not, leave `streams` out: one lead runs every lane, as before. If so:
  - `docs.plan` is a folder (`docs/plan/`) and each stream has its own plan file in it;
  - `"streams": { "<line>": { "label", "lanes", "plan", "specs" } }`, each lane in exactly one stream: a line's lanes own its modules (`api-<line>`, `web-<line>`);
  - each module's layer gets `"stream": "<line>"`; core's layers have none. The import check then refuses a module importing another line's module, and core importing a module;
  - core's lanes go in a stream with `"platform": true` when the person wants a team to own core (its lead decides what goes into core, and the other streams ask it with `code-kit core ask`); otherwise they're in no stream, and the streams take them in turns;
  - each stream's lead runs in its own session: `/code-kit:lead <stream>`; the first one leads from the main checkout, the others from a worktree each;
  - core files every stream's stories add entries to (an allow-list of routes, a catalogue, a registry: look for the files the specs or the code say each feature registers in) go in `anyActor` as shared lists, `{ "glob", "reviewer": "<owning lane>", "adds": true }`, so a stream adds its entries without a change request to core.
- **A QA lane:** when lanes own screens, or the plan's journeys cross lanes, a `qa` lane with a `test-engineer` agent owning the end-to-end suites (the plan's work split names them; brownfield: the folders the existing end-to-end tests live in), even if the docs forgot it. Its agent's proving command runs the suites. Add a `checks` entry for them scoped by `files` to the suites, so verify runs them when they change. Unit tests stay with each lane.
- **`setup`:** `3`, the version of this setup, so `code-kit next` can tell an older project what re-running init adds.
- **`lead.paths`:** contracts, specs, design, root config, and anything the docs reserve for the lead.
- **`anyActor`:** lockfiles, if lanes may update them.
- **`protected`:** registers and contracts that need a person's sign-off, each with an `approval` name and a `why`.
- **`designGate`:** whenever a lane owns screens (web, mobile, desktop), designs come before code:
  - `register`: `design/register.json`, written now as `{ "screens": [] }`;
  - `screens`: a glob for each such lane's screen files (routes, pages, views), from the architecture's folders, with `not` for tests and stories. Where a file-based router puts other files beside its screens, `not` leaves out those that draw no screen: its layouts, API routes, middleware and special files (such as `_layout`, `+html`, `+native-intent`, `+middleware` and `*+api` in an Expo Router app, `route` and `middleware` in a Next.js one);
  - `howTo`: "Design it first: run /code-kit:design for this area's design story, and a person approves it.";
  - a `protected` entry for the register (approval `design`, why "only approved designs are built"). Never put `design` in `approvals.delegate`: approving a design is the person's.
- **`preview`:** whenever you set a `designGate` (a lane owns screens), ask how the project's screens are previewed, so a tool beside the sessions can draw every state of every register screen (spec 35). Ask for the dev server's start command, its port, the platforms (`web`, `expo-web`, `ios`), where each state's entry file goes and the path it's served at, and whether there is a production build command (`build`). Draft it from the project's own files, not from guesses: the app's `package.json` scripts (`dev`, `start`, `web`), a Vite or Expo config (its port, its `export` or `build` command and output folder). Show it with the rest of the config before anything is enforced:
  - `start`: the command that starts the dev server in the build's folder, listening on 127.0.0.1 only, with `{port}` where the port goes (`pnpm --filter web dev --host 127.0.0.1 --port {port}`). A start command without `{port}` is refused by `check`: a tool runs several previews at once, each on its own port;
  - `port`: the port it takes when nothing chooses one;
  - `platforms`: one or more of `web`, `expo-web`, `ios`, each once;
  - `entries` and `address`: where each entry's file is and the path it's served at, each with `{screen}` and `{state}` (`app/__preview/{screen}/{state}.tsx`, `/__preview/{screen}/{state}`). They come from these two patterns, never a list kept by hand;
  - `devScreen`: with `ios` only, the dev-only screen's file (see "The dev-only screen", below);
  - `current`: `{ "file", "address" }`, required with `devScreen`. `file` is where the tool writes the current entry as JSON, a path in a folder the dev server already serves, and `address` is the path the dev-only screen fetches it from. Draft it from the framework: for Expo and Vite a file in `public/`, such as `public/__preview.json` with the address `/__preview.json` (in a monorepo, the app's own `public/`). The project says where its dev server serves static files, not the tool, so Studio and code-kit agree on one path;
  - `build`: `{ "run": "<the production build command>", "output": "<the folder it writes>" }`. Optional, but without it `verify` can't prove the entries stay out of the production build, and says so on every screen story. Ask for it.
    One `preview` serves the whole project; a project whose web and iOS apps are separate apps with their own dev servers keeps one for now (a list per app is the way when a project needs it). A project whose lanes own no screens has no `designGate` and isn't asked. An existing setup with a `designGate` and no `preview` is asked on its next update (`"setup": 3` plus the missing section).
    **The dev-only screen** (`preview.devScreen`, PREV-6): a project previewing `ios` has one small screen that only a development build has. When the development build starts it asks its own dev server which entry to show, and shows it; it asks again when told the entry changed, so a tool moves the simulator from state to state with no deep link per entry (iOS asks "Open in the app?" for each link, and nothing headless can answer it). The tool writes the current entry as JSON (`{ "screen", "state", "address" }`) to `preview.current.file`, a file in the build's folder that the project's dev server already serves (a static file in its public folder), and the screen fetches it from `preview.current.address`: the project has no server code of its own for this. The lane that owns the app's navigation writes it once, registered only under the development flag (`__DEV__`, `import.meta.env.DEV`), and the review checks that the production build has neither it, nor the current-entry file, nor an entry.
- **`shell.block`:** deploy, release and production commands reserved for CI or a person. Each rule that names a command (`cdk deploy`, `supabase db push`, `terraform apply`) gets `"command": true`, with a pattern for the command and its arguments (`"cdk\\s+deploy\\b"`), so a grep, a heredoc or a commit message that mentions the command isn't refused, while running it, after `cd …`, through `npx` or `pnpm exec`, or in `sh -c`, still is. Leave `command` out only for a rule about the whole line, such as a download piped into a shell.
- **`shell.restricted`:** commands that affect a shared local service, limited to the lanes that own it.
- **`postEdit`:** the project's existing per-file linters and formatters, with `{file}`.
- **`checks`:** the typecheck, test, architecture and database commands, each scoped by `files`. Only include commands that pass on the current code, or ones the person chose to keep.
- **`harness.autonomy`:** ask the person how hands-off they want the build. With the code-kit mod (Claude Code 2.1.287 or later), once the plan has stories, a lead loop can keep the work moving between their prompts: it prompts the lead to dispatch ready stories, review finished ones and merge them where merges are delegated. Offer the four choices in plain words: `autonomous` (it keeps going on its own; they can pause it from the band), `propose` (each step waits in the band for their Go), `off`, or `vibe` (it keeps going on its own, and every product and project decision is the lead's: the specs for later milestones, the designs, CI, the standards, packages, weakened tests, merges and pushes; they're asked only for what nobody else can give, an account with a service provider, a key from one, a payment, or an act outside the repository). Say what vibe gives up: nobody but the lead reviews a decision before it's built on, and a push to the base can deploy. Put their answer in the draft as `"harness": { "autonomy": "…" }`. If they'd rather decide later, leave it out: the loop then asks them in the band before its first step. With `autonomous`, the lead owns delivery, so also draft `"merge": true` in `approvals.delegate`: the lead merges a reviewed branch once every check passes. With `vibe`, leave `approvals.delegate` out: vibe delegates everything, whatever it says, and `/harness`'s Approvals section shows every approval as the lead's.
- **`approvals.delegate`, who decides what (HELM-1, WHO-1):** the person is the product owner; the lead decides everything technical, so lanes ask the lead, never the person. With no `approvals.delegate`, that's the default: the lead approves new packages (only when the story's requirements need them and they fit the spec, the principles and the architecture; npm packages must also pass the registry limits on licence, popularity and age), every protected change except the specs (`spec`), the screens' designs (`design`), CI (`ci`) and the kit, merges into the base, and weakened tests on a lane's branch after its review. Show the person the split in two lines, what they keep and what the lead decides, and ask if they want to keep anything else. Only if they do, draft `approvals.delegate` with exactly what the lead keeps (`{ "protected": [...], "merge": true, "tests": true, "dependencies": {} }`, leaving out what they keep), or `false` to keep everything. They can change it later in `/harness`'s Approvals section.
- **`harness.agents.lanes.model`:** ask which model the lane agents run on. Each lane agent builds one story inside its own paths, with its requirements and acceptance criteria in its brief, and the hooks, `verify` and the lead's review catch what it gets wrong, so most stories don't need the session's model. Recommend `story`: each story runs on the model its `**Size:**` in the plan gives (Haiku for small, Sonnet for medium, Opus for large), raised to Opus for a security requirement, to Sonnet at least for a fix, and one step for each time its branch is sent back. Offer one model for every lane (`sonnet`) as the simpler choice, and say the lead, the reviewer and the security reviewer keep their own models either way. A lane's agent file with its own `model:` keeps that. Put their answer in `harness` as `"agents": { "lanes": { "model": "story" } }`, or leave it out for the session's model. A project set up before sizes existed has stories with none, which run on Sonnet until the lead sizes them.
- **`harness.report.on`:** ask whether agents may draft bug reports for code-kit itself when code-kit gets in their way (a refusal that shouldn't have happened, a crash). Each report holds only code-kit's own facts (its version, the rule, what it said, the command), never the project's code, paths or data, and waits in their band and the pane's Needs you: they read it and send it to code-kit's public GitHub under their own account, or discard it. Off unless they say yes; put `"report": { "on": true }` in `harness` if they do.
- **`docs.standards`:** `docs/standards.md` unless the project keeps its standards elsewhere (see Standards, below).
- **`cost`, the running budget (spec 29):** from the brief's running budget, or ask the person if it has none: how much a month each environment may cost, in their currency, and the load to plan for. Write `"cost": { "currency": "AUD", "monthly": { "prod": 100, "dev": 20 }, "load": "500 users at launch", "paths": [...] }`. `paths` lists the project's infrastructure files, whatever defines them (Terraform, CDK, Pulumi, Serverless, SST, Docker Compose, Kubernetes or Helm, `fly.toml`, `vercel.json`, `netlify.toml`, `render.yaml`, `wrangler.toml`, `supabase/config.toml`, an `infra/` folder); a branch that changes one has to say in the register what that costs. Set `docs.costs` only if the register isn't `docs/costs.md`. The register is written by any agent (a lane costs the infrastructure its story adds), and a commit that takes an environment past its budget waits for the person's `cost` approval, whatever the config delegates. Show the budget with the rest of the setup.
- **`cloud`, a machine of the person's own for the build (spec 32), only when they want it:** ask once: "Should this project's work run on a cloud machine of your own, rather than on this computer?" Say in two sentences what it gives and what it costs. The lead's session, its lanes, their checks and the merge queue run there as they would here, on the person's own Claude subscription, and they can work in it from a browser, a phone's included. The platform bills the machine while it's awake, and code-kit puts it to sleep once nothing has moved for `idleMinutes` (30). Suggest it when the checks are heavy (browser tests, simulations, a long suite) or the person builds several projects at once; otherwise just ask. Fly's Sprites is the one platform so far, and a Sprite has no Docker, so say so if the checks start a database in Docker. On a yes, draft `"cloud": { "sprites": {} }`, with:
  - `carry`: the files and folders git ignores that the checks or the app can't run without (`.env.local`, generated files the tests read), since the machine starts from a clone;
  - `prepare`: a command that installs what the checks need and the platform's image lacks, if anything;
  - `idleMinutes` only if they want other than 30;
  - with a running budget (`cost`), a row for the machine in the register: the platform's price for the hours it's expected to be awake.
    Moving the project there is the person's, after the setup is committed (section 3).
- **`approvals.lead`:** ask the person whether they'll ever approve from a phone or another chat-only client, where a `!` command arrives as plain text. If so, set it to `true`: the lead then records approvals they give in chat (`code-kit approve`), and runs the `shell.block` commands marked `person: true` when they say so. Mark a `shell.block` command `person: true` only if the person wants to be able to have the lead run it on their say-so. Leave the setting out if the lead will run unattended.

### Standards (spec 22)

After the layers, suggest the project's standards: named engineering rules every agent builds to, each graded and saying how firmly code-kit applies it. Standards are guardrails, and guardrails are the person's: suggest them, and write nothing until the person has approved, edited or dropped each one.

- **Format.** Each standard is a `### <id> <title>` heading in `docs/standards.md`, followed by its fields, one per line: `level` (required or recommended), `applied` (enforced, checked or advice), `layers` (layer names, or all), `why` (one or two sentences), `source` (where it came from) and, for an enforced one, `enforced by`. The id's prefix is its category: `PRI-` principles (judgement, such as single responsibility; never enforced), `PAT-` patterns (how a kind of problem is solved here), `ARC-` architecture (what may depend on what, where things live), `CON-` conventions (naming, layout, tests' shape), `POL-` policies (what must or must never happen). The title is one sentence an agent can act on.
- **How firmly.** Mark a standard `enforced` only where a rule the draft already has refuses the change, and name it: `enforced by: layers (domain may not import infrastructure)`, `layers (web may not import the package pg)`, `protected (<approval>)`, `check (<name>)` or `shell (<words of its why>)`. code-kit then names the standard in that rule's refusal. Everything else review can judge is `checked`; the rest is `advice`.
- **With specs**, suggest them from the architecture, the principles, the specs' threat models and the brief's decision log, each citing its source (`source: the threat model in docs/specs/03-payments.md`). A threat model saying card numbers are never stored is a `POL-` standard; a layer rule the architecture sets is an `ARC-` standard enforced by that layer rule. The engineering rules in `docs/principles.md` move into standards; principles keeps the definition of done, the commands and the privacy and residency targets.
- **With no specs but code**, infer them from the code: the import graph (`graph`) for layering and import directions; naming and folder layout; the data-access pattern (repositories, direct queries, an ORM); the formatter's and linter's configs; the tests' shape and where they live. Count, don't guess: each inferred standard carries its evidence (`source: the code: 41 of 43 modules reach the database through *Repository classes`), names the files that don't follow it, and starts as `recommended`. A pattern the code follows inconsistently (3 of 5 services through repositories, 2 querying directly) isn't a standard yet: put it to the person as a choice, with both counts, and write the way they pick.
- **Standards the code should move to**, which it doesn't follow yet (what the docs ask for, or the stack calls for): suggest them too, saying how much of the code breaks each, and once the setup is committed hand them to `/code-kit:conform`, which audits the code against each one adopted, records the breaches in the baseline and drafts the refactor pathway (spec 30). Don't record breaches in init itself.
- **Protect the file.** Add `{ "glob": "docs/standards.md", "approval": "standards", "why": "the project's standards" }` to `protected`, before any broader glob that also covers `docs/`. The lead may approve adding a recommended standard if the person puts `standards` in `approvals.delegate.protected`; removing a standard, or weakening a required one, is always the person's, whatever the config delegates.
- **Check it** once the config is written: `code-kit standards` reports a duplicate id, an unknown category, an enforced principle, or an `enforced by` that names no rule the config has. Each lane agent's rules then list the standards for its layers, one line each, and CLAUDE.md lists them all.

Prove the draft:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/code-kit.mjs" check --config .code-kit/config.draft.json
node "${CLAUDE_PLUGIN_ROOT}/bin/code-kit.mjs" unowned --config .code-kit/config.draft.json
node "${CLAUDE_PLUGIN_ROOT}/bin/code-kit.mjs" baseline --config .code-kit/config.draft.json
```

- **`check`:** fix every problem it reports.
- **`unowned`:** a file it lists can't be written by anyone. Give each one an owner, or confirm with the person that it should stay frozen.
- **`baseline`:** lists the layer violations already in the code.
  - New from docs: expect none. Any it finds are drift from the documented design; list them.
  - Brownfield: expect some. They'll be recorded as the baseline, so only new violations block.

## 3. Agents, CLAUDE.md, and switching on

Draft, alongside the config:

- **One agent per lane:** write `.claude/agents/<agent>.md` from `${CLAUDE_PLUGIN_ROOT}/templates/agent.md`, filled in from the docs (or the code, for brownfield):
  - owned paths;
  - its layers and what they may depend on;
  - the specs it reads;
  - the command that proves its work;
  - its lane rules: the rules the docs set for this lane, and anything the project adds to code-kit's own (its principles and architecture docs, its own words for what's banned). These are the project's, so they stay outside code-kit's part.
  - Leave out the template's `Always:` list: it's code-kit's part, which `code-kit instructions --write` adds when the approved config is activated, between its markers.
  - If an agent already exists, keep its content and add only what's missing.
  - Drop the spec-check lines if the config has no `docs.specs`.
  - **The design tool, for reference (HAND-8):** where the architecture or the config names a design tool with an MCP server (Paper, Figma, Pencil), add that server's read-only tools to the `tools:` line of every lane agent that builds screens and of the QA lane's agent, and fill the template's **Design tool** line. Name the tools as this session lists them (`mcp__<server>__<tool>`, the server as it's installed here or in `.mcp.json`), and only the ones that read; never one that writes, exports, opens or switches a file:
    - **Paper:** `get_basic_info`, `get_selection`, `get_children`, `get_tree_summary`, `find_nodes`, `get_node_info`, `get_jsx`, `get_computed_styles`, `get_fill_image`, `get_font_family_info`, `get_tokens`, `get_screenshot`, `get_guide`, `list_resources`, `list_comment_threads`, `get_comment_thread`. Not `write_html`, `create_*`, `update_*`, `set_*`, `delete_*`, `duplicate_nodes`, `move_nodes`, `rename_*`, `arrange_pages`, `finish_working_on_nodes`, `export`, `export_combined_pdf` or `open_file`.
    - **Figma:** its read tools (`get_design_context`, `get_metadata`, `get_screenshot`, `get_variable_defs`, `get_code_connect_map`, and `get_code` or `get_image` where the server has them). Nothing that writes to the file.
    - **Pencil, or another tool:** the tools whose names and descriptions say they only read (`get_…`, `list_…`, `find_…`, screenshots, snapshots); leave out any that edits, creates or saves. When it isn't clear, leave it out and say so.
      The lanes still build from the register's exported files: they're the approved record, which the gate and the review hold the build to; the tool's live copy may have changed since, so it's for what the export can't carry (how parts relate, other artboards, interactions).
- **A security reviewer:** write `.claude/agents/security-reviewer.md` from `${CLAUDE_PLUGIN_ROOT}/templates/security-reviewer.md`, in the same approval as the lane agents, whenever the product handles sign-in, personal data, payments, input from outside (forms, APIs, webhooks, uploads) or secrets. That's almost every product; leave it out only for one with none of these, such as a static site or a local tool with no accounts, and say why. It is a reviewer, not a lane: no entry in `lanes`, no paths, and only read-only tools (Read, Grep, Glob, and Bash for commands that change nothing), so the hooks treat it as read-only too. Fill it in from the docs (or the code, for brownfield):
  - what's sensitive, who might attack it and the trust boundaries, from the specs' `## Threat model` sections (brownfield, or specs without one: from the data the code stores and the routes it exposes, as a question to the person);
  - the spec files it reads;
  - the privacy and data residency targets in the principles;
  - the project's audit commands (for example `npm audit --omit=dev`, `pip-audit`), each run once now; leave out one that isn't installed, and say so.
  - If the agent already exists, keep its content and add only what's missing.
- **CLAUDE.md:** code-kit's section is rendered from the config, not written by hand: when the approved config is activated, `node "${CLAUDE_PLUGIN_ROOT}/bin/code-kit.mjs" instructions --write` adds it between its markers (`<!-- code-kit:begin vN -->` … `<!-- code-kit:end -->`). Anything the project wants to say beyond it (its layer order in words, its docs, its own rules) goes in a section of its own, outside the markers, so a later code-kit never touches it.
- **Project skills, with the agents** (recipes like "new screen", "new migration" or "new endpoint"): one per recipe in the architecture's `## Recipes`, or any other doc that describes one step by step. Draft them now, alongside the agents, and show them in the same approval; the agents and their skills are one piece of work. Brownfield code without recipes in its docs: propose recipes from the patterns the code already follows (how its existing screens, endpoints or migrations are built), as drafts the person approves. Never write an empty one.
  - Write each as `.claude/skills/<name>/SKILL.md`, saying in its description which recipe in which doc it comes from, so an update can find it again.
  - List it under **Skills to use** on every lane agent whose paths the recipe touches, not only one: a recipe that adds a migration and the endpoint that uses it belongs to both lanes. A recipe only the lead follows goes in the CLAUDE.md section instead.

Show the person:

1. the layers and what each may depend on, and for brownfield the existing violations the baseline will record;
2. the lanes, their agents and their paths, and the security reviewer (or why it's left out);
3. protected paths, blocked and restricted commands, and checks (including any left out because they fail today);
   and whether the lead may record approvals given in chat (`approvals.lead`), how hands-off the build is (`harness.autonomy`), the lane agents' model (`harness.agents.lanes.model`), whether agents may draft bug reports for code-kit (`harness.report.on`), and whether the work runs on a cloud machine (`cloud`, with what it carries and prepares);
4. the project skills, and which lane agents use each;
   and the standards you suggest, each with its category, level, how it's applied and its source (for inferred ones, the evidence and the files that don't follow it), with the choices where the code is inconsistent;
5. the active adapters and what each adds, from `adapters`. A companion tool that's installed but not set up here (its init skill is in your skills list, for example `/context-graph:init` with no `.ctx/` folder): add `"adapters": { "<name>": true }` to the draft and say it will be set up before any code is written;
6. every **question**: where the docs or the code are silent, ambiguous or contradictory. Don't guess; a wrong owner or layer blocks real work.

Once they approve (with any changes):

1. Run `node "${CLAUDE_PLUGIN_ROOT}/bin/code-kit.mjs" init` in the main checkout to validate and activate the approved draft. Review the code-kit section in `AGENTS.md` and the six commands in `.codex/hooks.json` on the new layout. Include both in the setup commit. A person running Codex lanes reviews project trust and the commands in `/hooks` before dispatch. Never change their trust settings.
2. Run `baseline --write`, even with no violations. This writes `.code-kit/baseline.json`: the existing violations, and the languages whose imports were read, so each is held to the rules from now on.
3. If the project had local hooks in `.claude/settings.json` that the kit replaces, remove those hook entries and the local hook files. Keep the `permissions` block.
4. Commit the managed `.code-kit/.gitignore` and `.code-kit/.gitattributes` with the config. Leave the root Git files alone. The record includes the approval log and baseline when present.
5. Apply each active adapter's `setup` lines (ignore files, merge drivers, the CLAUDE.md note), and say which you applied.
6. Offer CI enforcement, since the hooks only see Claude Code sessions. On yes:
   - write `.github/workflows/code-kit.yml` from `${CLAUDE_PLUGIN_ROOT}/templates/github-workflow.yml`;
   - set the version from `${CLAUDE_PLUGIN_ROOT}/.claude-plugin/plugin.json`;
   - fill in the steps that install the project's dependencies, from its existing CI or package manager (a fix story's test is run without its fix, REG-1). The job runs `verify --no-checks`: the merge queue already ran the checks before each merge. Ask whether people open pull requests from outside Claude Code and want those proven at once; only if they do, take `--no-checks` out;
   - make sure the lead owns the workflow file, and add it to `protected` (approval `ci`, why "the CI that enforces the rules"), so a lane can't switch it off;
   - tell the person to make the `code-kit` check required on the protected branches;
   - run `code-kit ci check` on the project's own workflows. Each story is its own branch, pull request and merge, so a workflow that runs its full suite on every push to the base or every pull request runs once per story, after the merge queue has already run the checks. Show the person what it found and the changes you propose: the full suite on `release/**` instead (`code-kit release <version>` cuts one when they release), a `timeout-minutes` on each job, and `concurrency` with `cancel-in-progress` on pull requests. Changing CI is theirs to approve (approval `ci`); make only the changes they approve.
7. Run `check` and `unowned` again, without `--config`.
8. Commit the setup straight onto the base branch (usually `main`), not a branch: while the base has no `.code-kit/config.json` committed, the hooks let the lead make that one commit, so the rules the person just approved are in force on `main` and the lead can merge reviewed work from the start, with no first merge for anyone to make. The person's approval of the setup covers the protected files in it (the specs, the standards, the design register): they need no approvals of their own in that commit, and the kit records each in `.code-kit/approval-log.jsonl` as part of the setup. Don't ask the person for them. If the base already has rules (an update, section 4), commit on a branch as usual.
9. **A team, only if there is one.** Not every developer works in a team. Ask once: "Do other developers work in this repository with their own Claude Code sessions?" If yes, run `/code-kit:team-init` now (it asks who the tech lead is and who owns which lanes, and writes the `team` section). If no, or not yet, leave it out and say `/code-kit:team-init` sets it up any time.
10. **The cloud machine, when the config has `cloud`.** Moving the work there is the person's: it signs in to the platform, to GitHub and to Claude on the machine, and those are theirs to type. Don't run `cloud up` yourself. Tell them the two ways:
    - from their own terminal: `code-kit cloud up`, which asks before it installs the platform's command line or signs in, then `code-kit cloud open` for the lead's session there;
    - with only a browser: write `.github/workflows/code-kit-machine.yml` now with `code-kit cloud workflow --write` and commit it with the setup. They add a Sprites token as the repository's `SPRITES_TOKEN` Actions secret and run the workflow's `up` (a hosted team provider that creates machines runs it for them). Their first visit to the address the run ends with asks for the two sign-ins there.
      Either way, the work is in one place at a time: once the project is up there, this computer's sessions wait, and `code-kit cloud down` brings it home.
11. Set up each companion the config now wants (`"adapters": { "<name>": true }`) by running its init skill, for example `/context-graph:init`, which asks nothing. Do it before reporting, so it's in place before the coding loop starts; `code-kit next` also gives `setup` until it is.

Report what was set up, what's enforced from now on, how many existing violations the baseline holds, and the open questions. Say who does what from here: the person owns the intent and the rules; the lead owns delivery, so it dispatches, reviews, sends back and merges, and decides what lanes ask for inside the guardrails, and only what crosses a guardrail (the specs, the architecture, a design, a product question the spec doesn't answer) comes to the person.

If the project has no `.ctx/` folder and Context Graph isn't installed, don't install it unless the person asks: "Context Graph can give each lane agent the why behind the files it edits (cards, rules and decisions kept in git), with this spec's requirements and layer rules in them: `/plugin marketplace add warrendeanlangeveldt/context-graph`, then `/plugin install context-graph@context-graph`."

## 4. Update an existing setup

Re-run whenever the build has moved on: new apps or packages, folders that moved, a changed plan, or files `unowned` keeps listing.

1. **Re-read** the docs and the repository as in section 1, including the brownfield steps if the code has grown past the docs.
2. **Draft** the whole config again into `.code-kit/config.draft.json`, starting from the live one. Keep everything that's still right, so the diff shows only real changes. If the live config has no `harness.autonomy`, ask the person about it as in section 2.
   Bring code-kit's own instructions up to date: run `code-kit instructions`. Parts between markers are rewritten with `--write`. A part written before the markers (CLAUDE.md's `## Enforced, not advised` section, an agent's `Always:` list) is merged once: replace it with what `code-kit instructions show lead` or `show lane <lane>` prints, and move every line the project wrote itself into a section of its own outside the markers. Show the person the difference with the rest.
   A config without `"setup": 3` predates what setup now includes; add whichever of these the project is missing, as section 2 and 3 describe, and set `"setup": 3`:
   - project skills for the recipes in the docs (or, without recipes, the patterns the code follows), listed on the lane agents;
   - the design gate for every lane that owns screens, with its register; and design stories in the plan for screens not yet built (ask the person before adding stories);
   - `preview` for a project with a design gate (the question under `preview`, above);
   - the QA lane, its agent and its checks, when there are screens or journeys across lanes;
   - the security reviewer (`.claude/agents/security-reviewer.md`), unless the product handles no sign-in, personal data, payments, outside input or secrets; and, as a proposal for the person, a threat model and security requirements for each spec that lacks them (spec-design's section 4);
   - `"adapters": { "<name>": true }` for a companion that's installed but not set up, which is then set up before any code.
   - project standards, when the project has no `docs/standards.md`: suggest them as section 2's Standards describes, moving the engineering rules out of `docs/principles.md`, and protect the file.
   - streams, when the config has no `streams` (whatever its `setup`) and the brief, the specs or the plan name more than one product line: ask the question section 2 gives, naming the lines, and on a yes draft them as section 4 describes.
   - a cloud machine, when the config has no `cloud` (whatever its `setup`): ask the question section 2 gives, once, and on a yes draft it and say how the person moves the work (section 3).
   - a running budget, when the config has no `cost` (whatever its `setup`): ask the person for it as section 2 describes. Then cost what's already defined in the infrastructure files, or deployed, into `docs/costs.md`, a row per paid thing at its real size, and run `code-kit cost`. When it's over the budget, bring the person options that fit (spec-design's architecture step lists the kinds), each with what it gives up and what it saves a month, and record their choice in the brief's decision log; the stories that bring it within budget go in the plan.
3. **Show the difference:**

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/bin/code-kit.mjs" init --dry-run --config .code-kit/config.draft.json
   node "${CLAUDE_PLUGIN_ROOT}/bin/code-kit.mjs" diff --config .code-kit/config.draft.json
   node "${CLAUDE_PLUGIN_ROOT}/bin/code-kit.mjs" unowned --config .code-kit/config.draft.json
   ```

   `diff` lists lanes, layers, checks and rules that were added (`+`), removed (`-`) or changed (`~`), and how many files change owner, route by route. Explain each change in a sentence, with where it came from: the doc section, or the folder in the repository.

4. **Adding streams to a project that started as one (spec 31):** when the person says they now build separate product lines, or answers yes to the question above, draft `streams` as in section 2, splitting each technical lane into a core lane and a lane per line, and each layer into core and a module per line. Where the code isn't split into those folders yet, don't move it in the update: write the move as stories (in the platform's plan, or the lead's own), lower layers first, a few files each, every story switching the code that imports what it moved, and say so in the diff. Until a story moves a file, the file stays with the lane that owns it today.
5. **Also propose:**
   - agent files for new lanes, and updates to agents whose paths changed, and to the security reviewer when the specs' threat models changed;
   - **project skills**, by reading the recipes in the docs again and comparing them with `.claude/skills/`:
     - a new skill for each recipe the docs now describe that has none;
     - an update to each skill whose recipe changed, showing what changed;
     - removing a skill whose recipe is gone from the docs (ask first: the person may want it kept);
     - the matching **Skills to use** changes on every lane agent whose paths each recipe touches;
     - skills the person wrote themselves, with no recipe behind them, stay as they are;
   - a smaller baseline when `baseline` shows violations were fixed. It only ever shrinks.
6. **On approval:**
   1. Run `node "${CLAUDE_PLUGIN_ROOT}/bin/code-kit.mjs" init` from the main checkout to activate the approved draft in its existing layout.
   2. Write or update the agents, and write, update or remove the project skills as approved, together.
   3. Run `baseline --write` if it shrank.
   4. Run `check` and `unowned`.
   5. Commit on a branch.

   Nothing changes until then.
