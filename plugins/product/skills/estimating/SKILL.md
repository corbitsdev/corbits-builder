---
name: estimating
description: Estimates how long work will take and what it will cost, in agent time and model tokens; for a build plan's estimate and whenever the person asks about time or cost.
---

# Estimating

Give a practical range in plain American English, in three lines:

- **Time**: low to high agent minutes, scaled from the most similar runs in `builder usage`.
- **Tokens and cost**: a rough token range from the same runs, and dollars at the model's current published prices, looked up on the provider's pricing page. On a subscription sign-in such as ChatGPT, say the plan covers tokens and give the token range alone.
- **Main driver**: the one unknown most likely to push the work to the high end.

Round the numbers. With no similar runs yet, say the range is a first guess.
