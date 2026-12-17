import { describe, expect, test } from "bun:test";
import type { ConversationPart } from "@corbits/react-ui";
import type { ProjectArtifact } from "../../../api/types.ts";
import {
  filesOf,
  materialFiles,
  sentItemId,
  turnItemId,
  visibleChatText,
  withLiveTurn,
  withMaterialImages,
  withSteps,
  type TranscriptTurn,
} from "./visible-chat.ts";

const call = (toolCallId: string): ConversationPart => ({
  kind: "tool-trace",
  toolCallId,
  name: "execute",
  status: "output-available",
  input: { plugin: "writer", action: "write" },
});

const asked: TranscriptTurn = {
  role: "person",
  text: "Write the brief",
  at: 10,
};
const replied: TranscriptTurn = {
  role: "assistant",
  text: "The writer is on it.",
  at: 20,
};
const followed: TranscriptTurn = {
  role: "assistant",
  text: "The brief is filed.",
  at: 40,
};

describe("each reply with the work behind it", () => {
  test("what this session watched wins over the saved calls, and the reply's words follow its steps", () => {
    const turns = withSteps(
      [asked, replied],
      new Map([[20, [call("watched")]]]),
      new Map([[20, [call("saved")]]]),
    );
    expect(turns).toEqual([
      asked,
      {
        ...replied,
        parts: [call("watched"), { kind: "text", text: replied.text }],
      },
    ]);
  });

  test("a reply from before this session has its saved calls", () => {
    const [, turn] = withSteps(
      [asked, replied],
      new Map(),
      new Map([[20, [call("saved")]]]),
    );
    expect(turn?.parts).toEqual([
      call("saved"),
      { kind: "text", text: replied.text },
    ]);
  });

  test("a turn that already carries its parts, or has no work known, stays as it is", () => {
    const carrying: TranscriptTurn = {
      ...followed,
      parts: [{ kind: "text", text: followed.text }],
    };
    const turns = withSteps(
      [asked, replied, carrying],
      new Map([[40, [call("watched")]]]),
      new Map(),
    );
    expect(turns).toEqual([asked, replied, carrying]);
  });
});

describe("the live reply", () => {
  test("follows the committed turns, marked streaming while it is written", () => {
    const live = { text: "Checking", parts: [call("live")] };
    expect(withLiveTurn([asked], live, true)).toEqual([
      asked,
      {
        role: "assistant",
        text: "Checking",
        at: -1,
        parts: [call("live")],
        streaming: true,
      },
    ]);
  });

  test("with none, the turns are shown as they are", () => {
    const turns = [asked, replied];
    expect(withLiveTurn(turns, null, false)).toBe(turns);
  });
});

describe("the send the conversation pins", () => {
  test("the person's latest turn, once this session has sent one", () => {
    const turns = [asked, replied, { ...asked, at: 30 }, followed];
    expect(sentItemId(turns, true)).toBe(turnItemId({ ...asked, at: 30 }, 2));
  });

  test("nothing while every turn was loaded from the mirror", () => {
    expect(sentItemId([asked, replied], false)).toBeUndefined();
  });
});

describe("the pictures on committed turns", () => {
  const logo: ProjectArtifact = {
    artifactId: "a-1",
    kind: "material:a-1",
    title: "logo.png",
    version: 2,
    sha256: "0".repeat(64),
    filedAt: new Date(20).toISOString(),
    materialUrl: "/materials/a-1?v=2",
  };
  const attached = (at: number, paths: string): TranscriptTurn => ({
    role: "person",
    text: `[The person attached ${paths}]\nUse this`,
    at,
  });
  const urls = (turn: TranscriptTurn) =>
    withMaterialImages([turn], [logo])[0]?.parts?.flatMap((part) =>
      part.kind === "file" ? [part.url] : [],
    );

  test("a turn sent with the current version shows it", () => {
    expect(urls(attached(20, "inputs/logo.png"))).toEqual([logo.materialUrl]);
  });

  test("an older version, a repeated name or another file keeps its plain tile", () => {
    expect(urls(attached(19, "inputs/logo.png"))).toEqual([undefined]);
    expect(urls(attached(20, "inputs/logo.png, inputs/logo.png"))).toEqual([
      undefined,
      undefined,
    ]);
    expect(urls(attached(20, "inputs/notes.txt"))).toEqual([undefined]);
  });

  test("a non-material artifact sharing an image filename does not drop the material thumbnail", () => {
    const nonMaterial: ProjectArtifact = {
      artifactId: "a-2",
      kind: "design_option",
      title: logo.title,
      version: 1,
      sha256: logo.sha256,
      filedAt: logo.filedAt,
    };
    const parts = withMaterialImages(
      [attached(20, "inputs/logo.png")],
      [logo, nonMaterial],
    )[0]?.parts;
    expect(
      parts?.flatMap((part) => (part.kind === "file" ? [part.url] : [])),
    ).toEqual([logo.materialUrl]);
  });

  test("filesOf strips Attached reply lines and leaves plain prose and structured answers intact", () => {
    expect(
      filesOf({
        reply:
          "Attached Comic-Book-Clouds.jpg, brief.pdf\n\nMake it look like this",
      }),
    ).toEqual({
      names: ["Comic-Book-Clouds.jpg", "brief.pdf"],
      reply: "Make it look like this",
    });
    expect(filesOf({ reply: "Attached: logo.png" })).toEqual({
      names: ["logo.png"],
      reply: "",
    });
    expect(filesOf({ reply: "Attached logo.png" })).toEqual({
      names: ["logo.png"],
      reply: "",
    });
    expect(filesOf({ reply: "Attached is my draft.pdf" })).toEqual({
      names: [],
    });
    expect(filesOf({ reply: "Attached is how I want it\n\nthanks" })).toEqual({
      names: [],
    });
    expect(filesOf({ answers: { q1: ["Yes"] } })).toEqual({ names: [] });
    expect(filesOf({ output: { path: "quick", design: "quiet" } })).toEqual({
      names: [],
    });

    const makefile: ProjectArtifact = {
      artifactId: "a-3",
      kind: "material:a-3",
      title: "Makefile",
      version: 1,
      sha256: "1".repeat(64),
      filedAt: new Date(20).toISOString(),
      materialUrl: "/materials/a-3?v=1",
    };
    const dockerfile: ProjectArtifact = {
      artifactId: "a-4",
      kind: "material:a-4",
      title: "Dockerfile",
      version: 1,
      sha256: "2".repeat(64),
      filedAt: new Date(20).toISOString(),
      materialUrl: "/materials/a-4?v=1",
    };
    const license: ProjectArtifact = {
      artifactId: "a-5",
      kind: "material:a-5",
      title: "LICENSE",
      version: 1,
      sha256: "3".repeat(64),
      filedAt: new Date(20).toISOString(),
      materialUrl: "/materials/a-5?v=1",
    };
    const lookup = materialFiles([logo, makefile, dockerfile, license]);

    expect(
      filesOf({ reply: "Attached Makefile, Dockerfile, LICENSE" }, lookup),
    ).toEqual({
      names: ["Makefile", "Dockerfile", "LICENSE"],
      reply: "",
    });
    expect(
      filesOf({ reply: "Attached Makefile, logo.png\n\nCheck these" }, lookup),
    ).toEqual({
      names: ["Makefile", "logo.png"],
      reply: "Check these",
    });
    expect(filesOf({ reply: "Attached files" }, lookup)).toEqual({
      names: [],
    });
    expect(filesOf({ reply: "Attached is my draft.pdf" }, lookup)).toEqual({
      names: [],
    });

    expect(lookup("logo.png", 20)).toEqual({
      name: "logo.png",
      mediaType: "",
      url: "/materials/a-1?v=2",
    });
    expect(lookup("logo.png", 19)).toEqual({ name: "logo.png", mediaType: "" });
    expect(lookup("Makefile", 20)).toEqual({ name: "Makefile", mediaType: "" });
    expect(lookup("unknown.txt", 20)).toBeUndefined();
  });
});

