import { describe, expect, mock, test } from "bun:test";
import {
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ScreenshotPinsProps } from "@corbits-builder/plugin-ui/comment-layer";
import {
  NO_COMMENTS,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
import { wording } from "../../../config.ts";
import { PaneBar, type PaneBarGroup } from "../pane-bar.tsx";
import { buildDesignPins, designRoute } from "../pane/ready-document.tsx";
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

type StageProps = {
  shot: string | null;
  placing: boolean;
  pins: ScreenshotPinsProps | undefined;
  onShotError: (shot: string) => void;
};

type PreviewView = { stages: StageProps[]; press: (action: string) => void };

function isStage(node: ReactNode): node is ReactElement<StageProps> {
  return isValidElement<object>(node) && "onShotError" in node.props;
}

function isPaneBar(
  node: ReactNode,
): node is ReactElement<ComponentProps<typeof PaneBar>> {
  return isValidElement(node) && node.type === PaneBar;
}

function readPreview(root: ReactNode): PreviewView {
  const stages: StageProps[] = [];
  let groups: readonly PaneBarGroup[] = [];
  const visit = (node: ReactNode) => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (isStage(node)) stages.push(node.props);
    if (isPaneBar(node)) ({ groups } = node.props);
    if (isValidElement<{ children?: ReactNode }>(node))
      visit(node.props.children);
  };
  visit(root);
  return {
    stages,
    press: (id) =>
      groups
        .flat()
        .find((action) => action.id === id)
        ?.onSelect?.(),
  };
}

/** Runs one step per render: static rendering keeps hook state only for updates made while rendering. */
function drivePreview(
  props: Partial<ComponentProps<typeof DevicePreview>>,
  steps: ((view: PreviewView) => void)[],
): PreviewView {
  const pending = [...steps];
  let view: PreviewView = { stages: [], press: () => {} };
  function Probe() {
    view = readPreview(
      DevicePreview({
        page: { files: FOLDER_WITH_SHOTS, title: "Design" },
        device: "desktop",
        onDevice: () => {},
        pins: SAMPLE_PINS,
        ...props,
      }),
    );
    pending.shift()?.(view);
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return view;
}

describe("DevicePreview and Files design pins", () => {
  test("legacy designs render PageFrame with zero img requests and no Screens menu", () => {
    const html = renderToStaticMarkup(
      <DevicePreview
        page={{ files: LEGACY_FOLDER, title: "Design" }}
        device="desktop"
        onDevice={() => {}}
        pins={SAMPLE_PINS}
      />,
    );
    expect(html).toContain('data-slot="page-frame"');
    expect(html).not.toContain("<img");
    expect(html).not.toContain(`aria-label="${wording.preview.screens}"`);
  });

  test("designs with .shots/ keep live PageFrame by default and show route PNG with visible pins when a route is selected", () => {
    const liveHtml = renderToStaticMarkup(
      <DevicePreview
        page={{ files: FOLDER_WITH_SHOTS, title: "Design" }}
        device="desktop"
        onDevice={() => {}}
        pins={SAMPLE_PINS}
      />,
    );
    expect(liveHtml).toContain('data-slot="page-frame"');
    expect(liveHtml).not.toContain("<img");
    expect(liveHtml).toContain(`aria-label="${wording.preview.screens}"`);

    const shotHtml = renderToStaticMarkup(
      <DevicePreview
        page={{ files: FOLDER_WITH_SHOTS, title: "Design" }}
        device="desktop"
        onDevice={() => {}}
        pins={SAMPLE_PINS}
        shot=".shots/items/detail.png"
      />,
    );
    expect(shotHtml).toContain('data-slot="preview-shot-stage"');
    expect(shotHtml).toContain(
      'src="http://127.0.0.1:8101/design/2/.shots/items/detail.png"',
    );
    expect(shotHtml).toContain('data-slot="comment-layer"');
    expect(shotHtml).toContain('data-slot="comment-pin"');
    expect(shotHtml).not.toContain('data-slot="page-frame"');
  });

  test("a screenshot takes comments at once, while the live page and a screenshot without pins do not", () => {
    const render = (
      shot: string | null,
      pins: ScreenshotPinsProps | undefined,
    ) =>
      renderToStaticMarkup(
        <DevicePreview
          page={{ files: FOLDER_WITH_SHOTS, title: "Design" }}
          device="desktop"
          onDevice={() => {}}
          pins={pins}
          shot={shot}
        />,
      );
    expect(render(".shots/home.png", SAMPLE_PINS)).toContain("data-placing");
    expect(render(null, SAMPLE_PINS)).not.toContain("data-placing");
    expect(render(".shots/home.png", undefined)).not.toContain("data-placing");
  });

  test("a picked screenshot keeps taking comments in the expanded view", () => {
    const { stages } = drivePreview({ shot: ".shots/home.png" }, [
      ({ press }) => press("expand"),
    ]);
    expect(stages.map((stage) => stage.placing)).toEqual([false, true]);
  });

  test.each([
    ["the preview holds the picked shot", undefined],
    ["the parent's route is still live", null],
  ])(
    "a failed screenshot returns to live and stops commenting when %s",
    (_, shot) => {
      const onShotChange = mock((_shot: string | null) => {});
      const { stages } = drivePreview({ shot, onShotChange }, [
        ({ press }) => press("comment-preview"),
        ({ stages: [stage] }) => stage?.onShotError(".shots/home.png"),
      ]);
      expect(onShotChange.mock.calls).toEqual([[".shots/home.png"], [null]]);
      expect(stages.map(({ shot, placing }) => ({ shot, placing }))).toEqual([
        { shot: null, placing: false },
        { shot: null, placing: false },
      ]);
    },
  );

  test("saving a pin on a fallback screenshot turns commenting off", () => {
    const { stages } = drivePreview({ shot: null }, [
      ({ press }) => press("comment-preview"),
      ({ stages: [stage] }) => {
        expect(stage?.shot).toBe(".shots/home.png");
        stage?.pins?.onChange?.({
          comments: [
            ...SAMPLE_PINS.value.comments,
            {
              id: "pin-2",
              target: SAMPLE_PINS.target,
              label: "Design",
              at: { x: 0.1, y: 0.2 },
              text: "Add border",
            },
          ],
          writing: null,
        });
      },
    ]);
    expect(stages.map(({ shot, placing }) => ({ shot, placing }))).toEqual([
      { shot: null, placing: false },
      { shot: null, placing: false },
    ]);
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
        ...(pins.value.comments ?? []),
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
    const newWriting: Comments = {
      comments: [],
      writing: {
        kind: "new",
        pin: {
          id: "p1",
          target: "design:v2:#/home",
          label: "Design",
          at: { x: 0.3, y: 0.4 },
        },
        words: "Fix spacing",
      },
    };
    const saved: Comments = {
      comments: [
        {
          id: "p1",
          target: "design:v2:#/home",
          label: "Design",
          at: { x: 0.3, y: 0.4 },
          text: "Fix spacing",
        },
      ],
      writing: null,
    };
    expect(didSavePin(NO_COMMENTS, newWriting)).toBe(false);
    expect(didSavePin(newWriting, NO_COMMENTS)).toBe(false);
    expect(didSavePin(newWriting, saved)).toBe(true);

    const editing: Comments = {
      ...saved,
      writing: { kind: "open", id: "p1", words: "Fix padding" },
    };
    const edited: Comments = {
      comments: [{ ...saved.comments[0]!, text: "Fix padding" }],
      writing: null,
    };
    expect(didSavePin(editing, edited)).toBe(true);
    expect(didSavePin(saved, NO_COMMENTS)).toBe(false);
  });
});
