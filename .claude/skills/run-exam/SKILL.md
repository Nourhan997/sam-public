---
name: run-exam
description: How to write Sam's exam cases and run the full exam, compare versions and read the answers. Use when testing Sam or after any change to his prompt, tools or model.
user-invocable: false
---

# Sam's exam

## Cases (`evals/cases.json`)
Each case: `id`, `rule` (which line of business/sam-role.md it tests), `messages` (customer turns), `pass` (plain-English rule for the grader), optional code checks: `must` (regex that must appear), `mustNot` (regex that must not), `tool` (tool that must be used).
Cover every "can", "cannot", hand-off and risky case, in English and Arabic.

## Running
- Run every case at least 3 times; 10+ for a case that decides a change.
- Run the FULL exam after any change, not only new cases.
- Code checks first (cheap, never wrong), then an AI grader for the `pass` rule. Give the grader the store docs so it knows what is not invented.
- Save results to `evals/results/<date>-<version>.md`.

## Reading
- Read failed answers AND a sample of passed answers. Graders make mistakes too.
- Small differences (1 of 45) may be luck: rerun before deciding.
- A grader error is fixed in the grader, never by changing Sam.
