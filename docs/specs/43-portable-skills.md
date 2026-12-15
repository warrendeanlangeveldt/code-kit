# 43. Portable skills

**Status:** Implemented on the multi-agent branch, 14 December 2026  
**Depends on:** 17, 38 and 40.

## Requirements

### SKILL-1 One source for the lead's skills

Use the plugin's `skills/<name>/SKILL.md` as the source for both adapters. List the catalogue with `code-kit skill --json`. Return the original Claude instructions or render the Codex form with `code-kit skill <name> --tool claude|codex`.

- Keep project policy, requirements and review evidence in the source. Translate tool invocation, dispatch, lead actions and packaged resources in the adapter.
- The rendered project skills use the name `code-kit-<name>`. Reading a skill cannot take the lead.
- Limit `code-kit skill resource <path>` to packaged templates, the README and the plugin manifest. Reject arbitrary paths.

### SKILL-2 Install and refresh safely

Include the skills in the same wiring lifecycle as the generated lead instructions. On the new layout install them under `.agents/skills/code-kit-<name>/SKILL.md`. Protect kit wiring through the project's ordinary rules.

- A second init has no diff. Record a version and content digest. Keep newer files. Refuse to replace a project file, an edited skill or a symbolic link. Leave unrelated skills alone.
- Include generated files in `instructions --json`. Managed Codex dispatch requires current, committed wiring.

## Evidence

`test/phase-two.mjs` renders all fourteen skills in a Git project, checks both forms of review, reads an allowed resource, rejects an unrelated path and preserves a local change.
