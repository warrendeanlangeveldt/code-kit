# 37. Moving a project to 1.0

**Status:** built, checked in `test/hooks.test.mjs`, `test/phase-one.mjs` and `test/units.test.mjs`
**Outcome:** The person moves each of their projects from the old layout to `.code-kit/` (spec 36) with one command, when they choose, after seeing every move it will make; nothing is lost, nothing moves while work is under way, and every clone of the project (a teammate's, a cloud machine's) follows with the same command.
**Actors:** the person, or the lead on their word; teammates and cloud machines with their own clones; code-kit's hooks, which hold the project still while it moves
**Depends on:** 36-the-projects-own-folder, 17-onboarding (the instructions and lane agents), 20-lean-lead (worktrees), 21-hub-adapter-and-reports, 32-a-project-on-a-cloud-machine

A migration moves committed files, ignored files and git worktrees, and makes a commit. Done while a lane is writing, it could lose an approval or a lane's uncommitted work; done silently, it puts a commit in the history nobody asked for. So it runs only when someone runs it, shows everything first, refuses while anything is in flight, and can be run again to finish if it's interrupted.

## Decisions

| Date       | Decision                                                                                                                                           | Why                                                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-13 | A project migrates only when someone runs `code-kit migrate --apply`; sessions only say it's due                                                   | It moves files and makes a commit, so it stays a deliberate act                                                           |
| 2026-12-13 | `code-kit migrate` with no flag is the dry run                                                                                                     | Seeing the moves is the safe default; doing them takes a word more                                                        |
| 2026-12-13 | It refuses while lanes run, the queue holds a branch, a worktree has uncommitted work, or the base has commits not on its remote                   | Nothing in flight can lose its place, and the migration commit is the only new one, so it is easy to read and to revert   |
| 2026-12-13 | Committed files move in one commit; ignored ones and worktrees move without one                                                                    | Git only records the committed part; the rest is this machine's                                                           |
| 2026-12-13 | In a clone whose committed part has already moved (a teammate's, a cloud machine's), `migrate --apply` moves only the local records                | Each clone has its own approvals, state and worktrees, which the commit can't carry                                       |
| 2026-12-13 | No `--back`: undoing is reverting the commit, on a project that then reads the old layout again (DIR-6), and moving the local records back by hand | Through 1.x the old layout still works, so a revert is safe; a command to undo it is code for a case that shouldn't arise |

## In scope

- `code-kit migrate`: the dry run, the refusals, the moves, the commit, finishing an interrupted move, and the local move in other clones.
- The wiring rendered again for the new paths: code-kit's section of `CLAUDE.md` and the lane agents.
- The lines code-kit added to the project's `.gitignore` and `.gitattributes`, taken out.
- The hub client and the cloud machine reading the new layout.

## Out of scope

- Moving back with a command.
- Migrating projects that aren't code-kit projects, or that have no config.
- Codex's wiring (spec 40): a project migrated before spec 40 gets it from init then.

## Data

The **migration journal**, `.code-kit/state/migration.json` while a move is under way: `{ started, by, steps: [{ step, done }] }`, each step one of the moves below in order. It is removed when the last step is done.

The moves, in order:

1. Check nothing is in flight (MIG-2).
2. Write `.code-kit/.gitignore` and `.code-kit/.gitattributes` (DIR-3).
3. `git mv` the config, the approval log and the baseline (when the project has one) to their new paths.
4. Move Git-tracked evidence under `state/reports/` and `state/spec-check/` with Git, including nested screenshots. Move the draft, approvals and the remaining local state without adding them to Git.
5. `git worktree move` each lane's worktree to `.code-kit/worktrees/lane-<lane>`, keeping its branch.
6. Take out of the project's `.gitignore` and `.gitattributes` exactly the lines init added for the old layout, and nothing else.
7. Render code-kit's section of `CLAUDE.md` and the lane agents again (ONB-8), now naming the new paths.
8. Commit the committed files that changed, and nothing else, as `Move code-kit's record to .code-kit/` with the version that moved it.

## Requirements

### MIG-1 The dry run

`code-kit migrate` (and `--json`) lists every move the migration would make, in order: each file and folder from and to, each worktree with its lane and branch, each line it would take out of `.gitignore` or `.gitattributes`, each wiring file it would render, and the commit's message and files. It then lists anything that would refuse the move (MIG-2), each with what to do. It changes nothing. On a project already in the new layout it says so; on one with no config it says there's nothing to move.

**Acceptance**

- Given a project in the old layout with two lanes' worktrees, when `code-kit migrate` runs, then it lists the config, the log, the approvals, the state, both worktrees with their branches, the two `.gitignore` lines and the agents, and `git status` is unchanged afterwards.
- Given a lane still claimed, then the dry run lists the moves and, after them, that the lane must finish or be released first.

