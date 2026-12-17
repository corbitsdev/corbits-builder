---
name: running-an-app
description: Start an app of any common kind (Node, Vite, Next, static files, Python, Docker) and show it in the person's Preview in Builder with builder preview. Use after building, importing or changing an app the person should try.
---

# Running an app

## Outcome

The person opens Preview in Builder and the app answers there, without asking, and it opens again
after Builder restarts.

## Show it

The start command must read its port from `$PORT` and bind `127.0.0.1` or `0.0.0.0`.

When your workspace is the project's app, declare how it runs and Builder starts it from there whenever
someone opens Preview, with a free port in `$PORT`:

```sh
builder preview --run 'npx vite --host 127.0.0.1 --port $PORT --strictPort'
```

A dev server whose API needs a second port names it: `--extraPorts API_PORT`.

Static files need a server too. Add `--directory dist` when the pages are in a build folder:

```sh
builder preview --run 'python3 -m http.server $PORT --bind 127.0.0.1'
```

Always let Builder start the app. Your shell cannot bind or curl loopback ports, so a server you
start there fails. Builder checks that the app answers.

## Check it

`builder preview` with no argument says what is declared and whether it answers, and gives the
address Preview shows. Open that address with `builder look` and look at it as the person would.
If it fails, read the log it prints, fix it and declare again.
`builder preview --stop` clears it.
