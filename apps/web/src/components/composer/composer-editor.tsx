import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import {
  $createLineBreakNode,
  $createTextNode,
  $getSelection,
  $isRangeSelection,
  $setSelection,
  COMMAND_PRIORITY_HIGH,
  DecoratorNode,
  KEY_DOWN_COMMAND,
  KEY_ENTER_COMMAND,
  PASTE_COMMAND,
  SKIP_DOM_SELECTION_TAG,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
} from "lexical";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { $paragraph, $readText, $words, FOLLOW_TAG } from "./typing-field.ts";
import styles from "./composer-editor.module.css";

/**
 * A chip that rides in the words, such as the comments a message carries. The composer's state owns
 * it: the editor shows what it is given and asks `onRemove` when the person deletes one.
 */
export type ComposerEditorToken = {
  id: string;
  view: ReactNode;
  /** Absent while the chip cannot be taken away; deleting it then puts it back. */
  onRemove: (() => void) | undefined;
};

type SerializedTokenNode = Spread<{ tokenId: string }, SerializedLexicalNode>;

const TokenViews = createContext<ReadonlyMap<string, ReactNode>>(new Map());

function TokenView({ id }: { id: string }) {
  return useContext(TokenViews).get(id) ?? null;
}

// A Lexical node, which Lexical defines as a class; it renders through `decorate`, not as a component.
// oxlint-disable-next-line react/prefer-function-component
class ComposerTokenNode extends DecoratorNode<ReactNode> {
  __tokenId: string;

  static override getType(): string {
    return "composer-token";
  }

  static override clone(node: ComposerTokenNode): ComposerTokenNode {
    return new ComposerTokenNode(node.__tokenId, node.__key);
  }

  static override importJSON(json: SerializedTokenNode): ComposerTokenNode {
    return $createTokenNode(json.tokenId);
  }

  constructor(tokenId: string, key?: NodeKey) {
    super(key);
    this.__tokenId = tokenId;
  }

  override exportJSON(): SerializedTokenNode {
    return { ...super.exportJSON(), tokenId: this.__tokenId };
  }

  override createDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = styles.token ?? "";
    element.dataset["slot"] = "composer-token";
    return element;
  }

  override updateDOM(): false {
    return false;
  }

  override isInline(): true {
    return true;
  }

  // Backspace beside a chip deletes it outright rather than first selecting it, which plain text
  // has no way to delete.
  override isKeyboardSelectable(): false {
    return false;
  }

  // The words the composer sends leave the chips out.
  override getTextContent(): string {
    return "";
  }

  getTokenId(): string {
    return this.getLatest().__tokenId;
  }

  override decorate(): ReactNode {
    return <TokenView id={this.__tokenId} />;
  }
}

function $createTokenNode(tokenId: string): ComposerTokenNode {
  return new ComposerTokenNode(tokenId);
}

function $isTokenNode(node: LexicalNode | null): node is ComposerTokenNode {
  return node instanceof ComposerTokenNode;
}

function $tokenNodes(): ComposerTokenNode[] {
  return ($words()?.getChildren() ?? []).filter($isTokenNode);
}

/** Puts `text` in place of the words, leaving the chips where they are. */
function $writeText(text: string, focused: boolean): void {
  const paragraph = $paragraph();
  for (const child of paragraph.getChildren())
    if (!$isTokenNode(child)) child.remove();
  text.split("\n").forEach((line, index) => {
    if (index > 0) paragraph.append($createLineBreakNode());
    if (line !== "") paragraph.append($createTextNode(line));
  });
  if (focused) paragraph.selectEnd();
  else $setSelection(null);
}

/** Brings the chips in line with `ids`: drops the ones gone, puts new ones first. */
function $followTokens(ids: readonly string[]): void {
  const present = $tokenNodes();
  for (const node of present)
    if (!ids.includes(node.getTokenId())) node.remove();
  const kept = new Set(present.map((node) => node.getTokenId()));
  const paragraph = $paragraph();
  let after: ComposerTokenNode | null = null;
  for (const id of ids) {
    const existing = present.find((node) => node.getTokenId() === id);
    if (existing !== undefined && kept.has(id)) {
      after = existing;
      continue;
    }
    const node = $createTokenNode(id);
    if (after === null) {
      const first = paragraph.getFirstChild();
      if (first === null) paragraph.append(node);
      else first.insertBefore(node);
    } else after.insertAfter(node);
    after = node;
  }
}

