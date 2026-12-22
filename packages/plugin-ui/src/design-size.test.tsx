import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  DesignSize,
  FilesAddress,
} from "@corbits-builder/schemas/artifact";
import {
  defaultPictures,
  pictureAt,
  pictureOf,
  SizeButtons,
  SizedFrame,
  sizesFor,
} from "./design-size.tsx";

const WATCH: DesignSize = { name: "watch", width: 198, height: 242 };
const DESKTOP: DesignSize = { name: "desktop", width: 1280, height: 800 };
const PHONE: DesignSize = { name: "phone", width: 390, height: 844 };

const BOTH: FilesAddress = {
  url: "http://127.0.0.1:8101/opt/1/",
  download: "http://127.0.0.1:8101/opt/1.zip",
  shots: [
    ".shots/glance.png",
    ".shots/home.png",
    ".shots/home/empty.png",
    ".shots/home/empty@phone.png",
  ],
  formFactors: [
    { is: "web-app", sizes: [DESKTOP, PHONE] },
    { is: "watch-app", sizes: [WATCH] },
  ],
  screens: { glance: "watch-app" },
};

const draw = (sizes: readonly DesignSize[], size: DesignSize) =>
  renderToStaticMarkup(
    <>
      <SizeButtons
        sizes={sizes}
        size={size}
        onSize={() => {}}
        label={(name) => name}
      />
      <SizedFrame size={size}>
        <p>The design</p>
      </SizedFrame>
    </>,
  );

describe("the size control", () => {
  test("a watch design gets a 198x242 rectangle and no size buttons", () => {
    const html = draw([WATCH], WATCH);
    expect(html).toContain("--design-width:198px;--design-height:242px");
    expect(html).not.toContain("<button");
  });

  test("a web design gets two buttons and the rectangle of the pressed one", () => {
    const html = draw([DESKTOP, PHONE], PHONE);
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html).toMatch(/aria-label="phone"[^>]*aria-pressed="true"/);
    expect(html).toContain("--design-width:390px;--design-height:844px");
  });

  test("a screen takes the sizes of the form factor it names, else the design's first", () => {
    expect(sizesFor(BOTH, ".shots/glance.png")).toEqual([WATCH]);
    expect(sizesFor(BOTH, ".shots/home/empty.png")).toEqual([DESKTOP, PHONE]);
    expect(sizesFor(BOTH)).toEqual([DESKTOP, PHONE]);
    expect(sizesFor({ url: "u", download: "d" })).toBeUndefined();
  });

  test("a picture is found at another size only where one was taken", () => {
    const sizes = [DESKTOP, PHONE];
    const empty = ".shots/home/empty.png";
    const onPhone = ".shots/home/empty@phone.png";
    expect(pictureAt(BOTH, empty, PHONE, sizes)).toBe(onPhone);
    expect(pictureAt(BOTH, onPhone, DESKTOP, sizes)).toBe(empty);
    expect(pictureAt(BOTH, ".shots/home.png", PHONE, sizes)).toBeUndefined();
    expect(pictureOf(onPhone)).toEqual({
      screen: "home",
      size: "phone",
      base: empty,
    });
    expect(defaultPictures(BOTH.shots ?? [])).not.toContain(onPhone);
  });
});
