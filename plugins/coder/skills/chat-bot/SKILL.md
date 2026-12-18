---
name: chat-bot
description: Building a team chat bot (Slack, Discord, Teams) that the person sets up from the README and that works on first connect.
---

# A team chat bot

## Good looks like

- It uses the platform's maintained, typed library, such as `@slack/bolt`, `discord.js` or `@microsoft/teams.apps`, for signatures, retries, rate limits and reconnects.
- It gets events over a socket it opens to the platform where one exists, so it needs no public address. Where the platform only calls a public URL, trying it live needs a deployment: say so.
- Each event's handling is a plain function apart from the library, so tests and a replay script drive it with recorded events in `fixtures/`, from the platform's documented examples.
- Secrets live only in environment variables, listed in `.env.example`. The bot stops at start with one line naming each missing one.
- README.md's Set-up section gives every step on the platform's developer site in order, from registering the app to the variable for each token, and marks those that need a deployment.

## How to check it

Offline, with no token: the tests, a replay of each fixture printing what the bot would send, and a start with no secrets.
