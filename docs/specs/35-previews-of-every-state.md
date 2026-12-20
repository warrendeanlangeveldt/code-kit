# 35. Previews of every state

**Status:** built: PREV-1 to PREV-8, with their checks in `test/units.test.mjs` and `test/hooks.test.mjs`
**Outcome:** The person watches a project's screens being built, every state of every screen the design register holds, drawn from the branch a lane is writing, in a tool they keep beside their sessions, without asking anyone for a screenshot.
**Actors:** the person; the lanes that build screens, each in its own worktree; the person's own tool, which runs each preview's dev server and reads code-kit's CLI; code-kit's `check`, `init`, `verify` and review
**Depends on:** 17-onboarding (init, the design gate), 24-designs-handed-over (the register and each screen's states), 34-a-read-for-another-tool (`read --json`)

A tool that draws a project's screens needs three things code-kit can say and the tool can't guess: how the project's dev server starts, which file and address show each state of each screen, and which lane's worktree builds which screen right now. Without them every project needs its own setup in the tool, and a lane writes no fixture for the empty, loading or error state, so only the default state can be drawn. A spike on two of the person's projects (7 December 2026) measured what works: a save to one screen's file redrew its tiles in 0.5 to 2.1 s when each state's entry imported only that screen, and in 1.4 to 9.8 s through a registry importing all 78 screens. An iOS simulator asked to open a deep link per entry shows a dialog nothing headless can answer, so a development build asks its own dev server which entry to show instead.

## Decisions

| Date       | Decision                                                                                                                                              | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-09 | How previews start, and where their entries are, is a `preview` section of code-kit's config                                                          | It's the project's rule, kept with its other rules, read by any tool through code-kit's CLI rather than set up again in each tool                                                                                                                                                                                                                                                                                                                                                                                             |
| 2026-12-09 | The start command takes the port as `{port}`                                                                                                          | A tool runs several previews at once, the base's and up to three lanes', each on a port it chooses; `port` is the one a person running it by hand uses                                                                                                                                                                                                                                                                                                                                                                        |
| 2026-12-09 | An entry's file and address come from two patterns with `{screen}` and `{state}`, not from a list kept by hand                                        | A list drifts as screens and states are added; a pattern gives every state's entry, and says which are missing                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-12-09 | `{screen}` is the register screen's name, and `{state}` the state's, each in lower case with dashes                                                   | The register's name is what the spec and the person call the screen; a path moves when a screen is refactored, the name doesn't                                                                                                                                                                                                                                                                                                                                                                                               |
| 2026-12-09 | A preview entry imports only its own screen, never a registry of all of them                                                                          | Measured: through a registry, a save to one screen reloaded every page, and redrew in up to 9.8 s against 2.1 s                                                                                                                                                                                                                                                                                                                                                                                                               |
| 2026-12-09 | An iOS development build asks its dev server which entry to show, through one dev-only screen; no deep link per entry                                 | iOS asks "Open in the app?" each time a link is opened, and nothing headless can answer it; Simulator automation needs the Accessibility permission                                                                                                                                                                                                                                                                                                                                                                           |
| 2026-12-09 | Previews are of the design register's screens only                                                                                                    | Every screen built goes through the design gate first, and the register names each screen's states                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2026-12-09 | `read --json` gains a `preview` field; nothing it already gives changes                                                                               | A tool built against the read as it was keeps working; `schema` stays 1                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 2026-12-09 | `start` must contain `{port}`; `entries` and `address` are patterns with `{screen}` and `{state}`, never a list                                       | `check` refuses a `start` without `{port}`, since previews run side by side; a list of entries drifts, a pattern says which are missing                                                                                                                                                                                                                                                                                                                                                                                       |
| 2026-12-09 | Whether entries ship is proved by an optional `preview.build { run, output }`                                                                         | Only the built output proves it: verify builds in a fresh checkout and searches the output for each entry's address and file and the dev-only screen. Without `build`, verify says plainly it can't prove it, rather than guessing from imports                                                                                                                                                                                                                                                                               |
| 2026-12-09 | The dev-only screen reads the current entry from a file the project's dev server serves, which the tool writes                                        | The project needs no server code of its own; a static file the dev server already serves is enough                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2026-12-09 | `preview.current { file, address }` names where the tool writes the current entry and where the dev-only screen fetches it; required with `devScreen` | Studio and code-kit must agree on one path, and the project, not the tool, says where its dev server serves static files. `file` is a path in a folder the dev server already serves (for Expo and Vite, `public/__preview.json`), holding `{ "screen", "state", "address" }` as JSON; `address` is the path the screen fetches (`/__preview.json`). `check` validates both, `read --json` passes `current` through, `init` drafts it from the framework, and `verify` searches the build for it too, so the file never ships |
| 2026-12-09 | One `preview` object for the project; a list per app is the way when a project needs it                                                               | No project needs it yet: the current projects run one dev server                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## In scope

- A `preview` section in `.claude/code-kit.json`, checked by `check` and every hook that loads the config.
- Init asking for it when a lane owns screens.
- A screen story's lane writing a preview entry for every state of each register screen it builds, from the project's own fixture data.
- The one dev-only screen an iOS development build uses to ask its dev server which entry to show.
- `verify` and the review checking that every state has its entry, that each entry imports only its own screen, and, with `preview.build`, that neither the entries nor the dev-only screen ship.
- `read --json` giving the preview config, each register screen's entries, and each active lane's worktree with the screens its story builds.
- The test fixture project with a preview.

## Out of scope

- Running the dev servers and simulators, and drawing the tiles: the tool's own.
- Screens that aren't in the design register.
- Android emulators.

## Data

The config's `preview`:

| Field       | Holds                                                                                                                                                                                                                                                     | Required         |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `start`     | the command that starts the dev server, run in the build's folder (the main checkout or a lane's worktree), with `{port}` where the port goes; it listens on 127.0.0.1 only                                                                               | yes              |
| `port`      | the port the dev server takes when nothing chooses one, 1 to 65535                                                                                                                                                                                        | yes              |
| `platforms` | one or more of `web`, `expo-web` and `ios`, each once                                                                                                                                                                                                     | yes              |
| `entries`   | where each entry's file is, a path in the repository with `{screen}` and `{state}`: `app/__preview/{screen}/{state}.tsx`                                                                                                                                  | yes              |
| `address`   | the path the dev server serves each entry at, starting with `/`, with `{screen}` and `{state}`: `/__preview/{screen}/{state}`                                                                                                                             | yes              |
| `devScreen` | the dev-only screen's file, through which an iOS development build asks its dev server which entry to show                                                                                                                                                | with `ios` only  |
| `current`   | `{ file, address }`: where the tool writes the current entry as JSON `{ "screen", "state", "address" }`, a path in a folder the dev server already serves (`public/__preview.json`), and the path the dev-only screen fetches it from (`/__preview.json`) | with `devScreen` |
| `build`     | `{ run, output }`: the command that builds the production app, and the folder in the repository it writes, which `verify` searches for the entries (PREV-5)                                                                                               | no               |
| `ios`       | `{ deviceType, build, app, bundleId }` for a simulator. Run the development build command in the preview checkout. The app path is relative to it and ends in .app.                                                                                       | no, iOS only     |

