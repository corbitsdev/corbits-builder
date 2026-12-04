/**
 * The real prompt box around a screen the room asks in it, for the screens' stories, so a story
 * shows the card as the room does: in the box, its buttons where Send stands.
 */
import { useState, type ReactNode } from "react";
import { composer } from "../prompt/prompt-box.fixtures.ts";
import { RoomDockView } from "../prompt/prompt-box.view.tsx";

export function ScreenInBox({ children }: { children: ReactNode }) {
  const [text, setText] = useState("");
  return (
    // The box's measure in the room.
    <div style={{ maxWidth: "46rem" }}>
      <RoomDockView
        waiting={children}
        dock={{
          ...composer,
          text,
          onTextChange: setText,
          onSend: () => setText(""),
        }}
      />
    </div>
  );
}
