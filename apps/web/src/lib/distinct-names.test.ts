import { expect, test } from "bun:test";
import { distinctlyNamed } from "./distinct-names.ts";

const picture = (body: string) =>
  new File([body], "shot.png", { type: "image/png", lastModified: 1 });

test("numbers a different file of the same name and size, and leaves the same file to be refused", async () => {
  const first = picture("one");
  const added = await distinctlyNamed(
    [{ name: first.name, file: first }],
    [picture("two"), picture("longer")],
  );
  expect(added.map((file) => file.name)).toEqual(["shot-2.png", "shot.png"]);

  const items = [first, ...added].map((file) => ({ name: file.name, file }));
  const again = await distinctlyNamed(items, [picture("one"), picture("two")]);
  expect(again.map((file) => file.name)).toEqual(["shot.png", "shot-2.png"]);
});
