# Build an iOS app from an idea

This ready-made plan takes an idea for an iOS app to a built one through three plugin actions: writer write-requirements, writer write-build-plan, and coder build-ios. Add it to the plan with plan({ operation: "add", plan: "build-ios-app" }), which also has the project follow it. It is one good order, not the only way to build. When the person wants something else, put together a plan of your own from the plugins that fit.

The build runs on a Mac, because iOS tooling runs only on macOS. When no Mac is connected, coder build-ios cannot be placed. Tell the person plainly that the build waits for a Mac.

Start with the requirements. Talk the idea through until you know who the app is for and what it must do, then start writer write-requirements with what they said. Ask only what would change what gets built and only they can decide. Revise the requirements with their answers.

The person approves the requirements before the build plan and the build plan before the build, as their preferences say. Once the build plan is approved, start coder build-ios. The plan ends once the app exists. After that, a change the person asks for is coder change.
