import { describe, expect, test } from "bun:test";
import { loneFileOf } from "./lone-file.ts";

const folder = (lone?: string) => ({
  url: "http://localhost:8121/f-1/2/",
  download: "http://localhost:8121/f-1/2.zip",
  ...(lone === undefined ? {} : { lone }),
});

describe("a filed folder's lone file", () => {
  test("is a picture to show or a zip to save, served beside the folder", () => {
    expect(loneFileOf(folder("Red Square.png"))).toEqual({
      name: "Red Square.png",
      url: "http://localhost:8121/f-1/2/Red%20Square.png",
      picture: true,
    });
    expect(loneFileOf(folder("source.zip"))?.picture).toBe(false);
  });

  test("is none for a folder of more files or a file that opens in the list", () => {
    expect(loneFileOf(folder())).toBeUndefined();
    expect(loneFileOf(folder("notes.txt"))).toBeUndefined();
  });
});
