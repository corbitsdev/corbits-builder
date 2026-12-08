import { useEffect, useMemo, useState } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import type { Shown } from "@corbits-builder/plugin";
import type { ProjectArtifact } from "@corbits-builder/client";
import {
  showsScreen,
  type ConversationQuestion,
  type ScreenQuestion,
} from "@corbits-builder/schemas/conversation";
import { wording } from "../../../config.ts";
import {
  downloadApprovalPackageZip,
  readArtifact,
  readProjectValues,
  runPluginAction,
} from "../../../api/artifacts.ts";
import { workspaceTenantId } from "../../../api/auth.ts";
import { screenCredentials } from "../../../api/credentials.ts";
import { humanFault } from "../../../human-fault.ts";
import { queryClient } from "../../../queries/client.ts";
import { keys } from "../../../queries/keys.ts";
import type { DeliverableState } from "../pane/deliverable-block.tsx";
import { parseBundle } from "../design/design-bundle.ts";
import { DESIGN_OPTION, reviewApproval } from "../design/design-concept.ts";
import { designConcepts } from "../design/design-concepts.model.ts";
import type { Dispatch } from "../chat/dispatch.ts";
import type { RoomSnapshot } from "../pane/load-room.ts";
import type {
  ChoosableConcept,
  ReviewedDesign,
  ShownDocument,
} from "@corbits-builder/plugin-ui/screen";
import type {
  HostSupplies,
  ListedHostProps,
} from "../screens/screen-question.tsx";
import { pluginTabs, screensFor, selectionNames } from "../screens/screens.ts";

function useParsedBundle(content: string | undefined) {
  return useMemo(() => {
    if (content === undefined) return null;
    return parseBundle(content);
  }, [content]);
}

function useParsedBundles(count: number, contentsKey: string) {
  return useMemo(() => {
    if (count === 0) return [];
    return contentsKey.split("\0").map(parseBundle);
  }, [count, contentsKey]);
}

