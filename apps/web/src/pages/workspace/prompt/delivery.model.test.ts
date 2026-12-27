import { describe, expect, spyOn, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { composerKey, readUnsent, writeUnsent } from "../../../lib/unsent.ts";
import { useComposer } from "./composer.model.ts";
import { question } from "./prompt-box.fixtures.ts";
import { useDelivery } from "./delivery.model.ts";

const noFiles = {
  files: [],
  accept: null,
  fault: null,
  onAdd: none,
  onRemove: none,
};

function none() {}

function room(openQuestion?: typeof question) {
  const box = { text: "" };
  const mailed: string[] = [];
  const answered: unknown[] = [];
  let delivery: ReturnType<typeof useDelivery> | undefined;
  function Probe() {
    delivery = useDelivery({
      composer: {
        readText: () => box.text,
        setText: (next) => {
          box.text = typeof next === "function" ? next(box.text) : next;
        },
        sending: false,
        mail: (body) => {
          mailed.push(body);
          return Promise.resolve(true);
        },
        sendFiles: () => Promise.resolve(true),
        box: {
          draftKey: "unsent:composer:shop",
          onTextChange: none,
          inputRef: { current: null },
          attachments: { ...noFiles, onClear: none },
          sendFault: null,
        },
      },
      question: {
        openQuestion,
        answer: (_id, answer) => {
          answered.push(answer);
          return Promise.resolve(answered.length > 1);
        },
      },
    });
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  if (delivery === undefined) throw new Error("useDelivery did not render");
  return { box, mailed, answered, ...delivery };
}

describe("sending what the box holds", () => {
  test("a message is the words in the box when it is sent, typed since the room last rendered", () => {
    const { box, mailed, send } = room();
    box.text = "Make the header blue";
    send();
    expect(mailed).toEqual(["Make the header blue"]);
  });

  test("words typed for a question are its answer, and stay in the box until it is accepted", async () => {
    const { box, answered, mailed, deliver, send } = room(question);
    box.text = "Only cakes";
    expect(await deliver(box.text, true)).toBe(false);
    expect(box.text).toBe("Only cakes");
    send();
    await Promise.resolve();
    await Promise.resolve();
    expect(answered).toEqual([
      { reply: "Only cakes" },
      { reply: "Only cakes" },
    ]);
    expect(box.text).toBe("");
    expect(mailed).toEqual([]);
  });

  test("words that could not be sent go back in the box, unless something was typed since", async () => {
    let composer: ReturnType<typeof useComposer> | undefined;
    function Probe() {
      composer = useComposer({
        projectId: "shop",
        openingMessage: undefined,
        conversationSeq: 0,
        conversationStatus: "idle",
        onChanged: () => {},
        reload: () => {},
      });
      return null;
    }
    renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(Probe),
      ),
    );
    if (composer === undefined) throw new Error("useComposer did not render");
    const offline = spyOn(globalThis, "fetch").mockRejectedValue(
      new TypeError("offline"),
    );
    const box = composerKey("shop");
    try {
      writeUnsent(box, "Make the header blue");
      const sending = composer.mail(composer.readText(), true);
      expect(readUnsent(box)).toBe("");
      expect(await sending).toBe(false);
      expect(readUnsent(box)).toBe("Make the header blue");

      const again = composer.mail(composer.readText(), true);
      writeUnsent(box, "And the footer");
      expect(await again).toBe(false);
      expect(readUnsent(box)).toBe("And the footer");
    } finally {
      offline.mockRestore();
      writeUnsent(box, "");
    }
  });
});
