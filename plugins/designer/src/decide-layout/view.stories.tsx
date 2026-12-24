import {
  useCallback,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  ComposerBridgeProvider,
  type ComposerBridge,
  type PromptToken,
} from "@corbits-builder/plugin-ui/composer-bridge";
import type { Advice } from "./advise.ts";
import type { Output } from "./schema.ts";
import DecideLayout from "./view.tsx";

type Answer = typeof Output.infer;
type Draft = Partial<Answer>;

type StoryArgs = {
  asked: Advice;
  submitting?: boolean;
  inRoom?: boolean;
};

type Story = { args?: Partial<StoryArgs> };

const BOTH_ASKED: Advice = {
  navigation: { id: "sidebar", reason: "manySections" },
  records: { id: "table", reason: "compared" },
  unpickedNavigation: "sidebar",
};

const RECORDS_ONLY: Advice = {
  navigation: null,
  records: { id: "cards", reason: "browsed" },
  unpickedNavigation: "top-bar",
};

const meta = {
  title: "Plugins/Designer/Decide layout",
  component: DecideLayoutInPane,
  parameters: { layout: "fullscreen" },
  args: {
    asked: BOTH_ASKED,
    submitting: false,
    inRoom: false,
  } satisfies StoryArgs,
};

export default meta;

export const NavigationAndRecords: Story = {};

export const RecordsOnly: Story = {
  args: { asked: RECORDS_ONLY },
};

export const Sending: Story = {
  args: { submitting: true },
};

export const InRoom: Story = {
  args: { inRoom: true },
};

function RoomComposerFrame({ children }: { children: ReactNode }) {
  const [actionsAt, setActionsAt] = useState<HTMLDivElement | null>(null);
  const [tokens, setTokens] = useState<readonly PromptToken[]>();
  const renderPrimaryAction = useCallback(
    (action: ReactNode) =>
      actionsAt === null ? null : createPortal(action, actionsAt),
    [actionsAt],
  );
  const bridge = useMemo<ComposerBridge>(
    () => ({
      renderActions: null,
      renderPrimaryAction,
      setPlaceholder: null,
      setOffer: null,
      setAsk: null,
      renderPanel: null,
      setTokens,
      setComments: null,
    }),
    [renderPrimaryAction],
  );
  return (
    <ComposerBridgeProvider value={bridge}>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          height: "100dvh",
          background: "var(--wb-background)",
        }}
      >
        <div
          style={{ flex: 1, overflow: "auto", paddingTop: "var(--space-8)" }}
        >
          {children}
        </div>
        {/* A neutral stand-in for the room's prompt box: a box risen off the page's foot, holding
            the screen's chips and the place its action goes. */}
        <footer
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "var(--space-3)",
            margin: "0 var(--space-4) var(--space-4)",
            padding: "var(--space-2) var(--space-3)",
            borderRadius: "var(--radius-xl)",
            background: "var(--surface-overlay)",
            boxShadow: "var(--wb-risen-shadow)",
          }}
        >
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: "var(--space-2)",
            }}
          >
            {tokens?.map((token) => (
              <button
                key={token.label}
                type="button"
                disabled={token.disabled}
                onClick={token.onRemove}
                style={{
                  minHeight: "var(--control-height-sm)",
                  padding: "0 var(--space-2)",
                  border: 0,
                  borderRadius: "var(--radius-control)",
                  background: "var(--surface-fill)",
                  color: "var(--wb-foreground)",
                  fontSize: "var(--font-size-ui)",
                }}
              >
                {token.label}
              </button>
            ))}
          </div>
          <div ref={setActionsAt} />
        </footer>
      </div>
    </ComposerBridgeProvider>
  );
}

function DecideLayoutInPane({
  asked,
  submitting = false,
  inRoom = false,
}: StoryArgs) {
  const [draft, setDraftState] = useState<Draft>({});
  const [answer, setAnswer] = useState<Answer>();
  const setDraft: ComponentProps<typeof DecideLayout>["setDraft"] = (
    change,
  ) => {
    setDraftState((current) => {
      const patch = typeof change === "function" ? change(current) : change;
      return { ...current, ...patch };
    });
  };
  const props: ComponentProps<typeof DecideLayout> = {
    prepared: {
      input: {},
      data: asked,
      project: {},
      resources: {},
    },
    draft,
    setDraft,
    submit: (value) => {
      setAnswer(value);
      return Promise.resolve(true);
    },
    submitting,
    fault: undefined,
    answer,
  };
  if (inRoom) {
    return (
      <RoomComposerFrame>
        <DecideLayout {...props} />
      </RoomComposerFrame>
    );
  }
  return (
    <div
      style={{
        height: "100dvh",
        overflow: "auto",
        paddingTop: "var(--space-8)",
        background: "var(--wb-background)",
      }}
    >
      <DecideLayout {...props} />
    </div>
  );
}
