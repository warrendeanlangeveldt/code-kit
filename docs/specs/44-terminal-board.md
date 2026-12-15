# 44. Terminal board

**Status:** Implemented on the multi-agent branch, 14 December 2026  
**Depends on:** 27, 31, 34 and 42.

## Requirements

### BOARD-1 Show the current project in a terminal

`code-kit board` reads the same status, next step, session ownership, decision records, queue and journal as the existing tools. Reuse the mod's progress, lane, urgency, stream and log projections. Reading the board cannot elect a lead, start a worker or approve a decision.

- Show the lead tool, reported model when available, build progress and next step. Display the loop pause and queue pause separately. A milestone without testable requirements shows the completed story count.
- List the person's open decisions, active and idle lanes, running claims, ready stories, queued branches and recent activity. Strip terminal control characters from project text.
- A project without a live lead still shows its work.

### BOARD-2 Refresh and filter

`--stream <name>` selects a configured stream, including shared lanes. By default use the session's stream when assigned. A terminal without a session sees the project. Refuse an unknown stream.

- `--json` returns the same view as structured data. `--watch` refreshes every two seconds. A terminal repaints and a pipe receives successive snapshots. Stop watching with Ctrl+C.
- Keep decisions and queue actions in their existing commands. Closing the board leaves the project as it was.

## Evidence

`test/lead.mjs` checks the board across a handover with a live claim, a pending question and a paused queue. It also checks shared lanes, question isolation between streams and the next watch refresh after a pause changes.
