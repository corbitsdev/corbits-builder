# Plan

`@corbits-builder/plan`: the rules for where a project's plan stands, such
as when a step or group is finished, and the functions that read and change
a plan, such as listing its action steps or cancelling a step.

## Where it fits

A plain shared library over plan data, with no runtime of its own. Reads and
rules return answers, and the functions that change a plan edit the plan
they are given. It depends only on [`@corbits-builder/schemas`][schemas],
whose `plan` module holds the plan's shapes. The [hub][hub], the plugin host,
the plugin SDK and the [interface][web] all read a plan through it instead of
each working it out by hand.

## Working on it

A rule here changes what every reader of a plan sees, so each rule is
decided here and nowhere else. `bun run lint` refuses a test of a step state
for skipped or cancelled, or a list of finished states, anywhere outside this
package. `bun run boundaries` keeps this package from importing anything but
the schemas, and `bun run test` runs the tests.

[schemas]: https://github.com/corbitsdev/corbits-builder/tree/main/packages/schemas
[hub]: https://github.com/corbitsdev/corbits-builder/tree/main/apps/hub
[web]: https://github.com/corbitsdev/corbits-builder/tree/main/apps/web
