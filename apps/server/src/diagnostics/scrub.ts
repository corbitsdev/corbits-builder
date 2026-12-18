export const REMOVED = "[secret removed]";

// Shorter than this, a value is too common to tell apart from ordinary text, and removing it would
// garble everything around it; the vault's keys and tokens are all far longer.
const SHORTEST = 4;

/** Text and bytes with every known secret value taken out. */
export type Scrub = {
  text(text: string): string;
  bytes(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer>;
};

function indexOf(haystack: Uint8Array, needle: Uint8Array, from: number) {
  outer: for (let at = from; at <= haystack.length - needle.length; at++) {
    for (let index = 0; index < needle.length; index++)
      if (haystack[at + index] !== needle[index]) continue outer;
    return at;
  }
  return -1;
}

/**
 * Removes each value as written and as JSON writes it inside a string, so a secret with a quote or
 * a backslash is still found in a log line. Longest first, so a secret holding a shorter one goes
 * whole. Bytes that are not text keep their length, each secret's bytes overwritten in place.
 */
export function scrubber(values: readonly string[]): Scrub {
  const forms = [
    ...new Set(
      values
        .filter((value) => value.length >= SHORTEST)
        .flatMap((value) => [value, JSON.stringify(value).slice(1, -1)]),
    ),
  ].sort((a, b) => b.length - a.length);
  const encoded = forms.map((form) => new TextEncoder().encode(form));
  const text = (input: string) =>
    forms.reduce((out, form) => out.replaceAll(form, REMOVED), input);
  return {
    text,
    bytes(input) {
      try {
        const decoded = new TextDecoder("utf-8", { fatal: true }).decode(input);
        return new TextEncoder().encode(text(decoded));
      } catch (cause) {
        if (!(cause instanceof TypeError)) throw cause;
      }
      const out = new Uint8Array(input);
      for (const needle of encoded) {
        for (
          let at = indexOf(out, needle, 0);
          at !== -1;
          at = indexOf(out, needle, at + needle.length)
        )
          out.fill(0x2a, at, at + needle.length);
      }
      return out;
    },
  };
}