A project with a `preview` has a design gate with a register: previews are of the register's screens.

A preview entry, as the read gives it:

| Field     | Holds                                                                               |
| --------- | ----------------------------------------------------------------------------------- |
| `state`   | the state's name, as the spec's `**States:**` line gives it, or else the register's |
| `file`    | the entry's file, from `entries`                                                    |
| `address` | the path it's served at, from `address`                                             |
| `exists`  | whether the file is there, in the folder the screen is read from                    |

## Requirements

### PREV-1 A project's previews, in its config

`preview` in `.claude/code-kit.json` says how a project's previews start and where their entries are (Data, above). `check`, and every hook that loads the config, refuses a `preview` that lacks a field, has `start` without `{port}`, a port outside 1 to 65535, a platform it doesn't know or names twice, an `entries` path that isn't in the repository or an `entries` or `address` without both `{screen}` and `{state}`, an `address` that doesn't start with `/`, `ios` without `devScreen`, or no design register. Each refusal names the field and says what it must be.

**Acceptance**

- Given a `preview` with `start`, `port`, `platforms`, `entries` and `address`, and a design register, when `check` runs, then it passes.
- Given `start` without `{port}`, then `check` fails, saying the command needs `{port}` where the port goes.
- Given `platforms` naming `android`, then `check` fails, naming `web`, `expo-web` and `ios`.
- Given `ios` among the platforms and no `devScreen`, then `check` fails, saying an iOS development build needs the dev-only screen.
- Given `preview.ios` without the iOS platform, a required field, a valid bundle id or a project-relative .app path, `check` identifies the invalid configuration.
- Given a `preview` and no `designGate`, then `check` fails, saying previews are of the design register's screens.

### PREV-2 Init asks for previews when lanes own screens

When init sets a design gate (a lane owns screens), it asks how the project's dev server starts, its port, its platforms, where the entries go and what they're served at, drafts `preview` from the answers and the project's own files (its `package.json` scripts, an Expo or Vite config), and shows it with the rest of the config before anything is enforced. An existing setup with a design gate and no `preview` is asked on its next update. A project whose lanes own no screens isn't asked.

**Acceptance**

- Given a project whose web lane owns `apps/web/**` with screens, when init runs, then it drafts `preview` with the web app's dev command, `{port}` in it, and shows it before writing.
- Given a project with no screens, then init asks nothing about previews.

### PREV-3 A preview entry for every state

