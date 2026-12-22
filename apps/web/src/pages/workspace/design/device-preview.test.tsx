import { describe, expect, mock, test } from "bun:test";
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
import { DevicePreview, didSavePin, shownPage } from "./device-preview.tsx";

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

  test("a design's own sizes replace desktop and phone, and a page without them keeps both", () => {
    const button = (name: string) => `aria-label="${name}"`;
    const legacy = renderPreview({ device: undefined });
    expect(legacy).toContain('data-device="desktop"');
    expect(legacy).toContain(button(wording.preview.desktop));
    expect(legacy).toContain(button(wording.preview.phone));
    expect(legacy).not.toContain('data-slot="sized-frame"');

    const watch = renderPreview({
      device: undefined,
      page: {
        files: {
          ...FOLDER_WITH_SHOTS,
          formFactors: [
            {
              is: "watch-app",
              sizes: [{ name: "watch", width: 198, height: 242 }],
            },
          ],
        },
        title: "Design",
      },
    });
    expect(watch).toContain("--design-width:198px;--design-height:242px");
    expect(watch).not.toContain(button(wording.preview.desktop));
    expect(watch).not.toContain(button(wording.preview.phone));
    expect(watch).not.toContain(button("Watch"));

    const files = {
      ...FOLDER_WITH_SHOTS,
      shots: [".shots/home.png", ".shots/home@phone.png"],
      formFactors: [
        {
          is: "web-app",
          sizes: [
            { name: "desktop", width: 1280, height: 800 },
            { name: "phone", width: 390, height: 844 },
          ],
        },
      ],
    };
    const web = renderPreview({
      device: "phone",
      page: { files, title: "Design" },
    });
    expect(web).toContain("--design-width:390px;--design-height:844px");
    expect(web).toContain(button("Desktop"));
    expect(web).toContain(button("Phone"));
    const phoneShot = renderPreview({
      device: undefined,
      shot: ".shots/home@phone.png",
      page: { files, title: "Design" },
    });
    expect(phoneShot).toContain(
      'src="http://127.0.0.1:8101/design/2/.shots/home@phone.png"',
    );
    expect(phoneShot).toContain("flex:none;width:min(100%, 390px)");
  });

  test("the live page opens at the screen last shown, only in a design for more than one form factor", () => {
    const watch = { name: "watch", width: 198, height: 242 };
    const phone = { name: "phone", width: 390, height: 844 };
    const one = {
      ...FOLDER_WITH_SHOTS,
      shots: [".shots/log/full.png", ".shots/today.png"],
      formFactors: [{ is: "phone-app", sizes: [phone] }],
    };
    const two = {
      ...one,
      formFactors: [...one.formFactors, { is: "watch-app", sizes: [watch] }],
      screens: { log: "watch-app", today: "phone-app" },
    };
    const live = (files: typeof one, last: string | null) =>
      shownPage({ files, title: "Design" }, null, last);
    const start = { files: two, title: "Design" };
    const log = ".shots/log/full.png";
    expect(live(two, null)).toEqual({ page: start, sizes: [phone] });
    expect(live(two, log)).toEqual({
      page: { ...start, files: { ...two, url: `${two.url}#/log/full` } },
      sizes: [watch],
      opensAt: log,
    });
    expect(live(two, ".shots/gone.png").page).toEqual(start);
    expect(live(one, log).page).toEqual({ files: one, title: "Design" });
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
