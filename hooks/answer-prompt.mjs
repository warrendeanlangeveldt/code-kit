#!/usr/bin/env node
// UserPromptSubmit (docs/specs/15-decisions-and-journal.md, ASK-6): the session that asked a question hears
// its answer when it was given anywhere but its own conversation (another tool that shares the project,
// or chat recorded by another session), once, at the start of its next turn, in the words the pane's
// prompt uses. A message that already carries those words (the other tool typed them in) gets nothing
// added. Nothing here ever stops the message.
import { hookAct, answer } from './lib/hook.mjs';

import { loadConfig } from './lib/config.mjs';
import { answerWords, markHeard, unheardAnswers } from './lib/questions.mjs';

try {
  const input = hookAct('prompt');
  const session = input.session ?? null;
  const project = input.project;
  if (session && loadConfig(project).config) {
    const prompt = String(input.prompt ?? '');
    const told = [];
    for (const q of unheardAnswers(project, session)) {
      const words = answerWords(q);
      if (!prompt.includes(words)) told.push(words);
      markHeard(project, q.id);
    }
    if (told.length)
      answer(
        'context',
        `code-kit: answered outside this conversation since your last turn:\n${told.join('\n')}`,
      );
  }
} catch {
  // A record code-kit can't read tells nothing; the message goes on.
}