A screen story's lane writes, for each register screen its story builds (the entries its story or the design stories it depends on name), one preview entry for every state the spec lists for that screen, at the file `entries` gives, served at the address `address` gives. Each renders the screen in that state from the project's own fixture data, so the empty, loading and error states draw as well as the default. The lane's brief says which entries its story owes and where each goes. A preview entry isn't a screen for the design gate: writing one needs no design of its own. `verify` reports each state with no entry, naming the screen, the state and the file it should be at, and the review sends such a branch back.

**Acceptance**

- Given a story building "Practice block", whose spec lists default, empty and error, when the lane finishes, then `app/__preview/practice-block/default.tsx`, `…/empty.tsx` and `…/error.tsx` exist.
- Given the error entry missing, when `verify` runs, then it names Practice block's error state and the file it should be at.
- Given the design gate on `app/**/*.tsx`, when the lane writes `app/__preview/practice-block/error.tsx`, then the gate lets it through.

### PREV-4 An entry imports only its own screen

A preview entry imports its own screen, and fixtures and the project's providers, never another register screen and never a module that imports every screen (a registry). `verify` reports an entry that imports a file holding more than one register screen's import, or another register screen, and the review sends the branch back, naming the entry and what it imports.

**Acceptance**

- Given a preview entry that imports a registry of every screen, when the review runs, then it sends the branch back, naming the entry.
- Given an entry that imports its screen, a fixture file and the app's theme provider, then `verify` passes it.

### PREV-5 Entries never ship

The preview entries and the dev-only screen are served only by the development build: the production build holds neither the entries nor the dev-only screen's route. `verify` and the review check it for a screen story's branch, and send it back naming what ships. With `preview.build { run, output }`, `verify` builds the production app in a fresh checkout and searches the output for each entry's address and file, the entries' folder, the dev-only screen and the current-entry file's address and path. Without `build`, it says plainly that it can't prove the entries don't ship, rather than guessing from imports.

**Acceptance**

- Given the fixture project's production build, when its output is searched for the preview entries and the dev-only screen's route, then none is found.
- Given a branch whose production build serves a preview entry, when the review runs, then it sends the branch back, naming the entry.

### PREV-6 The dev-only screen for iOS

When a project opts into automatic simulator builds with `preview.ios`, its development server accepts a plain-text POST of the selected entry address at `current.address` on loopback. It checks the address against the project's own entries and returns success once the entry is available to the screen. The screen still reads the current entry by GET. The file-only setup below remains available to projects without this block.

A project previewing `ios` has one small screen, at `devScreen`, that only a development build has. Opened when the development build starts, it asks its own dev server which entry to show and shows it (the tool writes the current entry as JSON `{ "screen", "state", "address" }` to `preview.current.file`, in a folder the dev server already serves, and the screen fetches it from `preview.current.address`, so the project has no server code of its own for this), and asks again when told the entry changed, so a tool can move the simulator from state to state without a deep link per entry, Simulator automation or the Accessibility permission. Each lane's development build asks its own lane's dev server. The lane that owns the app's navigation writes it, once, and the review checks it is dev-only (PREV-5).

**Acceptance**

- Given the dev-only screen in a development build, when the tool says the entry is Practice block's error state, then the simulator shows that state without a dialog.
- Given the production build, then it has no dev-only screen and no current-entry file.
- Given a `devScreen` and no `preview.current`, or a `current` whose file is outside the repository or whose address doesn't start with /, then `check` fails, naming `preview.current`.

### PREV-7 The read gives the previews

`read --json` gives `preview`: null when the config has none, so the tool can say there's no preview set up and what the config needs; otherwise the config's fields (`devScreen`, `current` and `ios` null when the config has none), and:

- `screens`: each register screen, with its `file`, `screen` and `story`, and its `entries` (PREV-3) as the folder read holds them; a screen whose states neither its spec nor its register entry names has no entries and a `problem` saying so;
- `lanes`: each lane whose story is under way in a worktree (in progress, in review, sent back or waiting on the person), with its `lane`, `story`, `branch`, `worktree` and the `screens` its story builds, each with its `entries` as that worktree holds them.

Everything else the read gives is as it was, and `schema` stays 1.

**Acceptance**

- Given a project with no `preview`, when the tool reads, then `preview` is null, and the rest of the read is as before.
- Given a `preview` and a register screen whose spec lists default and empty, with only the default entry written, when the tool reads, then the screen has two entries, each with its file and address, default `exists` and empty not.
- Given a lane building that screen's story in its worktree, where it has written the empty entry, then that lane is listed with its worktree, and the screen's empty entry `exists` there.

### PREV-8 The fixture project previews

code-kit's test fixture has a `preview`, a register screen with entries for each of its states, and a production build the tests search (PREV-5), so every check above runs end to end.

**Acceptance**

- Given the fixture, when `npm test` runs, then PREV-1 to PREV-7 are each checked against it.

## Open questions

None.
