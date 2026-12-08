import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SpecialistBuilder } from "@corbits-builder/plugin";
import { usePromptBox } from "../prompt/prompt-box.model.ts";
import room, { TabStatus } from "./room.stories.tsx";
import { RoomView, type RoomViewProps } from "./room.view.tsx";
import { SpaceScreen } from "../screens/plugin-screens.tsx";
import { storySupplies } from "../screens/screen-story.tsx";
import {
  installScreens,
  screensFor,
  type ScreenFiles,
} from "../screens/screens.ts";

// Every plugin's screens, as the interface bundles them.
const plugins = join(import.meta.dir, "../../../../../../plugins");
const files: ScreenFiles = {
  manifests: {},
  definitions: {},
  data: {},
  views: {},
};
const screens: { plugin: string; action: string }[] = [];
for (const folder of readdirSync(plugins)) {
  const manifest = await import(join(plugins, folder, "package.json"));
  files.manifests[`plugins/${folder}/package.json`] = manifest.default;
  const builder = manifest.default.builder;
  if (builder?.runs !== "specialist") continue;
  const { handle, actions } = SpecialistBuilder.assert(builder);
  for (const action of Object.keys(actions)) {
    const at = join(plugins, folder, "src", action);
    const view = Bun.file(join(at, "view.tsx"));
    if (!(await view.exists())) continue;
    files.definitions[`plugins/${folder}/src/${action}/definition.ts`] = (
      await import(join(at, "definition.ts"))
    ).default;
    files.views[`plugins/${folder}/src/${action}/view.tsx`] = (
      await import(join(at, "view.tsx"))
    ).default;
    const data = Bun.file(join(at, "data.json"));
    if (await data.exists())
      files.data[`plugins/${folder}/src/${action}/data.json`] =
        await data.json();
    screens.push({ plugin: handle, action });
  }
}
installScreens(files);

const VIEW = 'data-slot="screen-view"';

function testPromptBoxSession(
  projectOpen = false,
): Parameters<typeof usePromptBox>[0] {
  return {
    projectId: "project-1",
    archived: false,
    projectOpen,
    shown: null,
    openTab: () => {},
    send: () => {},
    reload: () => {},
  };
}

function testPromptBoxRoom(
  overrides: Partial<Parameters<typeof usePromptBox>[1]> = {},
): Parameters<typeof usePromptBox>[1] {
  return {
    openQuestion: undefined,
    onAnswer: async () => true,
    sending: false,
    decisions: {
      pendingApprovals: [],
      approvalBusy: false,
      approvalError: null,
      onDecideApproval: async () => null,
    },
    typedYes: null,
    onRequestChanges: () => {},
    plan: [],
    screens: [],
    screenOf: screensFor({}),
    supplies: storySupplies,
    projectValues: { read: async () => ({}) },
    act: async () => undefined,
    restarts: null,
    thinking: false,
    dispatches: [],
    dispatchRoom: {
      artifacts: [],
      inFlight: [],
      failed: [],
      seen: new Map(),
    },
    failed: [],
    lastSentAt: null,
    documents: [],
    seen: {},
    hasApp: false,
    ...overrides,
  };
}

/** The room with the coordinator asking one screen, placed where the prompt box decides. */
function Asking({
  screen,
  projectOpen,
}: {
  screen: { plugin: string; action: string };
  projectOpen: boolean;
}) {
  const box = usePromptBox(
    testPromptBoxSession(projectOpen),
    testPromptBoxRoom({
      openQuestion: {
        at: 0,
        signalName: "signal-1",
        asked: { plugin: screen.plugin, action: screen.action, input: {} },
        status: "open",
      },
    }),
  );
  return (
    <RoomView
      {...room.args}
      layout={{ ...room.args.layout, projectReady: true, projectOpen }}
      waiting={box.waiting}
      space={box.space}
      pluginSpace={<i data-slot="screen-view" />}
    />
  );
}

/** The room drawn with one screen asked, and what its box holds; the box is drawn last. */
function drawn(
  screen: { plugin: string; action: string },
  projectOpen: boolean,
) {
  const installed = screensFor({})(screen);
  if (installed === undefined) throw new Error(`No screen ${screen.action}`);
  const html = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <Asking screen={screen} projectOpen={projectOpen} />
    </QueryClientProvider>,
  );
  const box = html.slice(html.indexOf('data-slot="room-dock"'));
  return { placement: installed.placement, html, box };
}

