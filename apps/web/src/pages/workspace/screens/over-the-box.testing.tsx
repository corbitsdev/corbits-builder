import { useState, type ComponentProps } from "react";
import { InBox, useBoxPorts } from "../prompt/box-ports.tsx";
import { composer } from "../prompt/prompt-box.fixtures.ts";
import { RoomDockView } from "../prompt/prompt-box.view.tsx";
import { ScreenStory } from "./screen-story.tsx";

export function OverTheBox({
  typed = "",
  width = 560,
  ...props
}: ComponentProps<typeof ScreenStory> & { typed?: string; width?: number }) {
  const ports = useBoxPorts();
  const [text, setText] = useState(typed);
  return (
    <>
      <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
        <InBox ports={ports} as="space">
          <ScreenStory {...props} />
        </InBox>
      </div>
      <div style={{ width: `min(${width}px, 100%)`, margin: "0 auto" }}>
        <RoomDockView
          dock={{
            ...composer,
            text,
            onTextChange: setText,
            placeholder: props.screen.reply ?? composer.placeholder,
          }}
          ports={ports}
        />
      </div>
    </>
  );
}
