# Sam: an AI shop assistant, built in public

Sam answers customers of a small online electronics store in **Arabic and English**. He answers only from the store's own documents, checks stock, prices and delivery with real tools, refuses what the rules forbid, and hands off to staff when he should.

The store, **Electronics**, is made up. The engineering is real: every change to Sam must pass an exam of **384 conversations** before it ships.

![Sam's chat next to the store page and the "Behind the scenes" panel](docs/screenshot.png)

## Exam results

| Version | What changed | Passed |
|---|---|---|
| v1 | Answers from the store docs | 217 / 237 |
| v1.3 | Tighter rules, Arabic fixes | 233 / 239 |
| v2.0 | Tools: stock, price, delivery | 310 / 335 |
| v2.1 | Tool fixes | 332 / 335 |
| **v2.5** | Reply checks, holidays, edge cases | **378 / 384** (98%) |

Latest run: 193/195 English, 184/188 Arabic, 1/1 other language. Every run is saved in [`evals/results/`](evals/results/) with the model, each conversation and why a case failed.

## How Sam works

- **Rules first.** Sam's job is written by the store owner in plain words ([`business/sam-job.md`](business/sam-job.md)) and turned into an approved role: 21 things he can do, 22 he cannot, 10 reasons to hand off ([`business/sam-role.md`](business/sam-role.md)).
- **Facts come from the right place, never from memory:**
  - price and stock come from the database, through `check_products`
  - delivery fees, totals and dates are calculated in code, through `quote_delivery`
  - policies (returns, warranty, payment, privacy) come from [`business/docs/`](business/docs/), through `search_store_docs`
- **Limits are enforced in code, not only in the prompt.** Replies are checked before they reach the customer (no made-up discounts, no promises the store can't keep). Some requests always go to a person: `hand_off`.
- **Behind the scenes panel (local only).** Shows what Sam thought, which tools he called, which safety checks ran, and the result.

## The exam

[`evals/cases.json`](evals/cases.json) holds 384 conversations. Each case says what the **last reply must** contain, what it **must not** contain, which **tool must be called**, and filler phrases banned in every reply (English and Arabic). Run it with:

```bash
node evals/run.ts v2.5            # full exam
node evals/run.ts v2.5 --repeat 3 # run each case 3 times to catch flaky answers
```

## Run it locally

```bash
cd app
npm install
echo "ANTHROPIC_API_KEY=your-key" > .env.local   # never commit this file
npm run dev     # http://localhost:3000
npm test        # unit tests for tools, checks and store docs
```

Chats are stored in a local SQLite file (`app/data/`, not in git) and deleted after 30 days.

## Stack

Next.js, TypeScript, Tailwind · Claude API (`@anthropic-ai/sdk`, tool runner) · SQLite with Drizzle · store docs as Markdown · evals in TypeScript.

## Built with a team of AI agents

The code is written with Claude Code, directed by me. The project has its own team in [`.claude/`](.claude/): a **designer** for Sam's role, a **builder**, a **tester** who writes and runs the exam, and a **reviewer**. Every chapter follows the same order: decide the rules, write the exam, build, run all tests.

## Chapters

| # | Chapter | Status |
|---|---|---|
| 0 | The business: store, products, docs, Sam's job | done |
| 1 | The team that builds it: CLAUDE.md, 4 agents, 2 skills | done |
| 2 | Sam v1: answers customers from the docs | done (v1.3, 233/239) |
| 3 | Sam v2: tools for stock, price, delivery | done (v2.5, 378/384) |
| 4 | Sam v3: orders with customer confirm and staff approval | next |
| 5 | Public demo: limits, daily budget, hosting | later |

I post the story of each chapter on [LinkedIn](https://www.linkedin.com/in/nourhan-farhat-70133474).

---
Built by [Nourhan Farhat](https://github.com/Nourhan997), software engineer. More at [nourfacom.vercel.app](https://nourfacom.vercel.app).
