---
name: estimating
description: Estimates how long work will take and what it will cost, in agent time and model tokens; for a build plan's estimate and whenever the person asks about time or cost.
---

# Estimating

Write in plain American English with active voice, short sentences, and zero contractions. Tell the person how long the work takes, what it costs before it starts, and the main factor that would change the range.

## Required inputs

- Run `builder usage` to read the active provider, model, and tokens per minute from runs already completed in this project. Scale from the runs most similar to the new work.
- Find current per-million input and output token prices for that model from the provider's pricing page via web search.
- On a ChatGPT or other subscription sign-in, state that the subscription covers tokens and report the token count range alone.

## Required arithmetic

Show every step explicitly so anyone can verify the numbers:

1. **Per-slice minutes**: Assign a low-to-high minute range to each slice (`Slice 1: a-b min`, `Slice 2: c-d min`, ...), noting any parallel slices. Verify that the exact sum of low bounds and high bounds equals the stated total range.
2. **Token volume**: Compute low and high totals using `minutes × tokens/min = total tokens`, split into input and output tokens based on `builder usage`.
3. **Token cost**: Multiply `(input tokens / 1,000,000) × input rate + (output tokens / 1,000,000) × output rate` for both low and high bounds, or omit dollar cost on a subscription sign-in.
4. **Main driver**: Name the single technical unknown most likely to move the work toward the high end.

## Check before saving

- Per-slice low and high minutes sum exactly to the stated total time range.
- `minutes × tokens/min = total tokens` matches the stated token range.
- Per-million input and output rate arithmetic reproduces the exact stated dollar range (or subscription note).
