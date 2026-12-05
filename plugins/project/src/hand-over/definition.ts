import { defineScreen } from "@corbits-builder/plugin";
import { Input, Output } from "./schema.ts";

type Decides = (typeof Output.infer)["decides"];

export const text = {
  title: "Ask before each step?",
  handOver:
    "Builder will carry out each step of the plan without stopping to ask for your approval.",
  handOverHelp:
    "You can change anything afterwards, or turn this off at any time.",
  handedOver: "Builder is going ahead without asking you.",
  handedOverHelp:
    "Turn asking back on and it will stop for your approval before each step again.",
  goAhead: "Go ahead without asking",
  keepAsking: "Keep asking me",
  askAgain: "Ask me again",
  keepGoing: "Keep going without asking",
  orWrite: "Or write below what you want instead.",
  settled: (decides: Decides) =>
    decides === "builder"
      ? "No, go ahead without asking"
      : "Yes, ask before each step",
};

export default defineScreen({
  input: Input,
  output: Output,
  // The host draws a screen once it is prepared; this one needs nothing past its input.
  prepare: (input) => input,
  describe: {
    says: {
      label: () => "Who decides the approvals",
      chose: (output) =>
        output.decides === "person" ? "You decide" : "Builder decides",
    },
    summary:
      'Tells the person that Builder will carry out each step of the plan without stopping to ask for their approval, with one button to hand their approvals over and one to keep being asked. Opened while approvals are already handed over, it offers to ask them again. The answer is { decides: "builder" } or { decides: "person" }, and Builder has then set the project to match. If they write back instead, what they wrote is their answer.',
    when: "The person says to just build it or to stop asking, or wants to be asked for their approval again.",
    unless:
      "They already answered this screen for what they asked, or they want only one document approved now.",
    fields: {
      decides: {
        about:
          "Who decides approvals now, as the Document approvals line of the person's standing settings says; read_artifact lists those settings.",
        choices: {
          person: "the person approves each document now (Off)",
          builder: "approvals are left to Builder now (On)",
        },
      },
    },
  },
  prefers: {
    agent_decides_approvals: (output) =>
      output.decides === "builder" ? "yes" : "no",
  },
});
