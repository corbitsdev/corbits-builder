import { expect, test } from "bun:test";
import { REMOVED, scrubber } from "./scrub.ts";

const SECRET = 'sk-"quoted"\\path-0123456789';

test("a secret is removed as written and as JSON writes it inside a string", () => {
  const scrub = scrubber([SECRET]);
  const logLine = JSON.stringify({ output: `key=${SECRET}` });
  expect(scrub.text(`key=${SECRET}`)).toBe(`key=${REMOVED}`);
  expect(scrub.text(logLine)).not.toContain(
    JSON.stringify(SECRET).slice(1, -1),
  );
  expect(scrub.text(logLine)).toContain(REMOVED);
});

test("bytes that are not text keep their length, each secret overwritten in place", () => {
  const scrub = scrubber(["hunter2-secret"]);
  const secret = new TextEncoder().encode("hunter2-secret");
  // 0xff never appears in UTF-8, so the whole is not text.
  const input = new Uint8Array([0xff, ...secret, 0x00, ...secret, 0xff]);
  const out = scrub.bytes(input);
  expect(out.length).toBe(input.length);
  expect(out[0]).toBe(0xff);
  expect(out.at(-1)).toBe(0xff);
  expect(new TextDecoder().decode(out)).not.toContain("hunter2-secret");
});

test("text bytes are scrubbed as text", () => {
  const scrub = scrubber(["hunter2-secret"]);
  const out = scrub.bytes(new TextEncoder().encode("pw hunter2-secret"));
  expect(new TextDecoder().decode(out)).toBe(`pw ${REMOVED}`);
});

test("a secret holding a shorter one is removed whole", () => {
  const scrub = scrubber(["abcd", "abcd-efgh-ijkl"]);
  expect(scrub.text("x abcd-efgh-ijkl y")).toBe(`x ${REMOVED} y`);
});

test("a value too short to tell apart from ordinary text is left alone", () => {
  expect(scrubber(["abc"]).text("abc abc")).toBe("abc abc");
});
