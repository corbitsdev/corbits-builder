import { useLayoutEffect, useState, type RefObject } from "react";

/** Room kept clear at the end of the line, so the last letter never touches the controls. */
const slack = 8;

function textWidth(textarea: HTMLTextAreaElement, text: string): number {
  const context = document.createElement("canvas").getContext("2d");
  if (context === null) return 0;
  const style = getComputedStyle(textarea);
  context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return context.measureText(text).width;
}

/**
 * Whether the words need more than the one line they share with the controls.
 * Measured against the room beside the controls rather than read off the
 * textarea's height: the answer moves the textarea to a wider row, and a height
 * read there would say one line again and flip it straight back.
 */
function needsOwnRow(textarea: HTMLTextAreaElement, text: string): boolean {
  if (text.includes("\n")) return true;
  const row = textarea.closest('[data-slot="prompt-input"]');
  const field = textarea.parentElement;
  if (row === null || field === null) return false;
  const style = getComputedStyle(row);
  const gap = Number.parseFloat(style.columnGap) || 0;
  const fieldStyle = getComputedStyle(field);
  let room =
    row.clientWidth -
    Number.parseFloat(style.paddingLeft) -
    Number.parseFloat(style.paddingRight) -
    Number.parseFloat(fieldStyle.marginLeft) -
    Number.parseFloat(fieldStyle.marginRight);
  for (const child of row.children) {
    if (child === field || getComputedStyle(child).display === "none") continue;
    // The width alone: on a row of their own the controls are pushed to the
    // end by an auto margin, which reads back as all the room left over.
    room -= child.getBoundingClientRect().width + gap;
  }
  return textWidth(textarea, text) + slack > room;
}

/** Where the words sit: beside the controls from the start, on a row of their own, or back beside them. */
type WordsRow = "own-row" | "one-row" | undefined;

/**
 * Says once the words outgrow the line beside the controls, when the typing
 * row gives them a full-width row of their own above the controls. Coming
 * back to one line is told apart from never having left it, so the row eases
 * shut only when it was open.
 */
export function useWordsRow(
  inputRef: RefObject<HTMLTextAreaElement | null>,
  text: string,
): WordsRow {
  const [wordsRow, setWordsRow] = useState<WordsRow>(undefined);
  useLayoutEffect(() => {
    const textarea = inputRef.current;
    const row = textarea?.closest('[data-slot="prompt-input"]');
    if (textarea === null || row === null || row === undefined) return;
    const measure = () => {
      const ownRow = needsOwnRow(textarea, text);
      setWordsRow((was) => {
        if (ownRow) return "own-row";
        return was === undefined ? undefined : "one-row";
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => {
      observer.disconnect();
    };
  }, [inputRef, text]);
  return wordsRow;
}
