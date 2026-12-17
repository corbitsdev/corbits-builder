import { describe, expect, test } from "bun:test";
import { replyFiles } from "./questions-model.ts";

describe("the files a reply was sent with", () => {
  test("come off the line the server wrote, leaving the person's words", () => {
    expect(
      replyFiles(
        "Attached Comic-Book-Clouds.jpg, brief.pdf\n\nMake it look like this",
      ),
    ).toEqual({
      names: ["Comic-Book-Clouds.jpg", "brief.pdf"],
      words: "Make it look like this",
    });
    expect(replyFiles("Attached logo.png")).toEqual({
      names: ["logo.png"],
      words: "",
    });
  });

  test("a reply that only begins with the word keeps its words", () => {
    const reply = "Attached is how I want it\n\nthanks";
    expect(replyFiles(reply)).toEqual({ names: [], words: reply });
    expect(replyFiles("Let's build a game")).toEqual({
      names: [],
      words: "Let's build a game",
    });
  });
});
