import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { wording } from "../../../config.ts";
import { ComparisonView } from "./comparison-view.tsx";
import { useDocumentPage } from "./document-page.model.ts";
import type { LoadedDeliverable } from "./version-reading.ts";
import { WrittenDocumentView } from "./written-document.view.tsx";
import type { WrittenDocumentViewProps } from "./written-document.types.ts";

const PNG_V1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRX0AAAAASUVORK5CYII=";
const PNG_V2 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function makeManual(
  pictures?: Readonly<Record<string, string>>,
): LoadedDeliverable {
  return {
    title: "User manual",
    mediaType: "text/markdown",
    content: "# User manual\n\n![Home screen](manual/01-home.png)\n",
    filedAt: "2026-12-17T00:00:00Z",
    ...(pictures === undefined ? {} : { pictures }),
    version: 1,
    sha256: "a".repeat(64),
    before: null,
    versions: [
      { version: 1, title: "User manual", mediaType: "text/markdown" },
    ],
  };
}

function renderDocumentPage(document: LoadedDeliverable) {
  let props: WrittenDocumentViewProps | undefined;
  function Probe() {
    props = useDocumentPage(
      {
        project: "HabitFlow",
        name: "User manual",
        document,
      },
      () => [],
    );
    return createElement(WrittenDocumentView, props);
  }
  const html = renderToStaticMarkup(createElement(Probe));
  if (props === undefined) throw new Error("useDocumentPage did not render");
  return { props, html };
}

describe("useDocumentPage and ComparisonView pictures", () => {
  test("renders resolved screenshots inline and switches download label to zip when pictures exist", () => {
    const withPictures = renderDocumentPage(
      makeManual({ "manual/01-home.png": PNG_V1 }),
    );
    expect(withPictures.html).toContain(`<img src="${PNG_V1}"`);
    expect(withPictures.html).toContain("<figure");
    expect(withPictures.html).not.toContain("<em");
    expect(
      withPictures.props.files.find((item) => item.id === "download")?.label,
    ).toBe(wording.paneFile.downloadFolder);

    const withoutPictures = renderDocumentPage(makeManual());
    expect(withoutPictures.html).not.toContain("<img");
    expect(withoutPictures.html).toContain("<em");
    expect(
      withoutPictures.props.files.find((item) => item.id === "download")?.label,
    ).toBe(wording.paneFile.downloadDocument);
  });

  test("ComparisonView renders both removed and replacement screenshots from merged images", () => {
    const html = renderToStaticMarkup(
      createElement(ComparisonView, {
        before: "# Manual\n\n![Home](manual/01-home-v1.png)\n",
        after: "# Manual\n\n![Home](manual/01-home-v2.png)\n",
        beforeVersion: 1,
        afterVersion: 2,
        prose: true,
        images: new Map([
          ["manual/01-home-v1.png", PNG_V1],
          ["manual/01-home-v2.png", PNG_V2],
        ]),
        onClose: () => undefined,
      }),
    );
    expect(html).toContain(`<img src="${PNG_V1}"`);
    expect(html).toContain(`<img src="${PNG_V2}"`);
    expect(html).not.toContain("<em");
  });
});
