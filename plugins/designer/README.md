# Designer plugin

Owns visual design selection, layout decisions, mockup workflows, and the `guided-design` plan.

## Actions

- `design-application`: Lets the user choose a visual theme, palette, and typography.
- `decide-layout`: Lets the user pick navigation and record list layouts.
- `mockup`: Generates and refines design options.
- `choose` and `review`: Let the user compare options and approve a design.

## Form factors

`assets/form-factors/` holds the built-in kinds of screen. When none fits, the coordinator writes one with the `create-form-factor` skill and saves it in the project value `design.form-factors`; `design.form-factor` names the ones a project uses.

Each form factor gets a design of its own, reviewed and approved on its own. When a project has several, `mockup` takes the one it is for as `formFactor` and refuses to run without it, and `review` takes the same field. A design made for several before this rule stays whole: its label alone changes it.

## Intent

Guides the user from aesthetic direction to an approved design before coding starts.
