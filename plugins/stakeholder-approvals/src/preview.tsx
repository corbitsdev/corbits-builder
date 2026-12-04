import { Suspense, lazy } from "react";
import { Note } from "./notes.tsx";
import { text } from "./text.ts";

// The deck schema is costly, so slides load when shown; a failed chunk shows a line, not a crash.
const DeckSlides = lazy(async () => {
  try {
    return { default: (await import("./slides.tsx")).DeckSlides };
  } catch (cause) {
    if (!(cause instanceof TypeError)) throw cause;
    console.warn("The approval package slides could not load.", cause);
    return { default: SlidesUnavailable };
  }
});

function SlidesUnavailable() {
  return <Note>{text.package.slidesUnavailable}</Note>;
}

/** A deck as whole thumbnails, loaded on first show. */
export function SlidesView({ deck }: { deck: Record<string, unknown> }) {
  return (
    <Suspense fallback={<Note>{text.package.loadingSlides}</Note>}>
      <DeckSlides deck={deck} />
    </Suspense>
  );
}
