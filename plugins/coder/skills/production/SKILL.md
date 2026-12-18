---
name: production
description: Making an app ready to publish anywhere, and fixing it when a publish was held back.
---

# Ready to publish

An app is published from its saved code alone, on a fresh machine, by its `stack.production` commands. The saved code leaves out `node_modules`, `dist`, `.git`, `.scratch`, `.env` files, keys and database files.

## Good looks like

- What people enter is written inside the `data` folders, since each release replaces everything else.
- `stack.production` changes with how the app installs, builds, starts or keeps data.
- An app with sign-in lets its first real person in, such as by sign-up.

## How to check it

Copy the saved code to a clean folder, run `install`, `build` and `start` with the port variable set, and open the app.

## When a publish was held back

Its message names the failed command and its output. Reproduce it here, fix the cause, check again, and say what was wrong.
