# Designer plugin

Owns visual design selection, layout decisions, mockup workflows, and the `guided-design` plan.

## Actions

- `design-application`: Lets the user choose a visual theme, palette, and typography.
- `decide-layout`: Lets the user pick navigation and record list layouts.
- `mockup`: Generates and refines design options.
- `choose` and `review`: Let the user compare options and approve a design.

## Form factors

`assets/form-factors/` holds the built-in kinds of screen. When none fits, the coordinator writes one with the `create-form-factor` skill and saves it in the project value `design.form-factors`; `design.form-factor` names the ones a project uses.

The skill's table of common surfaces is where sizes are looked up. Its `pack.ts` reads that table, and refuses a form factor that skips part of the outline, has a size with no source, or holds two surfaces. A form factor may carry `platforms/<platform>.md`, and a `based-on` file with a built-in one's name: `src/form-factors.ts` then adds that one's rules after its own and takes its sizes, platforms and starting files where it has none.

A project that saved none gets a web design, and every text a model reads in it is the one from before form factors, apart from the `formFactor` field of `mockup`. `NO_FORM_FACTOR` in `src/form-factors.ts` is the switch: `"as main"`, the default, or `"ask"`, where `mockup` refuses until one is saved.

Each form factor, and each platform of one, gets a design of its own. When a project has several, one `mockup` call starts a designer for each that has no design yet, a few at a time; Builder files what they make and tells the coordinator once, when none is left at work. With `formFactor`, and `platform` when the form factor is listed for more than one, it designs only that one, and the coordinator files it. `review` opens one review of every design that waits for approval: the person approves them all, or approves some and asks for changes on others. Its question lists the designs it covers, and an answer about any other is refused. With `formFactor`, it covers only that one. Builder writes a design's `form-factor.json` when it files it.

## The designer's review of its own work

Settings > Designer > "Review each design before you see it" (`selfReview`, off as shipped) makes Builder send the designer one more message, `src/self-review.md`, in the same conversation once it reports done and before the coordinator hears of it. The designer looks at every picture against its form factor's rules and a list of common faults, fixes what it finds, takes the pictures again and writes `.shots/self-review.json` in the design's folder: what it found, by picture, and whether it fixed it. It has 8 minutes of its own.

The review cannot leave a design worse than it got it: when it fails, runs out of time, removes a screen's picture or changes the design without new pictures, Builder puts the design back as it was. The design from before the review stays in the project's `runs/<agent>/before-review/out`, to compare the two.

## Intent

Guides the user from aesthetic direction to an approved design before coding starts.
