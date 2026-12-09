# Working on this project

A SwiftUI app for iPhone, built from the command line for the iOS Simulator. It starts as one screen that says Hello; replace that with what the task asks for.

- `Sources/` holds every Swift file. `MyApp.swift` is the entry point. Add a file under `Sources/` and the project picks it up; there is no file list to edit.
- `MyApp.xcodeproj` is generated from `project.yml`. Change settings in `project.yml` only when the task needs it, and say so in your reply, because the project here cannot be generated again.
- No package manager runs here. Use only what the iOS SDK ships.

## Checking the project

`check-stack` runs the build in `CHECKS.txt` and stops with its output when it fails. Errors appear as `Sources/<file>.swift:<line>:<column>: error: <message>`. Run it after each step.

## The README

`README.md` is for whoever opens the project on their Mac: what the app does, how to open it in Xcode and run it, and how its code is laid out. Keep it in step with the code.
