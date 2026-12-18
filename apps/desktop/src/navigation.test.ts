import { expect, test } from "bun:test";
import {
  allowsPermission,
  isAppURL,
  opensExternally,
  type PermissionInput,
} from "./navigation.ts";

const APP_ORIGIN = "http://localhost:8100";

test("only the server's origin loads in an app window", () => {
  expect(isAppURL("http://localhost:8100/projects/p-1", APP_ORIGIN)).toBe(true);
  expect(isAppURL("http://127.0.0.1:8101/out/1/", APP_ORIGIN)).toBe(false);
  expect(isAppURL("http://localhost:8100.example.com/", APP_ORIGIN)).toBe(
    false,
  );
  expect(isAppURL("https://accounts.example.com/oauth", APP_ORIGIN)).toBe(
    false,
  );
});

test("only web addresses go to the system browser", () => {
  expect(opensExternally("https://accounts.example.com/oauth")).toBe(true);
  expect(opensExternally("file:///etc/passwd")).toBe(false);
  expect(opensExternally("javascript:alert(1)")).toBe(false);
});

test("unified desktop permission allowlist enforces Builder, Preview, and deny boundaries", () => {
  const cases: readonly (readonly [
    label: string,
    input: PermissionInput,
    expected: boolean,
    appOrigin?: string | undefined,
  ])[] = [
    [
      "Builder audio-only mic",
      {
        permission: "media",
        requestingUrl: "http://localhost:8100/projects/p-1",
        mediaTypes: ["audio"],
      },
      true,
    ],
    [
      "Builder clipboard write",
      {
        permission: "clipboard-sanitized-write",
        requestingUrl: "http://localhost:8100/projects/p-1",
      },
      true,
    ],
    [
      "Builder clipboard read",
      { permission: "clipboard-read", requestingUrl: "http://localhost:8100/" },
      true,
    ],
    [
      "Builder readable fileSystem",
      {
        permission: "fileSystem",
        requestingUrl: "http://localhost:8100/",
        fileAccessType: "readable",
      },
      true,
    ],
    [
      "Builder writable fileSystem denied",
      {
        permission: "fileSystem",
        requestingUrl: "http://localhost:8100/",
        fileAccessType: "writable",
      },
      false,
    ],
    [
      "Foreign readable fileSystem denied",
      {
        permission: "fileSystem",
        requestingUrl: "https://evil.example/",
        fileAccessType: "readable",
      },
      false,
    ],
    [
      "Preview readable fileSystem denied",
      {
        permission: "fileSystem",
        requestingUrl: "http://127.0.0.1:8101/out/1/",
        fileAccessType: "readable",
      },
      false,
    ],
    [
      "Builder camera denied",
      {
        permission: "media",
        requestingUrl: "http://localhost:8100/",
        mediaTypes: ["video"],
      },
      false,
    ],
    [
      "Builder missing mediaTypes denied",
      { permission: "media", requestingUrl: "http://localhost:8100/" },
      false,
    ],
    [
      "Builder unknown mediaType denied",
      {
        permission: "media",
        requestingUrl: "http://localhost:8100/",
        mediaTypes: ["unknown"],
      },
      false,
    ],
    [
      "Preview loopback media",
      {
        permission: "media",
        requestingUrl: "http://127.0.0.1:8101/out/1/",
        embeddingOrigin: APP_ORIGIN,
        mediaTypes: ["audio", "video"],
      },
      true,
    ],
    [
      "Preview loopback clipboard",
      {
        permission: "clipboard-sanitized-write",
        requestingUrl: "http://localhost:3000/",
        embeddingOrigin: APP_ORIGIN,
      },
      true,
    ],
    [
      "Preview loopback fullscreen",
      {
        permission: "fullscreen",
        requestingUrl: "http://127.0.0.1:8101/out/1/",
      },
      true,
    ],
    [
      "Preview loopback geolocation",
      {
        permission: "geolocation",
        requestingUrl: "http://127.0.0.1:8101/out/1/",
      },
      true,
    ],
    [
      "Preview notifications denied",
      {
        permission: "notifications",
        requestingUrl: "http://127.0.0.1:8101/out/1/",
      },
      false,
    ],
    [
      "openExternal denied on Builder",
      { permission: "openExternal", requestingUrl: "http://localhost:8100/" },
      false,
    ],
    [
      "openExternal denied on Preview",
      {
        permission: "openExternal",
        requestingUrl: "http://127.0.0.1:8101/out/1/",
      },
      false,
    ],
    [
      "Empty requestingUrl denied",
      { permission: "media", requestingUrl: "", mediaTypes: ["audio"] },
      false,
    ],
    [
      "Foreign origin denied",
      {
        permission: "clipboard-sanitized-write",
        requestingUrl: "https://evil.example/",
      },
      false,
    ],
    [
      "Foreign embeddingOrigin denied",
      {
        permission: "media",
        requestingUrl: "http://127.0.0.1:8101/out/1/",
        embeddingOrigin: "https://evil.example",
        mediaTypes: ["audio"],
      },
      false,
    ],
    [
      "Undefined appOrigin denies all",
      {
        permission: "media",
        requestingUrl: "http://localhost:8100/",
        mediaTypes: ["audio"],
      },
      false,
      undefined,
    ],
  ];

  for (const row of cases) {
    const [label, input, expected] = row;
    const origin = row.length === 4 ? row[3] : APP_ORIGIN;
    expect(allowsPermission(input, origin), label).toBe(expected);
  }
});
