import { describe, expect, test } from "bun:test";
import { unzip, ZipError } from "@corbits/zip";
import {
  documentFile,
  manualArchiveFile,
  markdownFile,
  ZIP_TYPE,
} from "./pane-file.ts";

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRX0AAAAASUVORK5CYII=";
const PNG_ALT_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PNG_DATA_URL = `data:image/png;base64,${PNG_BASE64}`;
const PNG_ALT_DATA_URL = `data:image/png;base64,${PNG_ALT_BASE64}`;

describe("manualArchiveFile", () => {
  test("returns null when no valid pictures exist", () => {
    expect(
      manualArchiveFile("App-User-manual-v1", "# Manual", undefined, {
        name: "User manual",
        version: 1,
      }),
    ).toBeNull();
    expect(
      manualArchiveFile(
        "App-User-manual-v1",
        "# Manual",
        {
          "manual/bad.png": "not-a-data-url",
          "manual/empty.png": "data:image/png;base64,",
        },
        { name: "User manual", version: 1 },
      ),
    ).toBeNull();
  });

  test("builds a valid zip with Markdown beside relative screenshots", async () => {
    const markdown = "# User manual\n\n![Home](manual/01-home.png)\n";
    const paneFile = manualArchiveFile(
      "App-User-manual-v1",
      markdown,
      {
        "manual/02-detail.png": PNG_ALT_DATA_URL,
        "manual/01-home.png": PNG_DATA_URL,
        "manual/ignored.png": "not-a-data-url",
      },
      { name: "User manual", version: 1 },
    );
    expect(paneFile).not.toBeNull();
    expect(paneFile?.type).toBe(ZIP_TYPE);
    expect(paneFile?.prepare).toBe("intent");

    const built = await paneFile!.build();
    expect(built.file.name).toBe("App-User-manual-v1.zip");
    const entries = await unzip(new Uint8Array(await built.file.arrayBuffer()));
    const byPath = new Map(entries.map((entry) => [entry.path, entry.data]));
    expect([...byPath.keys()].sort()).toEqual([
      "App-User-manual-v1/App-User-manual-v1.md",
      "App-User-manual-v1/manual/01-home.png",
      "App-User-manual-v1/manual/02-detail.png",
    ]);
    expect(
      new TextDecoder().decode(
        byPath.get("App-User-manual-v1/App-User-manual-v1.md"),
      ),
    ).toBe(markdown);
    expect(
      Buffer.from(
        byPath.get("App-User-manual-v1/manual/01-home.png") ?? [],
      ).toString("base64"),
    ).toBe(PNG_BASE64);
    expect(
      Buffer.from(
        byPath.get("App-User-manual-v1/manual/02-detail.png") ?? [],
      ).toString("base64"),
    ).toBe(PNG_ALT_BASE64);
  });

  test("relies on @corbits/zip to reject unsafe archive paths", async () => {
    const paneFile = manualArchiveFile(
      "App-User-manual-v1",
      "# Manual",
      { "../escape.png": PNG_DATA_URL },
      { name: "User manual", version: 1 },
    );
    expect(paneFile).not.toBeNull();
    let caught: unknown;
    try {
      await paneFile!.build();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ZipError);
  });

  test("uses the same unversioned download note for live manuals with and without pictures", async () => {
    const zipped = manualArchiveFile(
      "App-User-manual",
      "# Manual",
      { "manual/01-home.png": PNG_DATA_URL },
      { name: "User manual" },
    );
    const plain = documentFile(markdownFile("App-User-manual", "# Manual"), {
      name: "User manual",
    });
    expect((await zipped!.build()).note).toBe((await plain.build()).note);
  });

  test("changes cache key when markdown or screenshot bytes change", () => {
    const first = manualArchiveFile(
      "App-User-manual-v1",
      "# Manual\n\nFirst",
      { "manual/01-home.png": PNG_DATA_URL },
      { name: "User manual", version: 1 },
    );
    const changedText = manualArchiveFile(
      "App-User-manual-v1",
      "# Manual\n\nSecond",
      { "manual/01-home.png": PNG_DATA_URL },
      { name: "User manual", version: 1 },
    );
    const changedPicture = manualArchiveFile(
      "App-User-manual-v1",
      "# Manual\n\nFirst",
      { "manual/01-home.png": PNG_ALT_DATA_URL },
      { name: "User manual", version: 1 },
    );
    expect(first?.key).toBeDefined();
    expect(first?.key).not.toBe(changedText?.key);
    expect(first?.key).not.toBe(changedPicture?.key);
  });
});
