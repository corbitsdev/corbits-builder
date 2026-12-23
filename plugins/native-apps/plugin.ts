import { definePlugin } from "@corbits-builder/plugin";

export default definePlugin({
  handle: "native-apps",
  label: "Native apps",
  description:
    "Skills for building, testing and debugging Xcode apps and for operating a running mobile app in a simulator.",
  when: "The person wants an iOS, iPhone, iPad, macOS, Android or other native mobile app built, changed or checked. iOS and macOS apps can only be built on a Mac with Xcode: on any other computer, tell the person so and don't start one. The project needs a folder set to Unrestricted.",
  toggleable: true,
});