describe.each(screens)("$plugin $action", (screen) => {
  test("its view is drawn once, and never in the prompt box when it fills the main pane", () => {
    for (const projectOpen of [false, true]) {
      const { placement, html, box } = drawn(screen, projectOpen);
      expect(html.split(VIEW).length - 1).toBeLessThanOrEqual(1);
      if (placement.mainPane) expect(box).not.toContain(VIEW);
      else expect(box).toContain(VIEW);
    }
  });
});

test("the room's top right holds an action only where a screen puts one and its tab can open", () => {
  const shown = (args: Partial<RoomViewProps>) =>
    renderToStaticMarkup(
      <RoomView {...room.args} {...TabStatus.args} {...args} />,
    );
  const actions = shown({});
  expect(actions.slice(actions.indexOf('data-slot="room-actions"'))).toContain(
    "Published",
  );
  expect(shown({ topRight: [] })).not.toContain('data-slot="room-actions"');
  expect(shown({ layout: room.args.layout })).not.toContain(
    'data-slot="room-actions"',
  );
});

test("passive writer approve renders Approve in the box once no open question takes precedence", () => {
  const passiveScreen = {
    plugin: "writer",
    action: "approve",
    state: { kinds: ["build_plan"] },
    entries: [],
  };
  const supplies = {
    ...storySupplies,
    approve: async () => undefined,
    documents: {
      ...storySupplies.documents,
      list: [
        {
          kind: "build_plan",
          title: "Build plan",
          artifactId: "art-plan",
          version: 2,
        },
      ],
    },
  };
  function PassiveRoom({
    hasQuestion,
    cardOnly = false,
    state = { kinds: ["build_plan"] },
    canApprove = true,
  }: {
    hasQuestion: boolean;
    cardOnly?: boolean;
    state?: unknown;
    canApprove?: boolean;
  }) {
    let openQuestion: Parameters<typeof usePromptBox>[1]["openQuestion"];
    if (hasQuestion) {
      openQuestion = {
        at: 0,
        signalName: "ask-1",
        asked: {
          questions: [
            {
              id: "q1",
              header: "Database",
              question: "Which database?",
              multiple: false,
              custom: false,
              options: [
                { label: "Postgres", description: "Client-server SQL" },
                { label: "SQLite", description: "Embedded SQL" },
              ],
            },
          ],
        },
        status: "open",
      };
    }
    const roomSupplies = canApprove
      ? supplies
      : { ...supplies, approve: undefined };
    const box = usePromptBox(
      testPromptBoxSession(false),
      testPromptBoxRoom({
        openQuestion,
        screens: [{ ...passiveScreen, state }],
        supplies: roomSupplies,
      }),
    );
    let pluginSpace = null;
    if (box.spaceScreen !== null) {
      pluginSpace = <SpaceScreen {...box.spaceScreen} />;
    }
    if (cardOnly) {
      return (
        <div
          data-decides={String(box.decides)}
          data-asking={String(box.facts.asking)}
        >
          {pluginSpace}
        </div>
      );
    }
    return (
      <RoomView
        {...room.args}
        layout={{ ...room.args.layout, projectReady: true, projectOpen: false }}
        waiting={box.waiting}
        space={box.space}
        pluginSpace={pluginSpace}
      />
    );
  }

  const renderRoom = (
    hasQuestion: boolean,
    cardOnly = false,
    state?: unknown,
    canApprove = true,
  ) =>
    renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <PassiveRoom
          hasQuestion={hasQuestion}
          cardOnly={cardOnly}
          state={state}
          canApprove={canApprove}
        />
      </QueryClientProvider>,
    );
  const withQuestion = renderRoom(true);
  const afterQuestion = renderRoom(false);
  const approveCard = renderRoom(false, true);
  const readOnlyCard = renderRoom(false, true, undefined, false);
  const malformedCard = renderRoom(false, true, { kinds: "bad" });
  expect(withQuestion).toContain("Which database?");
  expect(withQuestion).not.toContain("Review the build plan");
  expect(afterQuestion).toContain("Review the build plan");
  expect(approveCard).toContain('data-decides="false"');
  expect(approveCard).toContain('data-asking="false"');
  expect(approveCard).toContain(">Approve<");
  expect(readOnlyCard).not.toContain(">Approve<");
  expect(malformedCard).not.toContain(">Approve<");
});
