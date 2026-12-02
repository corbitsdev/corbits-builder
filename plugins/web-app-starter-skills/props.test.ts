import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { version } from "@corbits/react-ui/package.json";

const sheet = readFileSync(
  join(import.meta.dir, "skills/react-ui/reference/props.d.ts"),
  "utf8",
);
const types = join(
  dirname(Bun.resolveSync("@corbits/react-ui/package.json", import.meta.dir)),
  "dist",
  "ui",
);

test("the react-ui prop sheet is written for the installed kit and names only components it exports", () => {
  expect(sheet).toStartWith(`// @corbits/react-ui ${version}:`);
  const declared = readdirSync(types)
    .filter((file) => file.endsWith(".d.ts"))
    .map((file) => readFileSync(join(types, file), "utf8"))
    .join("\n");
  const components = [...sheet.matchAll(/^ {2}(\w+): /gm)].map(
    ([, name]) => name,
  );
  expect(
    components.filter(
      (name) =>
        !new RegExp(`^export declare (function|const) ${name}\\b`, "m").test(
          declared,
        ),
    ),
  ).toEqual([]);
  expect(components).toEqual(
    expect.arrayContaining(["Tabs", "Switch", "Checkbox", "Sidebar"]),
  );
});