### MIG-2 Nothing in flight

`code-kit migrate --apply` refuses, saying what is in flight and how to finish or release it, when any of these holds:

- a lane holds a claim (spec 23), or a session other than the one running the command is live (spec 19, SESS-1);
- the merge queue holds a branch or its lock is held;
- a lane's worktree, or the main checkout, has uncommitted changes to tracked files;
- the main checkout's branch has commits its upstream doesn't (when it has an upstream);
- an unmerged branch changes the config or the approval log (it would carry the old path back in when it merged).

Hooks in any session refuse every write while the journal exists, saying a migration is under way and how to finish it.

**Acceptance**

- Given a lane claimed by another session, when `migrate --apply` runs, then it refuses, naming the lane, its story and `code-kit lanes release`, and nothing moves.
- Given the main branch one commit ahead of `origin/main`, then it refuses, saying to push first.
- Given a root Git file that needs its old rules removed and is outside the lead’s paths, the preview identifies the ownership problem before moving any files.
- Given an unmerged branch that edits `.claude/code-kit.json`, then it refuses, naming the branch.
- Given a migration under way, when a lane in another session edits a file, then the edit is refused, saying the record is moving.

### MIG-3 The move

With nothing in flight, `migrate --apply` writes the journal, makes the moves in order, marking each done as it finishes, makes the commit, and removes the journal. Afterwards the project is in the new layout (spec 36): every approval in force is still in force for the time it had left, every lane's worktree is at its new path on its own branch with its work, and the event log, the queue's history and every other state read the same as before. The command ends by printing what moved and the commit.

**Acceptance**

- Given the fixture project in the old layout, with an approval in force, a lane's worktree with committed work on its branch, and a deferred story, when `migrate --apply` runs, then the approval still allows its package for the minutes it had left, the worktree is at `.code-kit/worktrees/lane-web` on the same branch and commit, the story is still deferred, and `code-kit replay` shows the same events.
- Given the move done, then the history has one new commit, which renames the config and the log, adds `.code-kit/.gitignore` and `.gitattributes`, changes the agents and `CLAUDE.md`, takes the old lines out of `.gitignore` and renames any previously tracked evidence. The migration never stages new local state.
- A report and screenshot tracked before the move have the same Git object IDs afterwards. A neighbouring untracked report stays local. Other tracked private state requires review.
- The migration commit records the protected kit changes as lead changes. Verification compares the new log and baseline with their original paths. Dropping a historical approval or adding an unapproved breach still fails verification. Retrying a rejected Git commit appends no duplicate audit entries.
- Given the move done, then the whole of `test/hooks.test.mjs`'s checks pass on the moved project.

### MIG-4 The wiring follows

The migration renders code-kit's section of `CLAUDE.md` and every lane agent again from the templates, naming the new paths, and keeps any text outside code-kit's markers as it was. Lines the project added to `.gitignore` or `.gitattributes` itself are kept, even when they name `.claude/`.

**Acceptance**

- Given a `CLAUDE.md` with the project's own notes before and after code-kit's section, when the project migrates, then only code-kit's section changed.
- Given `.gitignore` with `.claude/settings.local.json` added by the person, then that line is still there.

### MIG-5 An interrupted move finishes

If a migration stops part way (the process is killed, the machine sleeps, a step fails), the project is in layout `both` with the journal in place: hooks refuse writes (MIG-2, DIR-7), and `migrate` (dry run) lists the steps done and the steps left. `migrate --apply` carries on from the first step not done, without redoing one that is, and refuses only for what is in flight now. A step that fails says which step, the error, and that running the command again carries on.

**Acceptance**

- Given a migration killed after step 4, when `migrate --apply` runs again, then steps 5 to 8 run, the approvals and state are where step 4 put them, and there is one migration commit.
- Given step 5 failing because a worktree is locked, then the command names the worktree, the lock, and says to run it again once unlocked.

### MIG-6 Other clones follow

In a clone whose committed part has already moved (it pulled the migration commit) but whose own approvals, state or lane worktrees are still under `.claude/`, every session says so as it starts, and hooks refuse writes as in layout `both`. `migrate --apply` there moves only those local records and worktrees (steps 4 and 5), with the same refusals, and makes no commit. A cloud machine's clone (spec 32) is moved the same way by its own lead's session, and what the machine reports of itself (CLOUD-8) reads the new layout. The hub client reads and writes the new paths (spec 21).

**Acceptance**

