import { expect, test } from "bun:test";
import {
  chromium,
  expect as be,
  type LaunchOptions,
  type Locator,
} from "@playwright/test";
import { FrameTag, screenPage } from "@corbits-builder/web/design-bundle";

const FIXTURE = screenPage(
  {
    "designs/index.html":
      '<!doctype html><html><head><style>body{margin:0;height:1400px}.c{width:240px;height:120px}</style></head><body><div class="c" data-testid="top" style="margin:40px"><span id="in">Top</span></div><div class="c" data-testid="low" style="margin:260px 40px">Low</div></body></html>',
  },
  { page: "index.html", hash: "" },
);
const HOST_HTML = `<body style="margin:0"><iframe style="border:0;width:400px;height:360px"></iframe><script>addEventListener("message",e=>{if(e.data&&"designTag"in e.data)recordTag(e.data.designTag)});document.querySelector("iframe").srcdoc=${JSON.stringify(FIXTURE).replaceAll("<", "\\u003c")};</script></body>`;
const PIN = {
  number: 1,
  label: "One",
  selected: false,
  testid: "top",
  spot: [0.5, 0.5],
};

async function boxOf(el: Locator): Promise<[number, number, number, number]> {
  const b = await el.boundingBox();
  if (!b) throw new Error("Missing box");
  return [
    Math.round(b.x),
    Math.round(b.y),
    Math.round(b.width),
    Math.round(b.height),
  ];
}

test("hover outline matches click target, hides on pins, follows scroll, and clears", async () => {
  const launch: LaunchOptions = {};
  const executablePath = process.env["PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"];
  if (executablePath) launch.executablePath = executablePath;
  const browser = await chromium.launch(launch);
  try {
    const page = await browser.newPage({
      viewport: { width: 480, height: 420 },
    });
    const tags: FrameTag[] = [];
    await page.exposeFunction("recordTag", (raw: unknown) => {
      tags.push(FrameTag.assert(raw));
    });
    await page.setContent(HOST_HTML);
    const frame = page.frameLocator("iframe");
    const outline = frame.locator("[data-builder-pins] [data-hover-outline]");
    await be(frame.locator('[data-testid="top"]')).toBeVisible();
    const post = (msg: object) =>
      page.evaluate(
        `document.querySelector("iframe").contentWindow.postMessage(${JSON.stringify(msg)}, "*")`,
      );

    await post({ designTagging: true });
    await page.mouse.move(60, 60);
    await be(outline).toBeVisible();
    const topBox = await boxOf(outline);
    await page.mouse.click(60, 60);
    await be.poll(() => tags.length).toBe(1);
    expect(tags[0]?.testid).toBe("top");
    expect(tags[0]?.box).toEqual(topBox);

    await post({ designPins: [PIN] });
    const pin = frame.locator("[data-builder-pins] button").first();
    await be(pin).toBeVisible();
    const [px, py, pw, ph] = await boxOf(pin);
    await page.mouse.move(px + pw / 2, py + ph / 2);
    await be(outline).toBeHidden();

    await page.mouse.move(100, 80);
    await be(outline).toBeVisible();
    await page.mouse.wheel(0, 380);
    const low = frame.locator('[data-testid="low"]');
    await be
      .poll(
        async () =>
          (await boxOf(outline))[1] < 100 &&
          (await boxOf(outline))[1] === (await boxOf(low))[1],
      )
      .toBe(true);
    const lowBox = await boxOf(outline);
    const [sx, sy] = await frame
      .locator("html")
      .evaluate((el) => [Math.round(el.scrollLeft), Math.round(el.scrollTop)]);
    await page.mouse.click(100, 80);
    await be.poll(() => tags.length).toBe(2);
    expect(tags[1]?.testid).toBe("low");
    expect(tags[1]?.box).toEqual([
      lowBox[0] + sx,
      lowBox[1] + sy,
      lowBox[2],
      lowBox[3],
    ]);

    await page.mouse.move(440, 200);
    await be(outline).toBeHidden();
    await page.mouse.move(100, 80);
    await be(outline).toBeVisible();
    await post({ designTagging: false });
    await be(outline).toBeHidden();
  } finally {
    await browser.close();
  }
}, 30_000);
