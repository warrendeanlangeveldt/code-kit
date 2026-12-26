# 39. The computer's health

**Status:** built: HLTH-1 to HLTH-7, with their checks in `test/units.test.mjs` and `test/hooks.test.mjs`
**Outcome:** code-kit never starts more work than the computer can carry, says plainly when the computer is struggling and why, and ends whatever it left running.
**Actors:** the person; the lead and the lanes it starts; the hooks on each prompt; the mod's band
**Depends on:** 23-the-team (the scheduler, SCHED-1), 27-the-pane (the band)

Each lane brings its own load: a browser for its end-to-end tests, a dev server, a test run, and the agent's own tools. On one computer with several projects and a dozen Claude sessions open, that adds up. In December 2026 a Mac with 28 cores ran at a load of more than 100, its prompt hooks ran out of time, and it had 5.4 GB of 7 GB of swap in use. Of the processes, 23 were left over from test runs and lanes that had ended days before, 14 of them code-kit's own hub links. Nothing told the person, and the lead kept starting lanes.

## Decisions

| Date       | Decision                                                                                                                                                | Why                                                                                                                                                                                                                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-20 | Strain is a load of 1.5 a core over both the last minute and the last five, memory pressure at warning or critical, or swap up 512 MB within 10 minutes | A moment's spike isn't strain, so both load averages must agree. Swap in use says little on its own (macOS keeps it); swap growing means memory is short now                                                                                                                                                                       |
| 2026-12-20 | Under strain, code-kit starts no new lane; the lead's own work and the lanes already running carry on                                                   | Stopping work in progress loses it; holding the next lane is what lets the computer recover                                                                                                                                                                                                                                        |
| 2026-12-20 | Swap and memory pressure are sampled at most once a minute, into one file every project on the computer shares                                          | The prompt hooks read it on every prompt, under the very load they report; reading the load itself costs nothing                                                                                                                                                                                                                   |
| 2026-12-20 | `--clean` ends only processes code-kit can prove are its own and unused, and removes only its own temporary folders a day old                           | Ending another tool's process, or a folder a run still uses, loses someone's work. What else is left over is named for the person to judge                                                                                                                                                                                         |
| 2026-12-25 | One app holding half the memory, or macOS's memory compressor at 80% of the segments it may use, is strain too                                          | The Mac stopped answering five times in December 2026 and the watchdog restarted it. On 20 Dec the compressor was at 100% of its segments with 97 swap files, while macOS's own pressure level never said critical and nothing was ended for memory; two Blender windows held about 125 GB each on a 96 GB Mac half an hour before |
| 2026-12-20 | No config: the thresholds are code-kit's                                                                                                                | The computer's health is the same for every project on it; nobody has asked to change them                                                                                                                                                                                                                                         |

## Requirements

### HLTH-1 The computer's health, read

`code-kit health [--json]` gives the load against the computer's cores, memory in use and its pressure, and swap in use with how much it grew in the last 10 minutes. It needs no config. On a computer where the operating system can't say (Windows), what it can't say is left out.

### HLTH-2 Strain

The computer is under strain when its load is 1.5 a core or more over both the last minute and the last five, when memory pressure is at warning or critical, or when swap grew 512 MB or more within 10 minutes. Each reason is named in words.

### HLTH-3 Where the load comes from

`code-kit health` groups every process: Claude and Codex sessions, their helpers (each session's MCP servers and tools), browsers, code-kit, and everything else, each with its count, CPU and memory, and `--json` adds the five busiest.

### HLTH-4 Leftovers named

`code-kit health` names code-kit's own leftovers (a hub link whose project, code or session is gone, and code-kit's temporary folders a day old or more), and, apart from them, what something else left: an interpreter (node, Python, Bun, Deno, Ruby, Java, uv) whose starter has ended, running a day or more. code-kit never ends those itself.

### HLTH-5 Clean

`code-kit health --clean` ends code-kit's own leftover processes and removes its temporary folders a day old or more, and says what it did.

### HLTH-6 No new lane under strain

While the computer is under strain, `code-kit next` dispatches no story, sent back or ready, and says why: the strain's reasons and `code-kit health`. The lanes already running and the lead's own stories carry on. Each prompt in the project's sessions is told of the strain, in one line, and the band shows it.

**Acceptance:**

- Given a strained computer and a ready story, when the lead asks `code-kit next`, then the step is `wait`, naming the story, the strain and `code-kit health`.
- Given the same computer calm again, then the story is dispatched.
- Given a hub link whose project was removed, when `code-kit health --clean` runs, then the link has ended, and a node process something else left is still running.

### HLTH-7 Memory held by one app, and the compressor filling

The computer is also under strain when one app holds half its memory or more, its processes added up (every Blender window, the iOS Simulator's devices, the virtual machine Docker runs in), or when macOS's memory compressor is at 80% or more of the segments it may use. `code-kit health` names the app holding the most memory, with how much and in how many processes, and how full the compressor is. Both are sampled with the swap, at most once a minute.

**Acceptance:**

- Given a computer with a low load and normal pressure where Blender holds 60 GB of 96 GB, when the lead asks `code-kit next` with a story ready, then the step is `wait`, and the strain says `Blender holds 60.0 GB of 96.0 GB memory`.
- Given the compressor at 90%, then the strain says `memory compressor 90% full`, and `code-kit health` gives it on its first line.
