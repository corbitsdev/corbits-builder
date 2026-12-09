# Building an iPhone app

For an iPhone or iPad app in Swift. Any other project ignores this pack.

## The layout

- `Sources/`: every Swift file. The project picks up any file added here; there is no file list to edit.
- `Sources/MyApp.swift`: the `@main` app and its first screen. Put each screen and each model in its own file beside it.
- `MyApp.xcodeproj`: generated from `project.yml`. Leave both as they are unless the task needs a setting changed.

Use SwiftUI and what the iOS SDK ships. No package manager runs here, so add no Swift packages.

## Building for the Simulator

`check-stack` runs the build in `CHECKS.txt`. Run it after each change. A build takes about 30 to 60 seconds; a first build takes the longest.

## Reading compiler errors

The build is quiet, so its output is only what went wrong. Each error is one line, `Sources/<file>.swift:<line>:<column>: error: <message>`, followed by the source line and a caret. Fix the first error first: later ones often follow from it. `** BUILD FAILED **` ends a failed build.

## Seeing the app

The Simulator runs here without a window, and a screenshot shows the screen. Use the iPhone 16 simulator:

```sh
xcrun simctl boot "iPhone 16"; xcrun simctl bootstatus "iPhone 16" -b
xcrun simctl install "iPhone 16" build/Build/Products/Debug-iphonesimulator/MyApp.app
xcrun simctl launch "iPhone 16" dev.builder.MyApp
sleep 3; xcrun simctl io "iPhone 16" screenshot screenshot.png
```

Booting takes about 30 seconds the first time. Run each line as its own command. Save the screenshot in the workspace as `screenshot.png`, so it is saved with the code, and say in your reply what it shows.

## The hand-back

Say what the build proves, what the screenshot shows, and what the person should try first when they open the project in Xcode.
