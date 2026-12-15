# This project

One TypeScript package on Bun, with no framework. The greeting in `src/index.ts`, its entry point, is a placeholder.

- Tests sit beside the code as `src/<name>.test.ts`, using `bun:test`.
- Scripts: `start` runs it, `test`, `typecheck`, and `build` into `dist/`. Change what a script runs as the project needs, such as a library's build emitting types.
- Add a dependency with `bun add`, so `bun.lock` stays in step for frozen installs.
