import { describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { PromptAsk } from "@corbits-builder/plugin-ui/composer-bridge";
import {
  ScreenAsk,
  dispatchScreenAskKey,
  type ScreenAskKeyInput,
} from "./question-face.tsx";
import { keyIntent } from "./questions-model.ts";

const OPTIONS: PromptAsk["options"] = [
  { id: "quick", label: "Quick style", description: "" },
  { id: "guided", label: "Guide me", description: "" },
  { id: "inspiration", label: "Give examples", description: "" },
];

function optionInputs(count: number, type: "radio" | "checkbox" = "radio") {
  let focused = -1;
  const inputs: ScreenAskKeyInput[] = Array.from(
    { length: count },
    (_, index) => ({
      type,
      focus: () => {
        focused = index;
      },
    }),
  );
  return {
    inputs,
    focusAt: (index: number) => {
      focused = index;
    },
    focused: () => focused,
  };
}

function sendKey(
  key: string,
  state: {
    inputs: readonly ScreenAskKeyInput[];
    at: number;
    chosen: readonly number[];
    multiple?: boolean;
    onPick?: (index: number) => void;
    onPickAndSend?: (index: number) => void;
    onSend?: () => void;
  },
) {
  const intent = keyIntent(key, "option");
  if (intent === undefined) throw new Error(`No option intent for ${key}`);
  dispatchScreenAskKey({
    intent,
    inputs: state.inputs,
    at: state.at,
    optionCount: OPTIONS.length,
    chosen: state.chosen,
    multiple: state.multiple ?? false,
    onPick: state.onPick ?? (() => {}),
    onPickAndSend: state.onPickAndSend ?? (() => {}),
    onSend: state.onSend ?? (() => {}),
  });
}

describe("ScreenAsk keyboard Enter", () => {
  test("picking option 1, moving Down to option 3, and pressing Enter sends option 3", () => {
    const tracker = optionInputs(OPTIONS.length);
    const picked: string[] = [];
    const sent: string[] = [];
    let chosenId = OPTIONS[0]?.id;
    const chosenIndexes = () =>
      OPTIONS.flatMap((option, index) =>
        option.id === chosenId ? [index] : [],
      );

    tracker.focusAt(0);
    sendKey("ArrowDown", {
      inputs: tracker.inputs,
      at: tracker.focused(),
      chosen: chosenIndexes(),
    });
    sendKey("ArrowDown", {
      inputs: tracker.inputs,
      at: tracker.focused(),
      chosen: chosenIndexes(),
    });
    expect(tracker.focused()).toBe(2);

    sendKey("Enter", {
      inputs: tracker.inputs,
      at: tracker.focused(),
      chosen: chosenIndexes(),
      onPick: (index) => {
        const option = OPTIONS[index];
        if (option !== undefined) {
          chosenId = option.id;
          picked.push(option.id);
        }
      },
      onPickAndSend: (index) => {
        const option = OPTIONS[index];
        if (option !== undefined) {
          chosenId = option.id;
          picked.push(option.id);
          sent.push(option.id);
        }
      },
      onSend: () => {
        if (chosenId !== undefined) sent.push(chosenId);
      },
    });

    expect(picked).toEqual(["inspiration"]);
    expect(sent).toEqual(["inspiration"]);
  });

  test("with nothing picked, Enter on a focused option picks and sends that focused option", () => {
    const tracker = optionInputs(OPTIONS.length);
    const onPickAndSend = mock((_index: number) => {});
    const onSend = mock(() => {});

    tracker.focusAt(1);
    sendKey("Enter", {
      inputs: tracker.inputs,
      at: tracker.focused(),
      chosen: [],
      onPickAndSend,
      onSend,
    });

    expect(onPickAndSend).toHaveBeenCalledTimes(1);
    expect(onPickAndSend).toHaveBeenCalledWith(1);
    expect(onSend).not.toHaveBeenCalled();
  });

  test("Enter on the already sole chosen option sends directly without re-picking", () => {
    const tracker = optionInputs(OPTIONS.length);
    const onPick = mock((_index: number) => {});
    const onPickAndSend = mock((_index: number) => {});
    const onSend = mock(() => {});

    tracker.focusAt(1);
    sendKey("Enter", {
      inputs: tracker.inputs,
      at: tracker.focused(),
      chosen: [1],
      onPick,
      onPickAndSend,
      onSend,
    });

    expect(onPick).not.toHaveBeenCalled();
    expect(onPickAndSend).not.toHaveBeenCalled();
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  test("multi-choice checkboxes never auto-pick on Enter and only send when something is chosen", () => {
    const tracker = optionInputs(OPTIONS.length, "checkbox");
    const onPickAndSend = mock((_index: number) => {});
    const onSend = mock(() => {});

    tracker.focusAt(2);
    sendKey("Enter", {
      inputs: tracker.inputs,
      at: tracker.focused(),
      chosen: [],
      multiple: true,
      onPickAndSend,
      onSend,
    });
    expect(onPickAndSend).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();

    sendKey("Enter", {
      inputs: tracker.inputs,
      at: tracker.focused(),
      chosen: [0],
      multiple: true,
      onPickAndSend,
      onSend,
    });
    expect(onPickAndSend).not.toHaveBeenCalled();
    expect(onSend).toHaveBeenCalledTimes(1);
  });
});

describe("ScreenAsk rendering", () => {
  test("marks only the chosen option input as checked", () => {
    const checkedFor = (chosen: string | undefined) => {
      const html = renderToStaticMarkup(
        <ScreenAsk
          ask={{
            topic: "Style",
            question: "How would you like to choose?",
            options: OPTIONS,
            chosen,
            disabled: false,
            onPick: () => {},
          }}
          onSend={() => {}}
        />,
      );
      return [...html.matchAll(/<input[^>]*>/g)].map(([tag]) =>
        tag.includes('checked=""'),
      );
    };

    expect(checkedFor(undefined)).toEqual([false, false, false]);
    expect(checkedFor("inspiration")).toEqual([false, false, true]);
  });
});
