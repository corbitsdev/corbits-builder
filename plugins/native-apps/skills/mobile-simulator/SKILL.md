---
name: mobile-simulator
description: Operate a running mobile app the way a person would with agent-device, by tapping, typing, reading the screen and taking a screenshot in an iOS simulator or Android emulator. Use to check key user flows of an iPhone, iPad, Android, React Native, Expo or Flutter app.
---

# Checking a running mobile app

This needs a project set to Unrestricted. If `.inputs/workspace-map.md` says the project is Sandboxed, stop and say in your report that the person has to change it.

Build and install the app first. The `xcode-build` skill does that for an Xcode project and makes the simulator. For any other iOS app, make a simulator the way that skill's "Your own simulator" section says, then use the project's own run command with it.

## The command

Each shell call starts fresh, so begin every one that uses it with:

```sh
export AGENT_DEVICE_SESSION="builder-$(basename "$PWD")"
ad() { npx -y agent-device@0.22.7 "$@"; }
```

The session lasts across shell calls, and its name keeps it apart from other projects.

## Walk a flow

`$ID` is the id of the simulator you made:

```sh
ad open com.example.app --platform ios --udid "$ID"
ad fill 'id=name' 'Ada' --settle
ad press 'label=Greet' --settle
ad wait text 'Hello, Ada'
mkdir -p .scratch && ad screenshot .scratch/greeting.png
```

- The first `open` on a Mac builds a helper app and can take a minute or more, so give it `timeout_seconds` of 600.
- `open` lists what is on screen, each with a ref such as `@e12`. `--settle` prints what changed after an action. Run `ad snapshot -i` when you need the whole screen again.
- Refs go stale when the screen changes, so prefer `id=` and `label=`. Give the app's controls accessibility identifiers and labels where they lack them.
- Prove each step with `wait`, `get` or `is`. Then look at the screenshot by listing it in the shell's `show`, to catch what text can't tell you, such as clipped or overlapping content.
- `ad help workflow` is the full guide; `ad help react-native` covers Metro.

## Android

These steps have not been tested in Builder. Start an emulator the project already uses, find its serial with `adb devices`, and open with `--platform android --serial <serial>` in place of `--platform ios --udid`. If no emulator or `adb` is available, say so in your report.

## Physical devices

Use one only when the person asks for it. It needs their signing team, and the device unlocked and trusted. `ad help physical-device` lists the setup. Leave that setup to the person.

## When you finish

```sh
ad close
ad session list
```

`close` leaves a background process running that every project on this computer shares. Run `ad daemon stop` only when the list is empty. Then remove the simulator you made, as `xcode-build` says.