describe("visibleChatText", () => {
  test("preserves harmless JSON inside fenced code blocks while stripping bare JSON blobs", () => {
    const input = [
      "Here is the sample configuration:",
      "",
      "```json",
      '{"theme": "dark", "port": 3000}',
      "```",
      "",
      '{"status": "ok", "count": 2}',
      "",
      "Let me know if you want to adjust it.",
    ].join("\n");
    const output = visibleChatText(input);
    expect(output).toContain('{"theme": "dark", "port": 3000}');
    expect(output).not.toContain('"status": "ok"');
    expect(output).toContain("Let me know if you want to adjust it.");
  });

  test("handles unmatched brace bombs in linear time", () => {
    const bomb = `${"{".repeat(50_000)} ${"[".repeat(50_000)} Done.`;
    const started = performance.now();
    const output = visibleChatText(bomb);
    const elapsed = performance.now() - started;
    expect(output).toContain("Done.");
    expect(elapsed).toBeLessThan(250);
  });

  test("handles deeply nested invalid brackets in linear time while still stripping following JSON", () => {
    const nested = `${"[".repeat(20_000)}x${"]".repeat(20_000)}`;
    const started = performance.now();
    const output = visibleChatText(nested);
    const elapsed = performance.now() - started;
    expect(output).toBe(nested);
    expect(elapsed).toBeLessThan(200);

    expect(visibleChatText('prose [not json] {"ok":1}')).toBe(
      "prose [not json]",
    );
    expect(visibleChatText('note {"ok":1}')).toBe("note");
  });

  test("preserves Markdown links and bare URLs with snake_case query parameters", () => {
    const citation =
      "The theme ZIP is what goes into Shopify. ([shopify.dev](https://shopify.dev/docs/api/shopify-cli/theme/theme-package?utm_source=openai))";
    expect(visibleChatText(citation)).toBe(citation);

    const wiki =
      "See [Hoop](https://en.wikipedia.org/wiki/Hoop_(toy)?utm_source=openai) and https://help.shopify.com/en/manual?utm_medium=referral.";
    expect(visibleChatText(wiki)).toBe(wiki);

    const mixed =
      "We saved the guide (kind: problem_brief) for upload. ([help.shopify.com](https://help.shopify.com/en/manual?utm_source=openai))";
    expect(visibleChatText(mixed)).toBe(
      "We saved the guide for upload. ([help.shopify.com](https://help.shopify.com/en/manual?utm_source=openai))",
    );

    const internalWithUrl =
      "The draft is ready (run_abc123 https://example.com/a_b) for your review.";
    expect(visibleChatText(internalWithUrl)).toBe(
      "The draft is ready for your review.",
    );

    const inlineCodeUrl =
      "Check `https://example.com/a_b` and run_abc123 `details`.";
    expect(visibleChatText(inlineCodeUrl)).toBe(
      "Check `https://example.com/a_b` and `details`.",
    );

    const bareUrlBeforeBookkeeping =
      "See https://help.shopify.com/en/manual?utm_source=openai. Status: run_abc123.";
    expect(visibleChatText(bareUrlBeforeBookkeeping)).toBe(
      "See https://help.shopify.com/en/manual?utm_source=openai.",
    );

    expect(
      visibleChatText("Read https://example.com/docs. artifact artifact-123."),
    ).toBe("Read https://example.com/docs.");
  });
});
