import { describe, expect, mock, spyOn, test } from "bun:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ScreenshotPinsProps } from "@corbits-builder/plugin-ui/comment-layer";
import {
  NO_COMMENTS,
  type Comment,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
import { wording } from "../../../config.ts";
import { buildDesignPins, designRoute } from "../pane/ready-document.tsx";
import * as paneBar from "../pane-bar.tsx";
import { DevicePreview, didSavePin } from "./device-preview.tsx";

const FOLDER_WITH_SHOTS = {
  url: "http://127.0.0.1:8101/design/2/",
  download: "http://127.0.0.1:8101/design/2.zip",
  shots: [".shots/home.png", ".shots/items/detail.png"],
};

const LEGACY_FOLDER = {
  url: "http://127.0.0.1:8101/design/1/",
  download: "http://127.0.0.1:8101/design/1.zip",
};

const SAMPLE_PINS: ScreenshotPinsProps = {
  target: "design:v2:#/items/detail",
  label: "Design",
  words: {
    commentOn: () => wording.preview.comment,
    pin: (number) => `${wording.comments.field} ${String(number)}`,
    comment: wording.comments.save,
    cancel: wording.action.cancel,
    remove: wording.comments.remove,
  },
  value: {
    comments: [
      {
        id: "pin-1",
        target: "design:v2:#/items/detail",
        label: "Design",
        at: { x: 0.35, y: 0.6 },
        text: "Larger price",
      },
    ],
    writing: null,
  },
  onChange: () => {},
};

const HOME_PIN: Comment = {
  id: "p1",
  target: "design:v2:#/home",
  label: "Design",
  at: { x: 0.3, y: 0.4 },
  text: "Fix spacing",
};

function renderPreview(
  overrides: Partial<ComponentProps<typeof DevicePreview>>,
): string {
  return renderToStaticMarkup(
    <DevicePreview
      page={{ files: FOLDER_WITH_SHOTS, title: "Design" }}
      device="desktop"
      onDevice={() => {}}
      pins={SAMPLE_PINS}
      {...overrides}
    />,
  );
}

describe("DevicePreview and Files design pins", () => {
  test("legacy designs render PageFrame with zero img requests and no Screens menu", () => {
    const html = renderPreview({
      page: { files: LEGACY_FOLDER, title: "Design" },
    });
    expect(html).toContain('data-slot="page-frame"');
    expect(html).not.toContain("<img");
    expect(html).not.toContain(`aria-label="${wording.preview.screens}"`);
  });

  test("designs with .shots/ keep live PageFrame by default and show route PNG with visible pins when a route is selected", () => {
    const liveHtml = renderPreview({});
    expect(liveHtml).toContain('data-slot="page-frame"');
    expect(liveHtml).not.toContain("<img");
    expect(liveHtml).toContain(`aria-label="${wording.preview.screens}"`);

    const shotHtml = renderPreview({ shot: ".shots/items/detail.png" });
    expect(shotHtml).toContain(
      'src="http://127.0.0.1:8101/design/2/.shots/items/detail.png"',
    );
    expect(shotHtml).toContain('data-slot="comment-pin"');
    expect(shotHtml).not.toContain('data-slot="page-frame"');
  });

  test("a design for form factors offers their sizes by name and shows each on its device, or the picked one alone", () => {
    const files = {
      ...FOLDER_WITH_SHOTS,
      shots: [".shots/watch-app__today/paused.png"],
      formFactors: [
        {
          key: "phone-app-ios",
          label: "Phone app, iOS",
          sizes: [{ name: "phone", width: 390, height: 844 }],
        },
        {
          key: "watch-app",
          label: "Watch app",
          sizes: [{ name: "watch", width: 198, height: 242 }],
        },
      ],
    };
    const page = { files, title: "Design" };
    // The sizes are in a closed menu, which static markup leaves out, so they are read off the bar.
    const bar = spyOn(paneBar, "PaneBar");
    const picked = mock<ComponentProps<typeof DevicePreview>["onDevice"]>();
    const all = renderPreview({ page, onDevice: picked });
    const sizes = bar.mock.lastCall?.[0].groups[0]?.[0]?.row;
    bar.mockRestore();
    expect(
      [...all.matchAll(/data-device="(\w+)"/g)].map(([, on]) => on),
    ).toEqual(["desktop", "phone", "watch"]);
    for (const { key } of files.formFactors)
      expect(all).toContain(`src="${files.url}form-factors/${key}/index.html"`);
    expect(all).not.toContain(`aria-label="${wording.preview.phone}"`);
    expect(sizes?.map(({ text }) => text)).toEqual([
      wording.preview.everySize,
      "Phone app, iOS · Phone, 390 by 844",
      "Watch app · Watch, 198 by 242",
    ]);

    sizes?.at(-1)?.onSelect?.();
    const device = picked.mock.lastCall?.[0] ?? "desktop";
    const watch = renderPreview({ page, device });
    expect(watch).toContain("--page-width:198px;--page-height:242px");
    expect(watch).not.toContain('data-device="phone"');
    expect(watch).toContain(
      `src="${files.url}form-factors/watch-app/index.html"`,
    );

    const picture = renderPreview({ page, shot: files.shots[0] ?? null });
    expect(picture).toContain('alt="Watch app · Today · Paused"');
    expect(picture).toContain('data-device="watch"');
  });

  test("a form factor that brings a frame stands in it at its first size, and in a plain box at another", () => {
    const panel = {
      key: "menu-bar-panel",
      label: "Menu bar panel",
      sizes: [
        { name: "panel", width: 360, height: 480 },
        { name: "wide", width: 400, height: 480 },
      ],
      frame: {
        html: "<p>Menu bar</p>",
        width: 524,
        height: 556,
        left: 150,
        top: 36,
      },
    };
    const page = {
      files: { ...FOLDER_WITH_SHOTS, formFactors: [panel] },
      title: "Design",
    };
    const bar = spyOn(paneBar, "PaneBar");
    const picked = mock<ComponentProps<typeof DevicePreview>["onDevice"]>();
    const first = renderPreview({ page, onDevice: picked });
    const sizes = bar.mock.lastCall?.[0].groups[0]?.[0]?.row;
    bar.mockRestore();
    expect(first).toContain('data-device="frame"');
    expect(first).toMatch(/<iframe[^>]* sandbox=""[^>]* srcDoc="[^"]*Menu bar/);

    sizes?.at(-1)?.onSelect?.();
    const wide = renderPreview({
      page,
      device: picked.mock.lastCall?.[0] ?? "desktop",
    });
    expect(wide).toContain("--page-width:400px");
    expect(wide).toContain('data-device="box"');
    expect(wide).not.toContain('data-slot="device-frame"');
  });

  test("a screenshot takes comments at once, while the live page and a screenshot without pins do not", () => {
    const shot = ".shots/home.png";
    expect(renderPreview({ shot })).toContain("data-placing");
    expect(renderPreview({ shot: null })).not.toContain("data-placing");
    expect(renderPreview({ shot, pins: undefined })).not.toContain(
      "data-placing",
    );
  });

  test("designRoute and buildDesignPins bind pins to the real #/<route> and version", () => {
    expect(designRoute(FOLDER_WITH_SHOTS, ".shots/items/detail.png")).toBe(
      "#/items/detail",
    );
    expect(designRoute(FOLDER_WITH_SHOTS, null)).toBe("#/");
    expect(designRoute(LEGACY_FOLDER, ".shots/items/detail.png")).toBe("#/");

    const onSave = mock(() => {});
    const onDelete = mock(() => {});
    const pins = buildDesignPins({
      comments: {
        document: "design",
        drafts: [
          {
            id: "d-detail",
            document: "design",
            title: "Design",
            version: 2,
            quote: "Design opened at #/items/detail, pin at 25.0% x 50.0%",
            occurrence: 0,
            comment: "Keep detail pin",
          },
          {
            id: "d-home",
            document: "design",
            title: "Design",
            version: 2,
            quote: "Design opened at #/home, pin at 10.0% x 10.0%",
            occurrence: 0,
            comment: "Other route pin",
          },
          {
            id: "d-old",
            document: "design",
            title: "Design",
            version: 1,
            quote: "Design opened at #/items/detail, pin at 10.0% x 10.0%",
            occurrence: 0,
            comment: "Older version pin",
          },
        ],
        onSave,
        onDelete,
      },
      folder: FOLDER_WITH_SHOTS,
      title: "Design",
      version: 2,
      shot: ".shots/items/detail.png",
      open: ["", null],
      onOpen: () => {},
    });
    expect(pins?.target).toBe("design:v2:#/items/detail");
    expect(pins?.value.comments.map((pin) => pin.id)).toEqual(["d-detail"]);

    pins?.onChange?.({
      comments: [
        ...pins.value.comments,
        {
          id: "d-new",
          target: "design:v2:#/items/detail",
          label: "Design",
          at: { x: 0.4, y: 0.75 },
          text: "Add border",
        },
      ],
      writing: null,
    });
    expect(onSave).toHaveBeenCalledWith({
      id: "d-new",
      document: "design",
      title: "Design",
      version: 2,
      quote: "Design opened at #/items/detail, pin at 40.0% x 75.0%",
      occurrence: 0,
      comment: "Add border",
    });
  });

  test("didSavePin turns placing off only after saving a new or edited pin", () => {
    const { text: words, ...pin } = HOME_PIN;
    const newWriting: Comments = {
      comments: [],
      writing: { kind: "new", pin, words },
    };
    const saved: Comments = { comments: [HOME_PIN], writing: null };
    expect(didSavePin(NO_COMMENTS, newWriting)).toBe(false);
    expect(didSavePin(newWriting, NO_COMMENTS)).toBe(false);
    expect(didSavePin(newWriting, saved)).toBe(true);

    const editing: Comments = {
      ...saved,
      writing: { kind: "open", id: "p1", words: "Fix padding" },
    };
    const edited: Comments = {
      comments: [{ ...HOME_PIN, text: "Fix padding" }],
      writing: null,
    };
    expect(didSavePin(editing, edited)).toBe(true);
    expect(didSavePin(saved, NO_COMMENTS)).toBe(false);
  });
});
