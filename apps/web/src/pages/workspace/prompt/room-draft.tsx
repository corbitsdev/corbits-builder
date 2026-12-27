import type { ComponentProps, ReactNode } from "react";
import { ComposerWords } from "@corbits-builder/plugin-ui/screen-actions";
import { typingField } from "../../../components/composer/typing-field.ts";
import { useUnsent } from "../../../lib/unsent.ts";
import type { DraftComposer, DraftDock } from "./prompt-box.types.ts";
import { RoomDockView } from "./prompt-box.view.tsx";

/*
 * These subscribe to the draft in place of the room, so a letter typed renders the prompt box and
 * not the whole room.
 */

type DockSlots = Omit<ComponentProps<typeof RoomDockView>, "dock">;

export function DraftDockView({
  dock,
  ...slots
}: DockSlots & { dock: DraftDock }) {
  return dock.kind === "composer" ? (
    <ComposerDock {...slots} dock={dock} />
  ) : (
    <RoomDockView {...slots} dock={dock} />
  );
}

function ComposerDock({ dock, ...slots }: DockSlots & { dock: DraftComposer }) {
  const { draftKey, ...composer } = dock;
  const [text] = useUnsent(draftKey);
  return <RoomDockView {...slots} dock={{ ...composer, text }} />;
}

/** Gives a plugin's screen the words in the prompt box, where the room has one. */
export function DraftWords({
  dock,
  children,
}: {
  dock: DraftDock;
  children: ReactNode;
}) {
  return dock.kind === "composer" ? (
    <ProvidedWords dock={dock}>{children}</ProvidedWords>
  ) : (
    children
  );
}

function ProvidedWords({
  dock,
  children,
}: {
  dock: DraftComposer;
  children: ReactNode;
}) {
  const [typed] = useUnsent(dock.draftKey);
  return (
    <ComposerWords
      value={{
        typed,
        attached: dock.attachments.files.length > 0,
        clear: (sent) => {
          if (typingField(dock.inputRef.current)?.value === sent)
            dock.onTextChange("");
        },
      }}
    >
      {children}
    </ComposerWords>
  );
}
