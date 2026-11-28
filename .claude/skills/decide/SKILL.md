---
name: decide
description: Let the user decide spec or policy questions. Use when an Issue needs a spec or policy decision, when a gap in the spec turns up during implementation, or when preparing the questions on a needs-decision Issue.
---

# Decide with questions and recommendations

When an Issue needs a spec or policy decision, list the open points and give each one options and a recommendation, so the user can answer with "yes" or a number. The user decides; the agent researches, organises, recommends and records.

## Rules

- Do not decide for the user. Do not implement anything that depends on an open point until it is decided (independent parts may go ahead).
- Do not guess. Go ahead with a provisional value only when the user accepted it as a deferral (below).
- Do not ask about facts you can look up. Ask only about goals, preferences and trade-offs.

## Steps

1. **Read** the Issue and its comments, related ADRs (`docs/adr/README.md`), related docs and code, and earlier `Q → A` records. Write what you learned as premises, with sources.
2. **Find the open points**. Checklist (not every item becomes a question): scope (what it does and does not do), data (what is kept, when two things count as the same, state changes), screen flow (empty, loading, failure), quality (speed, battery, privacy), external pieces (libraries, OS features, network, what happens without them), edge cases and failure, constraints (devices, environments, existing ADRs), wording, and how done is checked. Drop points whose answer would not change the implementation or the checks.
3. **Order by dependency**: a point can be asked now when everything it depends on is decided. If another answer would make a question unnecessary, ask it next round. If an answer only changes the recommendation, give a conditional one ("if Q1 is A then B, else C").
4. **Pick** up to 5 questions, largest impact and uncertainty first. The rest wait for the next round.
5. **Write** each question in the format below.
6. **Ask** (interactive or prepared mode, below).
7. **Record** every answer on the Issue as `Q → A`. Re-ask an ambiguous answer under the same number.
8. **Next round**: add points whose prerequisites are now decided and go back to 3. Stop when nothing is left to ask and the user agrees.
9. **Apply** the decisions ("After deciding").

### Deferral

A deferred point is left undecided in this Issue (different from "next round"). Give it a provisional value (if any) and when to decide again. If you propose a deferral, make it a numbered question whose recommendation is "defer (provisional: ..., revisit: ...)" so "yes" accepts it. Use a provisional value only when the user accepted it.

## Question format

```markdown
**Q3. When the user cannot answer, show the correct answer right away?**
Why it matters: changes the screen flow and what gets recorded.

| Option | What | Trade-off |
|---|---|---|
| A | Show it right away | Fast. Less effort to recall |
| B | Show a hint once, then the answer | More recall practice. One more step |
| C | Do not show it until next time | Better recall later. Unknown for now |

Recommendation: B. Keeps the recall effort without leaving the user stuck.
```

Numbers run through the whole Issue and are never reused. 2-4 options each. When goals or preferences are unknown, write "No recommendation: <why>", or ask an open question without options (options steer the answer).

After the questions, always explain how to answer:

- "yes": accept every recommendation (conditional ones per the earlier answers). Questions without a recommendation need their own answer.
- "3 is B", "1 yes, 3 C": answer by number. Unmentioned numbers stay open.
- "4 defer": leave it undecided in this Issue (confirm the provisional value and when to revisit).
- Free text is fine.

## Mode 1: interactive

Ask the user in the session. Where `AskUserQuestion` is available, use it with the recommended option first and marked "(recommended)" (it takes up to 4 questions per call). Otherwise write the questions in the reply and wait. Record each answer on the Issue as it comes, not only in the conversation.

Subagents (`implementer`, `adversarial-reviewer`) cannot ask the user. When they find a gap, they write the question in this format in their report; the main agent asks.

## Mode 2: prepared

For a `needs-decision` Issue that the user will read later, post a comment:

```markdown
## Questions and recommendations (round 1, YYYY-MM-DD)

### What we know
- Fact (source: docs/adr/..., `src/domain/...`, a comment)

### Questions
(Q1-Q5 in the format above)

### How to answer
- "yes" accepts every recommendation
- "2 is B" answers by number; Q4 has no recommendation and needs its own answer
- "5 defer" leaves it undecided (say whether to use a provisional value)

### Asked next (once these are answered)
- If Q2 is A: ...
```

Add a new comment with continued numbers for each round.

## Record format

```markdown
## Decided (YYYY-MM-DD)

- Q3: show the correct answer right away? → A: B (hint once, then the answer; as recommended)
- Q4: ... → A: deferred. Provisional: ..., revisit: ...
```

If the user's words differ from the options, keep their words and add your reading in parentheses.

## After deciding

- **ADR**: decisions someone will want the "why" of later become an ADR, with the options (from the questions) and why each was rejected. Update the index in `docs/adr/README.md`.
- **Affected Issues**: fix the body (prerequisites, acceptance criteria, out of scope) and labels of Issues that depend on the decision. Remove `needs-decision` from the decided Issue; add `ready` if it can now be worked on.
- Close a decision Issue only after its ADR is merged.