export function useScreenSupplies({
  projectId,
  archived,
  runTenantId,
  snapshot,
  artifacts,
  documentState,
  dispatches,
  screenQuestion,
  questions,
  shownDocuments,
  openDocument,
  approveShown,
  drafted,
  reload,
}: {
  projectId: string;
  archived: boolean;
  runTenantId: string | undefined;
  snapshot: RoomSnapshot;
  /** The project's filed documents and files. */
  artifacts: readonly ProjectArtifact[];
  documentState: (item: ProjectArtifact) => DeliverableState | undefined;
  /** The hand-offs in the conversation, which name the concepts a designer works on. */
  dispatches: readonly Dispatch[];
  /** The coordinator's open question, when it shows a screen. */
  screenQuestion: ScreenQuestion | undefined;
  questions: readonly ConversationQuestion[];
  shownDocuments: readonly ShownDocument[];
  openDocument: (id: string) => void;
  /** Approves a filed artifact at the shown version from a passive screen. */
  approveShown?: ((shown: Shown) => Promise<string | undefined>) | undefined;
  /** The person has words in the box. */
  drafted: boolean;
  reload: () => void;
}) {
  const inFlight = snapshot.inFlight;
  const selectionKeys = selectionNames();
  const workspaceRead = useQuery({
    queryKey: keys.workspaceTenant,
    queryFn: workspaceTenantId,
  });
  const selection = useQuery({
    queryKey: keys.projectValues.selection(projectId),
    retry: false,
    refetchOnWindowFocus: false,
    queryFn:
      selectionKeys.length === 0
        ? skipToken
        : ({ signal }) => readProjectValues(projectId, selectionKeys, signal),
  });
  const workspace = workspaceRead.data;
  // Kept stable, so an open form reads its saved credential once rather than on every render.
  const credentials = useMemo(
    () =>
      runTenantId === undefined || workspace === undefined
        ? null
        : screenCredentials({ project: runTenantId, workspace }),
    [runTenantId, workspace],
  );
  const screenOf = useMemo(
    () => screensFor(selection.data ?? {}),
    [selection.data],
  );
  // Kept stable, so an open screen reads the project's values once rather than on every render.
  const projectValues = useMemo(
    () => ({
      read: (keys: readonly string[], signal?: AbortSignal) =>
        readProjectValues(projectId, keys, signal),
    }),
    [projectId],
  );
  // Kept stable across keystrokes, so screens caching reads by documents.read do not re-fetch on render.
  const documentIdsKey = shownDocuments
    .map((item) => `${item.kind}\0${item.artifactId}`)
    .join("\n");
  const readDocument = useMemo((): HostSupplies["documents"]["read"] => {
    const ids = new Map<string, string>();
    for (const entry of documentIdsKey.split("\n")) {
      const sep = entry.indexOf("\0");
      if (sep === -1) continue;
      const kind = entry.slice(0, sep);
      if (!ids.has(kind)) ids.set(kind, entry.slice(sep + 1));
    }
    return async (kind, version, signal) => {
      const artifactId = ids.get(kind);
      if (artifactId === undefined) throw new Error(`No ${kind} is filed.`);
      const filed = await readArtifact(projectId, artifactId, version, signal);
      return filed.content;
    };
  }, [projectId, documentIdsKey]);
  const packageZip = useMemo(
    (): HostSupplies["documents"]["packageZip"] => (version, options) =>
      downloadApprovalPackageZip(projectId, version, options),
    [projectId],
  );
  let activeScreenKey: string | undefined;
  if (screenQuestion !== undefined) {
    activeScreenKey = screenQuestion.signalName;
  } else if (!archived) {
    const passiveBoxScreen = snapshot.plan.screens.find((screen) =>
      Boolean(screenOf(screen)?.placement.promptBox),
    );
    if (passiveBoxScreen !== undefined) {
      activeScreenKey = `${passiveBoxScreen.plugin} ${passiveBoxScreen.action} ${JSON.stringify(passiveBoxScreen.state)}`;
    }
  }

  const documents = useMemo(
    (): HostSupplies["documents"] => ({
      list: shownDocuments,
      read: readDocument,
      packageZip,
      open: (id) => {
        if (activeScreenKey !== undefined)
          setOpenedFromScreen({ signal: activeScreenKey, id });
        openDocument(id);
      },
    }),
    [shownDocuments, readDocument, packageZip, activeScreenKey, openDocument],
  );
  // A document opened from the screen waiting in the box, so the plan can say it waits on the
  // person while that screen stays unanswered.
  const [openedFromScreen, setOpenedFromScreen] = useState<{
    signal: string;
    id: string;
  } | null>(null);
  useEffect(() => {
    if (
      openedFromScreen !== null &&
      activeScreenKey !== openedFromScreen.signal
    ) {
      setOpenedFromScreen(null);
    }
  }, [activeScreenKey, openedFromScreen]);
  let waitsOn: string | null = null;
  if (
    openedFromScreen !== null &&
    activeScreenKey === openedFromScreen.signal
  ) {
    waitsOn = openedFromScreen.id;
  }
  // Each concept's option is its own tab beside the others, never an ordinary document.
  const options = artifacts.filter((item) => item.kind === DESIGN_OPTION);
  const design = artifacts.find((item) => item.kind === "design");
  // The design a review screen shows: the newest design option, else the filed design.
  const reviewed = options.at(-1) ?? design;
  const reviewedState =
    reviewed === undefined ? undefined : documentState(reviewed);
  const reviewedContent =
    reviewedState?.status === "ready"
      ? reviewedState.document.content
      : undefined;
  const reviewedFiles = useParsedBundle(reviewedContent);
  let reviewedDesign: ReviewedDesign | null = null;
  if (reviewed !== undefined && reviewedFiles !== null) {
    reviewedDesign = {
      files: reviewedFiles,
      version: reviewed.version,
      approval: reviewApproval(reviewed),
    };
  }
  // Concepts stay to compare until the chosen one is filed as the design, or a new round starts.
  const concepts =
    design !== undefined && !inFlight.some((run) => run.concept !== undefined)
      ? []
      : designConcepts(
          options,
          dispatches.flatMap(({ concept, direction }) =>
            concept === undefined || direction === undefined
              ? []
              : [{ label: concept, direction }],
          ),
          (option) => {
            const state = documentState(option);
            return state?.status === "ready"
              ? state.document.content
              : undefined;
          },
          design,
        );
  // Filed concepts wait on the person's choice on the designer's choose screen.
  const choosable = concepts.some((concept) => concept.chosen) ? [] : concepts;
  // Each filed concept's bundle, parsed once per content string rather than on every render.
  const choosableCount = choosable.length;
  const choosableContentsKey = choosable
    .map((concept) => concept.content)
    .join("\0");
  const choosableFiles = useParsedBundles(choosableCount, choosableContentsKey);
  const choosableConcepts: ChoosableConcept[] = choosable.flatMap(
    (concept, index) => {
      const files = choosableFiles[index];
      const filed = options.find(
        (option) => option.artifactId === concept.option.artifactId,
      );
      if (files === undefined || files === null || filed === undefined)
        return [];
      return [
        {
          label: concept.label,
          direction: concept.direction,
          files,
          version: filed.version,
          approval: reviewApproval(filed),
        },
      ];
    },
  );
  const actFromScreen: ListedHostProps["act"] = async (
    plugin,
    action,
    input,
  ) => {
    try {
      await runPluginAction(projectId, plugin, action, input);
    } catch (cause) {
      return humanFault(cause, wording.questions.answerFault.refused);
    }
    reload();
    void queryClient.invalidateQueries({
      queryKey: keys.projectRoom.of(projectId),
    });
    return undefined;
  };
  const supplies: HostSupplies = {
    design: reviewedDesign,
    designConcepts: choosableConcepts,
    // The last round's answer on the same screen, so the person sees what they asked for before.
    earlierAnswer:
      screenQuestion === undefined
        ? undefined
        : questions
            .flatMap((question) =>
              question.signalName !== screenQuestion.signalName &&
              showsScreen(question) &&
              question.asked.plugin === screenQuestion.asked.plugin &&
              question.asked.action === screenQuestion.asked.action &&
              question.status === "answered" &&
              "output" in question.answer
                ? [question.answer.output]
                : [],
            )
            .at(-1),
    documents,
    reply: { drafted },
    credentials,
    asked: (signalName) =>
      snapshot.plan.asked.find((each) => each.signalName === signalName)?.data,
    act: actFromScreen,
    approve: approveShown,
  };
  const pluginScreens = pluginTabs({
    screens: archived ? [] : snapshot.plan.screens,
    screenOf,
    supplies,
    act: actFromScreen,
  });
  // Each read times its own wake, so a screen counting down is read again as its clock says.
  const { rereadIn } = pluginScreens;
  useEffect(() => {
    if (rereadIn === undefined) return;
    const timer = setTimeout(() => reload(), rereadIn);
    return () => clearTimeout(timer);
  }, [snapshot, rereadIn, reload]);

  return {
    screenOf,
    projectValues,
    supplies,
    act: actFromScreen,
    /** Each plugin's screens with a tab of their own. */
    pluginScreens,
    concepts,
    /** The document opened from the screen waiting in the box, while it still waits; else null. */
    waitsOn,
  };
}
