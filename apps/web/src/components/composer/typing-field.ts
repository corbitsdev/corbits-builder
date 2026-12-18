import {
  $createParagraphNode,
  $createRangeSelection,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  getNearestEditorFromDOMNode,
  SKIP_DOM_SELECTION_TAG,
  type ElementNode,
  type LexicalEditor,
  type LexicalNode,
  type PointType,
} from "lexical";

/** Where a typed caret sits in the words alone, the chips taking no room: what dictation needs. */
export type TypingField = {
  readonly value: string;
  readonly selectionStart: number | null;
  readonly selectionEnd: number | null;
  readonly isConnected: boolean;
  setSelectionRange(start: number, end: number): void;
};

// Updates the editor makes to follow its props: they never report back as the person's own edits.
export const FOLLOW_TAG = "composer-follow";

/** The one paragraph a plain-text composer editor holds its words and chips in, if it has one. */
export function $words(): ElementNode | null {
  const first = $getRoot().getFirstChild();
  return $isElementNode(first) ? first : null;
}

/** That paragraph, made if it is missing: for updates only, since reading makes nothing. */
export function $paragraph(): ElementNode {
  const existing = $words();
  if (existing !== null) return existing;
  const paragraph = $createParagraphNode();
  $getRoot().append(paragraph);
  return paragraph;
}

/** The words, the chips leaving no text of their own. */
export function $readText(): string {
  return $getRoot().getTextContent();
}

function lengthOf(node: LexicalNode): number {
  if ($isTextNode(node)) return node.getTextContentSize();
  return $isLineBreakNode(node) ? 1 : 0;
}

function $offsetOf(point: PointType): number {
  const paragraph = $words();
  if (paragraph === null) return 0;
  const node = point.getNode();
  if (node.is(paragraph))
    return paragraph
      .getChildren()
      .slice(0, point.offset)
      .reduce((sum, child) => sum + lengthOf(child), 0);
  if (!node.getParent()?.is(paragraph))
    return point.offset === 0 ? 0 : $readText().length;
  return (
    node
      .getPreviousSiblings()
      .reduce((sum, child) => sum + lengthOf(child), 0) +
    (point.type === "text" ? point.offset : 0)
  );
}

function $setPoint(point: PointType, at: number): void {
  const paragraph = $paragraph();
  let left = at;
  for (const [index, child] of paragraph.getChildren().entries()) {
    if ($isTextNode(child) && left <= child.getTextContentSize()) {
      point.set(child.getKey(), left, "text");
      return;
    }
    if ($isLineBreakNode(child) && left === 0) {
      point.set(paragraph.getKey(), index, "element");
      return;
    }
    left -= lengthOf(child);
  }
  point.set(paragraph.getKey(), paragraph.getChildrenSize(), "element");
}

function editorField(element: HTMLElement, editor: LexicalEditor): TypingField {
  const offsets = () =>
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return null;
      const [start, end] = [
        $offsetOf(selection.anchor),
        $offsetOf(selection.focus),
      ].sort((a, b) => a - b);
      return { start: start ?? 0, end: end ?? 0 };
    });
  return {
    get value() {
      return editor.getEditorState().read($readText);
    },
    get selectionStart() {
      return offsets()?.start ?? null;
    },
    get selectionEnd() {
      return offsets()?.end ?? null;
    },
    get isConnected() {
      return element.isConnected;
    },
    setSelectionRange(start, end) {
      const focused = element.ownerDocument.activeElement === element;
      editor.update(
        () => {
          const selection = $createRangeSelection();
          $setPoint(selection.anchor, start);
          $setPoint(selection.focus, end);
          $setSelection(selection);
        },
        { tag: focused ? FOLLOW_TAG : [FOLLOW_TAG, SKIP_DOM_SELECTION_TAG] },
      );
    },
  };
}

const FIELD = "textarea, [data-slot='composer-editor']";

/** The field the person types in, `within` itself or inside it: a textarea, or a composer editor. */
export function typingField(within: Element | null): TypingField | null {
  const element =
    within instanceof HTMLElement && within.matches(FIELD)
      ? within
      : (within?.querySelector<HTMLElement>(FIELD) ?? null);
  if (element === null) return null;
  if (element instanceof HTMLTextAreaElement) return element;
  const editor = getNearestEditorFromDOMNode(element);
  return editor === null ? null : editorField(element, editor);
}

/** Puts the caret at the end of the words, in a textarea or a composer editor. */
export function focusAtEnd(element: HTMLElement): void {
  if (element instanceof HTMLTextAreaElement) {
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
    return;
  }
  const editor = getNearestEditorFromDOMNode(element);
  if (editor === null) return element.focus();
  editor.update(() => $paragraph().selectEnd());
  element.focus();
}
