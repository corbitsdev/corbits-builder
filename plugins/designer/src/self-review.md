Before the person sees this design, review it once as a stranger would, and fix what is wrong. Judge the pictures, not the code.

1. Read the rules in .inputs/form-factor/ again. Note each one with a number, a "no" or a "do not", what it says the system draws, and what it says the system decides about the look.
2. Look at every picture in out/.shots/ with shell's show, a few at a time. Check each against those rules and for these faults:

- Cut off: a toast, dialog, menu, shadow or focused item clipped by the edge of the screen or of its container.
- Covered: a list, button or last row that runs under a bar, a toast or a floating button.
- Short of the edge: a header, bar, divider or background that stops before the edge the others reach, often by a scrollbar's width.
- Outgrown: a focused or selected item that grows past the safe margin or over its neighbors.
- Too small: text or a target under the form factor's smallest size. Check the sizes in the CSS too.
- Not the app's: anything drawn that the system draws, or a look given to what the system decides.
- Half empty: a large blank area that the screen's own content, set larger or spaced better, should fill.
- Same picture twice: find out/.shots -name '*.png' -exec cksum {} + gives equal sums. Make the two states differ, or when one only repeats the screen's default, such as home/populated beside home, delete that picture.

3. Fix each fault with the smallest change that cures it. Keep every screen, state and flow, and the look: this is a review, not a redesign.
4. If you changed the design, run .inputs/links.ts again as before, then take every picture again to the same paths, since one style rule can move any screen. Look at the ones you fixed. Do this once; do not start another round.
5. Write out/.shots/self-review.json: { "found": [{ "picture": "home/paused.png", "problem": "The toast was cut off by the right edge", "fixed": true }] }, with an empty list when nothing was wrong.

Reply in one or two plain sentences: what you fixed, and what you left and why.
