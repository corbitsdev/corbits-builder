import { describe, expect, test } from "bun:test";
import "../plugin-roles.testing.ts";
import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { RunStep } from "@corbits-builder/schemas/activity";
import { keys } from "../../../queries/keys.ts";
import type { RoomSnapshot } from "../pane/load-room.ts";
import { useRoomGate } from "./room-gate.model.ts";

const projectId = "project-1";

const readyRoom: RoomSnapshot = {
  conversation: {
    events: null,
    turns: [],
    threads: [],
    runId: "run-1",
    questions: [],
  },
  artifacts: [],
  plan: { steps: [], updatedAt: null, screens: [], asked: [] },
  inFlight: [],
  failed: [],
  documents: {},
};

// The coordinator's saved call that started a coder, as a refetch of its steps brings it in.
const buildCall: RunStep = {
  callId: "call-build",
  name: "execute",
  arguments: {
    plugin: "coder",
    action: "build",
    input: { instruction: "Build the app." },
  },
  at: 10,
  result: {
    content: JSON.stringify({ started: true, runs: [{ runId: "run-build" }] }),
    isError: false,
  },
};

describe("room gate", () => {
  test("a ready room stays ready when its coordinator starts a new run", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(keys.project.of(projectId), {
      status: "active",
      tenantId: "tenant-1",
    });
    queryClient.setQueryData(keys.projectRoom.of(projectId), readyRoom);
    queryClient.setQueryData(keys.runSteps("tenant-1", "run-1"), {
      status: "running",
      steps: [],
    });
    const states: string[] = [];
    // A render-phase update renders the same mounted gate again, with the new run in its reads.
    function Gate() {
      const gate = useRoomGate({
        projectId,
        projectTitle: "Weather",
        onChanged: () => {},
        onOpenSettings: () => {},
        onNewProject: () => {},
        onProjectError: () => {},
      });
      const [refetched, setRefetched] = useState(false);
      states.push(gate.state);
      if (!refetched) {
        queryClient.setQueryData(keys.runSteps("tenant-1", "run-1"), {
          status: "running",
          steps: [buildCall],
        });
        setRefetched(true);
      }
      return null;
    }
    renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <Gate />
      </QueryClientProvider>,
    );
    expect(
      queryClient.getQueryState(keys.runSteps("tenant-1", "run-build"))?.status,
    ).toBe("pending");
    expect(states).toEqual(["ready", "ready"]);
  });
});
