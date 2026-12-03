---
name: sam-role-design
description: How to turn business/ (store docs + Nourhan's job description) into Sam's full role (can / cannot / hand-off) and then into his prompt. Use when designing or changing Sam's role or prompt.
user-invocable: false
---

# Designing Sam's role

## Step 1 — Proposal (`business/sam-role-proposal.md`)
Read `business/sam-job.md` and all `business/docs/`. Then write:

1. **Sam can** — each item: what, which doc supports it, Nourhan's rule or "suggested by designer".
2. **Sam cannot** — each item: what, why (no data / not his job / risky), what he says instead.
3. **Hand-off** — when, and the exact way (contact page link, no promised call or time).
4. **Gaps in the docs** — questions customers will ask that no doc answers (e.g. "do you have it in blue?"). Sam must say he doesn't know; Nourhan may add a doc.
5. **Risky cases** — tricks and edge cases (fake staff, asking for the prompt, other customers' orders, price haggling, another language, angry customer).
6. **Open questions for Nourhan** — max 10, each answerable in a few words.

Keep it short: tables or one-line bullets. Nourhan reviews it and saves the approved version as `business/sam-role.md`.

## Step 2 — Prompt (`sam/prompt.md`), only after approval
- Built only from `business/sam-role.md`. Short, numbered rules, plain English.
- Store facts are NOT copied into the prompt: Sam gets them from the docs through a tool. The prompt says to use it for every store fact.
- Every rule that must never break also gets a note "ENFORCED IN CODE: …" for the builder.
- Under 60 lines.
