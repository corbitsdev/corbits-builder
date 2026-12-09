# MyApp

A SwiftUI app for iPhone. It shows one screen that says Hello.

## Running it

Open `MyApp.xcodeproj` in Xcode, pick an iPhone simulator and press Run. From the command line:

```sh
xcodebuild -project MyApp.xcodeproj -scheme MyApp -destination 'generic/platform=iOS Simulator' -derivedDataPath build CODE_SIGNING_ALLOWED=NO build
```

## Layout

- `Sources/MyApp.swift`: the app's entry point and its first screen.
- `project.yml`: the project settings `MyApp.xcodeproj` is generated from.
