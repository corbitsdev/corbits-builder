# Build a web app from an idea, without waiting on the person

This ready-made plan takes an idea for a web app to a working, documented one through the same five steps as the standard one. They are writer write-requirements, designer mockup, writer write-build-plan, coder build, and writer write of a user manual. Every step still happens, in order, because each specialist works from the documents the one before it filed.

Nothing waits on the person. No step asks for their approval of a document or for the design they chose. Start each step as soon as the one before it has filed its work, and tell the person what was filed instead of asking. Ask designer mockup for one design rather than several looks, so the build plan never waits on a choice.

Talk the idea through with the person first, until you know who the app is for and what it must do, then start writer write-requirements with what they said. Decide what is open as assumptions they can correct later. A change they ask for after the app exists is coder change. Leave the plan when they direct the work elsewhere: take out its steps that are not done with plan({ operation: "remove", stepIds }). When the plan refuses, put the change to them with execute({ plugin: "project", action: "change-direction", input: { stepIds, instead } }) and take the steps out once they agree.
