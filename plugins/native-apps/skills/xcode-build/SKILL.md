---
name: xcode-build
description: Build, run, test and debug an Xcode project or Swift package with MobileBuildMCP, for iOS, iPhone, iPad and macOS apps written in Swift, SwiftUI or Objective-C. Use to compile, launch in a simulator, run XCTest, read app logs or set LLDB breakpoints.
---

# Building with Xcode

This needs a Mac with Xcode, in a project set to Unrestricted. If `.inputs/workspace-map.md` says the project is Sandboxed, stop and say in your report that the person has to change it.

Apps with their own build command, such as Expo, React Native, Flutter or Gradle, build with that command. Use this skill for their Xcode side only when it fails.

## The command

Each shell call starts fresh, so begin every one that uses it with:

```sh
export MOBILEBUILDMCP_SENTRY_DISABLED=true
xc() { npx -y mobilebuildmcp@2.7.1 "$@"; }
```

Pass settings as flags. Don't run its `init`, `setup` or `upgrade`, which write configuration or install software. `xc simulator --help` lists the commands, and `--help` after a command lists its flags.

## Your own simulator

A simulator that is already booted may be one the person is using, so make one for this project and pass its id everywhere. Name it after the project's folder. Reuse it if an earlier run left it:

```sh
name="builder-$(basename "$PWD")"
xcrun simctl list devices available | grep -F "$name (" || xcrun simctl create "$name" "iPhone 17"
```

`xcrun simctl list devicetypes` lists the other models. The id is the long code in the output; it stands as `$ID` below.

## Build and run

```sh
xc simulator discover-projects --workspace-root .
xc simulator list-schemes --project-path App.xcodeproj
xc simulator build-and-run --project-path App.xcodeproj --scheme App --simulator-id "$ID"
```

- Use `--workspace-path App.xcworkspace` instead of `--project-path` when there is a workspace.
- Give the call `timeout_seconds` of 600. The first build also boots the simulator.
- A failed build exits with an error and prints each compiler error with its file and line.
- `xc simulator build` only compiles, and `xc simulator test` runs the scheme's tests with the same flags.
- Mac apps: `xc macos build` and `xc macos test`. `xc macos build-and-run` opens the app on the person's screen, so run it only when they ask to see it.
- Swift packages: `xc swift-package build --package-path .` and `xc swift-package test --package-path .`.

To operate the running app, get the `mobile-simulator` skill.

## Logs and debugging

`build-and-run` prints the paths of the app's log files: `print` output is in Runtime Logs, and `Logger` and `os_log` messages are in OSLog. Read them with `tail` or `grep`.

A debug session lasts across shell calls:

```sh
xc debugging attach --simulator-id "$ID" --bundle-id com.example.app --continue-on-attach true
xc debugging add-breakpoint --file ContentView.swift --line 15
```

Trigger the code, then use `xc debugging stack`, `variables` and `lldb-command`. Leave `--settle` off the tap that hits the breakpoint, or it waits ten seconds for a screen the paused app can't draw. Finish with `xc debugging continue` and `xc debugging detach`.

## When you finish

Remove the simulator and stop the background process:

```sh
xcrun simctl shutdown "$ID"; xcrun simctl delete "$ID"
xc daemon stop
```

If you also used `mobile-simulator`, do its closing steps first. Never shut down or delete a simulator you didn't create.
