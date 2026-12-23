---
name: xcode-build
description: Build, run, test and debug an Xcode project or Swift package with MobileBuildMCP, and render SwiftUI #Preview images to check how screens look, for iOS, iPhone, iPad and macOS apps written in Swift, SwiftUI or Objective-C. Get it before writing any code for these apps. Use to compile, launch in a simulator, run XCTest, read app logs or set LLDB breakpoints.
---

# Building with Xcode

This needs a Mac with Xcode, in a project set to Unrestricted. If `.inputs/workspace-map.md` says the project is Sandboxed, stop and say in your report that the person has to change it.

iOS and macOS apps can't be built on any other computer. Run `xcodebuild -version` before you write any code. If it fails, stop and say in your report that this needs a Mac with Xcode.

Apps with their own build command, such as Expo, React Native, Flutter or Gradle, build with that command. Use this skill for their Xcode side only when it fails.

## The command

Each shell call starts fresh, so begin every one that uses it with:

```sh
export MOBILEBUILDMCP_SENTRY_DISABLED=true
xc() { bun x mobilebuildmcp@2.7.1 "$@"; }
```

Pass settings as flags. Don't run its `init`, `setup` or `upgrade`, which write configuration or install software. `xc simulator --help` lists the commands, and `--help` after a command lists its flags.

## Look at views with #Preview

Do visual work in previews as much as you can. They render one view in seconds, with no simulator to start and no taps to reach the screen. Give every view you build or change a `#Preview` for each state that matters, such as empty, full, loading and failed, with sample data.

Xcode renders them in the background. `xcrun mcp-server status` must say `Permission: enabled`. If it doesn't, ask the person in your report to run `sudo xcrun mcp-server enable` once, and check the views with screenshots from the `mobile-simulator` skill instead.

```sh
ide() { cat "$HOME$(xc xcode-ide call-tool --remote-tool "$1" --timeout-ms 120000 --json "{\"arguments\":$2}" | sed -n 's/.*Raw Response JSON: ~//p')"; }
ide XcodeOpenWorkspace "{\"path\":\"$PWD/App.xcodeproj\"}"
```

The first time, Xcode may ask the person to approve this. The answer has a `workspaceIdentifier`, which every later call needs:

```sh
ide RenderPreview '{"workspaceIdentifier":"workspace-abc","sourceFilePath":"App/ContentView.swift","previewDefinitionIndexInFile":0}'
```

- `sourceFilePath` is the path Xcode's project navigator shows. The index counts the file's previews from 0.
- Copy the image at `previewSnapshotPath` into `.scratch/` and look at it with the shell's `show`.
- Check dark mode, large text and landscape without writing more previews: add `"previewVariantOverrides":{"Color Scheme":"Dark Appearance","Dynamic Type":"AX 3"}`. The answer lists the variants.
- Saved edits show up in the next render. A preview that doesn't compile returns the compiler's error.

A preview is a still image of one view. Check whole flows and motion in the running app, with the `mobile-simulator` skill.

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

To check full flows in the running app, get the `mobile-simulator` skill.

## Logs and debugging

`build-and-run` prints the paths of the app's log files: `print` output is in Runtime Logs, and `Logger` and `os_log` messages are in OSLog. Read them with `tail` or `grep`.

A debug session lasts across shell calls:

```sh
xc debugging attach --simulator-id "$ID" --bundle-id com.example.app --continue-on-attach true
xc debugging add-breakpoint --file ContentView.swift --line 15
```

Trigger the code, then use `xc debugging stack`, `variables` and `lldb-command`. Leave `--settle` off the tap that hits the breakpoint, or it waits ten seconds for a screen the paused app can't draw. Finish with `xc debugging continue` and `xc debugging detach`.

## When you finish

Close the project if you opened it for previews, remove the simulator and stop the background process:

```sh
ide XcodeCloseWorkspace '{"workspaceIdentifier":"workspace-abc"}'
xcrun simctl shutdown "$ID"; xcrun simctl delete "$ID"
xc daemon stop
```

If you also used `mobile-simulator`, do its closing steps first. Never shut down or delete a simulator you didn't create.
