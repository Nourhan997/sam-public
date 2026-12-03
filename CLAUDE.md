# Sam — AI shop assistant for "Electronics" (made-up UAE store, AED)

Built in public, step by step. Owner: Nourhan (decides every business rule). See README.md for chapters.

## Folders
- `business/` — the source of truth: `docs/` (store facts), `sam-job.md` (Nourhan's words), `sam-role.md` (approved role). Never change these without Nourhan's OK.
- `sam/` — Sam's prompt and tools (built from `business/`).
- `app/` — Next.js + TypeScript + Tailwind (customer chat, later staff room).
- `evals/` — Sam's exam and results. Only the tester agent writes here.
- `story/` — notes for LinkedIn posts, one file per chapter.

## Rules
- Stack: Next.js + TS, `@anthropic-ai/sdk` (tool runner), SQLite via Drizzle. No Python.
- Sam may say only what `business/docs/` supports. Limits Sam must never break go in code, not only in the prompt.
- After any change to Sam (prompt, tools, model): run the whole exam, not only new cases.
- Explain in simple English. One step at a time. Never commit or push unless Nourhan asks.
