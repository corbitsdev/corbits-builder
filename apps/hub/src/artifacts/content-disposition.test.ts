import { describe, expect, test } from "bun:test";
import { contentDispositionHeader } from "./content-disposition.ts";

describe("contentDispositionHeader", () => {
  test("an ASCII name is quoted as is", () => {
    expect(contentDispositionHeader("inline", "deck.pdf")).toBe(
      'inline; filename="deck.pdf"',
    );
  });

  test("a non-ASCII name gets an ASCII stand-in and an encoded original", () => {
    expect(contentDispositionHeader("attachment", "résumé (1).pdf")).toBe(
      `attachment; filename="r_sum_ (1).pdf"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%281%29.pdf`,
    );
  });

  test("characters that would break the header are removed", () => {
    expect(contentDispositionHeader("attachment", '"\r\n')).toBe(
      'attachment; filename="download"',
    );
  });
});
