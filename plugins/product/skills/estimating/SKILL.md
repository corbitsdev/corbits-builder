---
name: estimating
description: Estimates how long work will take and what it will cost, in agent time and model tokens; for a build plan's estimate and whenever the person asks about time or cost.
---

# Estimating

The person knows roughly how long the work takes and what it costs before it starts, and what would change that.

An estimate is in agent time, minutes or hours of agents working with how much runs in parallel, and in token cost on the active model. It is a range with the main thing that would move it, and it shows its arithmetic.

## Facts

- `builder usage` prints the active provider and model, and the tokens and wall time each coordinator and agent run has used in this project so far. That history is the best guide: scale from the runs most like the new work.
- Price comes from the provider's own pricing page, found by web search: its current price per million input and output tokens for that model.
- On a ChatGPT or other subscription sign-in, the plan covers tokens: say so and give the token count alone.

Check: someone could redo the arithmetic from what you wrote and reach the same range.
