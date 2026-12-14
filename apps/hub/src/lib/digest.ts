import { canonicalJson } from "./json.ts";

export const digest = (value: unknown) =>
  new Bun.CryptoHasher("sha256").update(canonicalJson(value)).digest("hex");