- Given a teammate's clone with an approval in force under `.claude/approvals/`, when they pull the migration commit and run `migrate --apply`, then the approval moves to `.code-kit/approvals/` with its time left, and no commit is made. Local reports move alongside the tracked reports delivered by the pull. A duplicate file stops the move before either copy can be overwritten.
- Given a cloud machine's clone after the same pull, when its lead's session runs `migrate --apply`, then its records move and the machine's status reads from `.code-kit/state/`.

### MIG-7 Sessions say a migration is due

Every session in a project in the old layout, or in a clone whose local records haven't followed (MIG-6), is told once as it starts what's due and which command does it. `code-kit next` puts the migration first among what to do, and the mod's band shows it until it's done. Nobody is asked more than once a session.

**Acceptance**

- Given a project in the old layout, when a session starts, then it's told the record is still in `.claude/` and that `code-kit migrate` shows the moves; when `next` runs, then the migration comes first.

## Threat model

- **Sensitive:** the approvals and the approval log, while they move.
- **Who might attack it:** a lane agent running `code-kit migrate --apply` itself to move the record from under the rules, or writing into the gap a half-done move leaves.
- **Trust boundary:** the command itself, and the window while the journal exists.

## Security requirements

### MIG-8 Only the lead or the person migrates

`code-kit migrate --apply` run by a lane agent is refused, saying the lead or the person moves the record. While the journal exists, every hook refuses every write to either layout's record except the migration's own.

**Acceptance**

- Given a lane agent, when it runs `code-kit migrate --apply`, then it is refused and nothing moves.
- Given a migration under way, when the lead runs `code-kit approve dayjs --lane web`, then it is refused, saying to finish the migration first.

### MIG-9 A project stopped with work in progress

`migrate --paused` is an explicit alternative to draining the queue in MIG-2. Its preview names the edits retained in their checkouts, waiting branches, interrupted merges, old records on unmerged refs and reports it will carry. It starts at the configured local base commit. The default command continues to enforce MIG-2.

- A live claim, another live session, a running merger, a changed review, a conflicted index or an edit to migration files prevents the move.
- The migration commits both tools’ instructions with the record. Staged, unstaged and untracked work outside the move stays untouched. An explicitly named `--with` evidence test may change only its literal evidence destination, from the original Git blob. The journal remembers these paths.
- The current lane report and spec check are copied to the shared record. A differing private copy is retained under `state/before-migration`. A competing tracked copy requires reconciliation.
- Waiting branches retain their commits, review time, order, partners and holds. An interrupted merge returns to waiting. A staged change on the base keeps the review queued until the owner finishes it.
- Old branch tips stay intact. Verification refuses a merge which would restore legacy records. Git may relocate evidence only when the conflict is confined to identical evidence blobs and the resolved tree is unchanged.
- The same command resumes an interrupted migration. A retry with a different mode fails.

### MIG-10 Check the project before changing the record

Both regular and paused previews inspect the committed scripts, workflows, check triggers and placement rules against the proposed record and generated instructions. Include the files installed by the next init even when the migration itself leaves those files for later. Read Git’s effective ignore rules. Do not execute project code or change the working tree, index or journal.

**Acceptance**

- Identify consumers of old literal and joined record paths, including the source file and line or check name. Allow callers supporting both layouts and account for explicitly selected evidence writers. Report ambiguous directory prefixes for review.
- For a structure or placement manifest with a support list of globs, list the uncovered destinations. Identify each ignore rule hiding new shared files and the paths it hides. Existing tracked files stay tracked.
- A new `--apply` recomputes the findings. A blocking finding stops it before the journal opens. A machine-readable preview distinguishes blockers from advice. Resumption, local catch-up and report repair retain their recovery rules.

### MIG-11 Each lane's own state comes too

In the old layout each lane checkout kept its own reports, spec checks and screenshots in its own `.claude/state/`, hidden by an ignore rule. The move carries them into the shared record, file by file, so the lane audit doesn't read them as writes to the other record once the ignore rule goes.

**Acceptance**

- A report or spec check the shared record lacks moves into `.code-kit/state/`. A copy the record already holds, byte for byte, is removed. Anything else goes to `.code-kit/state/before-migration/lane-<lane>/`, so no file is lost or replaced, and a lane's file never becomes the queue, a claim or a review.
- Files the lane's branch commits stay with the branch. A lane copy that differs from one saved earlier stops the carry, naming both files.
- On a project an earlier version already moved, `code-kit migrate` previews the carry and `--apply` makes it, with no commit and no change to tracked files. Only the lead or the person applies it, from the main checkout. A lane whose claim is live waits until its story finishes or the lane is released.

## Open questions

| Question | Owner | Blocks |
| -------- | ----- | ------ |
| None.    |       |        |