function sameIds(nodes: readonly ComposerTokenNode[], ids: readonly string[]) {
  return (
    nodes.length === ids.length &&
    nodes.every((node, index) => node.getTokenId() === ids[index])
  );
}

type FollowProps = {
  value: string;
  onValueChange: (value: string) => void;
  tokens: readonly ComposerEditorToken[];
  disabled: boolean;
  onEnter: ((event: KeyboardEvent) => boolean) | undefined;
  onPaste: ((data: DataTransfer) => boolean) | undefined;
};

/** Keeps the editor and the composer's state saying the same thing, each way. */
function Follow(props: FollowProps) {
  const [editor] = useLexicalComposerContext();
  const latest = useRef(props);
  // Words the editor reported that the props have not caught up with yet: a value among them is
  // the person's own typing coming back late, not the host setting the words.
  const reported = useRef(new Set<string>());
  useLayoutEffect(() => {
    latest.current = props;
  });

  const ids = props.tokens.map((token) => token.id);
  const idsKey = ids.join("\n");

  useLayoutEffect(() => {
    editor.setEditable(!props.disabled);
  }, [editor, props.disabled]);

  useLayoutEffect(() => {
    const current = editor.getEditorState().read($readText);
    if (props.value === current) {
      reported.current.clear();
      return;
    }
    if (reported.current.has(props.value)) return;
    reported.current.clear();
    const focused = editor.getRootElement() === document.activeElement;
    editor.update(() => $writeText(props.value, focused), {
      tag: focused ? FOLLOW_TAG : [FOLLOW_TAG, SKIP_DOM_SELECTION_TAG],
    });
  }, [editor, props.value]);

  useLayoutEffect(() => {
    const wanted = idsKey === "" ? [] : idsKey.split("\n");
    editor.update(
      () => {
        if (!sameIds($tokenNodes(), wanted)) $followTokens(wanted);
      },
      { tag: [FOLLOW_TAG, SKIP_DOM_SELECTION_TAG] },
    );
  }, [editor, idsKey]);

  useLayoutEffect(() => {
    const unregisterUpdate = editor.registerUpdateListener(
      ({ editorState, prevEditorState, tags }) => {
        if (tags.has(FOLLOW_TAG)) return;
        const { tokens, value, onValueChange } = latest.current;
        const before = prevEditorState.read(() =>
          $tokenNodes().map((node) => node.getTokenId()),
        );
        const { text, after } = editorState.read(() => ({
          text: $readText(),
          after: $tokenNodes().map((node) => node.getTokenId()),
        }));
        // A chip the person deleted asks to go; one they cannot take away, or one undo brought
        // back after it went, is put back in line with the props.
        for (const id of before)
          if (!after.includes(id))
            tokens.find((token) => token.id === id)?.onRemove?.();
        const wanted = tokens
          .filter(
            (token) => after.includes(token.id) || token.onRemove === undefined,
          )
          .map((token) => token.id);
        if (after.join("\n") !== wanted.join("\n"))
          editor.update(() => $followTokens(wanted), {
            tag: [FOLLOW_TAG, SKIP_DOM_SELECTION_TAG],
          });
        if (text === value) return;
        reported.current.add(text);
        onValueChange(text);
      },
    );
    const unregisterKeys = editor.registerCommand(
      KEY_DOWN_COMMAND,
      // Keys pressed on a chip's own buttons are the buttons', never edits to the words.
      (event) => event.target !== editor.getRootElement(),
      COMMAND_PRIORITY_HIGH,
    );
    const unregisterEnter = editor.registerCommand(
      KEY_ENTER_COMMAND,
      (event) => {
        if (event === null || event.shiftKey) return false;
        event.preventDefault();
        if (event.repeat) return true;
        if (latest.current.onEnter?.(event) === true) return true;
        editor.getRootElement()?.closest("form")?.requestSubmit();
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    );
    const unregisterPaste = editor.registerCommand(
      PASTE_COMMAND,
      (event) => {
        const data = "clipboardData" in event ? event.clipboardData : null;
        if (data === null || latest.current.onPaste?.(data) !== true)
          return false;
        event.preventDefault();
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    );
    // Focus that lands before the chips, as a Tab into the field or a click left of them does,
    // moves on to the end of the words, so typing never pushes the chips along.
    const onFocus = () =>
      requestAnimationFrame(() =>
        editor.update(() => {
          const paragraph = $words();
          if (paragraph === null || !$isTokenNode(paragraph.getFirstChild()))
            return;
          const selection = $getSelection();
          const atStart =
            $isRangeSelection(selection) &&
            selection.isCollapsed() &&
            selection.anchor.getNode().is(paragraph) &&
            selection.anchor.offset === 0;
          if (atStart || !$isRangeSelection(selection)) paragraph.selectEnd();
        }),
      );
    const unregisterRoot = editor.registerRootListener((root, previous) => {
      previous?.removeEventListener("focus", onFocus);
      root?.addEventListener("focus", onFocus);
    });
    return () => {
      unregisterRoot();
      editor.getRootElement()?.removeEventListener("focus", onFocus);
      unregisterUpdate();
      unregisterKeys();
      unregisterEnter();
      unregisterPaste();
    };
  }, [editor]);

  return null;
}

/**
 * The words of a message, with its chips inline among them: the first line goes on after the
 * chips and the next lines wrap back under them. Plain text with undo, nothing richer. It stands
 * where the prompt input's textarea would, so Enter submits the form it sits in and Shift+Enter
 * breaks the line; `inputRef` is the editable element, for focus.
 */
export function ComposerEditor({
  value,
  onValueChange,
  placeholder,
  label,
  tokens,
  disabled,
  inputRef,
  onEnter,
  onPaste,
}: {
  value: string;
  onValueChange: (value: string) => void;
  placeholder: string;
  label: string;
  tokens: readonly ComposerEditorToken[];
  disabled: boolean;
  inputRef: RefObject<HTMLElement | null>;
  /** The host's own use of a plain Enter, returning whether it took it; otherwise Enter submits. */
  onEnter?: ((event: KeyboardEvent) => boolean) | undefined;
  /** Files on the clipboard the host takes, returning whether it did; otherwise the text pastes. */
  onPaste?: ((data: DataTransfer) => boolean) | undefined;
}) {
  const views = new Map(tokens.map((token) => [token.id, token.view]));
  const initialConfig = {
    namespace: "composer",
    nodes: [ComposerTokenNode],
    editable: !disabled,
    theme: { paragraph: styles.paragraph ?? "" },
    onError: (error: Error) => {
      throw error;
    },
    editorState: () => {
      $followTokens(tokens.map((token) => token.id));
      $writeText(value, false);
    },
  };
  return (
    <LexicalComposer initialConfig={initialConfig}>
      <TokenViews value={views}>
        <div
          className={styles.field}
          data-slot="composer-field"
          data-empty={value === "" ? "" : undefined}
          data-tokens={tokens.length > 0 ? "" : undefined}
          data-disabled={disabled ? "" : undefined}
          // A CSS string, so the placeholder can stand inline after the chips.
          style={
            {
              "--composer-placeholder": JSON.stringify(placeholder),
            } as CSSProperties
          }
        >
          <PlainTextPlugin
            contentEditable={
              <ContentEditable
                ref={(element: HTMLDivElement | null) => {
                  inputRef.current = element;
                }}
                className={styles.editor}
                data-slot="composer-editor"
                aria-label={label}
                aria-placeholder={placeholder}
                aria-multiline
                // The placeholder is drawn by the stylesheet, inline after the chips.
                placeholder={() => null}
              />
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
        </div>
        <HistoryPlugin />
        <Follow
          value={value}
          onValueChange={onValueChange}
          tokens={tokens}
          disabled={disabled}
          onEnter={onEnter}
          onPaste={onPaste}
        />
      </TokenViews>
    </LexicalComposer>
  );
}
