# Native apps plugin

Teaches the coder to build Xcode projects and to operate a running mobile app.

## Contents

- `plugin.ts`: Declares the toggleable `native-apps` plugin.
- `skills/xcode-build/`: Builds, renders `#Preview` images, tests, reads logs and debugs with [MobileBuildMCP](https://github.com/getsentry/MobileBuildMCP).
- `skills/mobile-simulator/`: Taps, types, takes screenshots and records motion in a running app with [agent-device](https://agent-device.dev/).

## Intent

Both tools are command-line programs, so the coder runs them from its shell and the plugin needs no agent, action or host command. They work only in a folder project set to **Unrestricted** on a Mac, because Xcode and simulators do not run in the sandbox. iOS and macOS apps can't be built on any other computer, so the coder stops there before writing code.

The skills start both tools with `bun x`, because Builder brings its own `bun` and a person may not have Node.

The skills pin each tool's version. After raising one, run every command in the skill against a small app on a simulator. iOS simulators are the tested path; Android and physical devices are not tested yet.
