import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { type } from "arktype";
import type { ShownDocument } from "@corbits-builder/plugin-ui/screen";
import {
  showsScreen,
  type ConversationQuestion,
  type ScreenQuestion,
} from "@corbits-builder/schemas/conversation";
import type { PlanView } from "@corbits-builder/schemas/plan";
import { wording } from "../../../config.ts";
import {
  downloadApprovalPackageZip,
  readArtifact,
  readProjectValues,
  runPluginAction,
} from "../../../api/artifacts.ts";
import { workspaceTenantId } from "../../../api/auth.ts";
import { screenCredentials } from "../../../api/credentials.ts";
import type { ProjectArtifact } from "../../../api/types.ts";
import { humanFault } from "../../../lib/human-fault.ts";
import { keys } from "../../../queries/keys.ts";
import {
  choosableConcepts,
  reviewedDesign,
  reviewedDesigns,
} from "../design/design-concept.ts";
import type {
  HostSupplies,
  ListedHostProps,
} from "../screens/screen-question.tsx";
import { pluginTabs, screenFor } from "../screens/screens.ts";

const DesignOptionOutput = type({ option: "string", "decision?": "string" });

function latestDesignOption(
  questions: readonly ConversationQuestion[],
): string | undefined {
  return questions
    .flatMap((question) => {
      if (question.status !== "answered" || !("output" in question.answer))
        return [];
      const parsed = DesignOptionOutput(question.answer.output);
      if (parsed instanceof type.errors || parsed.decision === "changes")
        return [];
      return [parsed.option];
    })
    .at(-1);
}

const CoveringInput = type({ designs: type({ option: "string" }).array() });

/**
 * The design options the open screen may show. A review that lists its designs takes an answer about
 * those alone, so an option filed while it is open waits for the next review.
 */
function coveredOptions(
  artifacts: readonly ProjectArtifact[],
  screenQuestion: ScreenQuestion | undefined,
): readonly ProjectArtifact[] {
  const options = artifacts.filter(({ kind }) => kind === "design_option");
  const input = CoveringInput(screenQuestion?.asked.input);
  if (input instanceof type.errors) return options;
  const covered = new Set(input.designs.map(({ option }) => option));
  return options.filter(({ artifactId }) => covered.has(artifactId));
}

function earlierScreenAnswer(
  questions: readonly ConversationQuestion[],
  screenQuestion: ScreenQuestion | undefined,
): HostSupplies["earlierAnswer"] {
  if (screenQuestion === undefined) return undefined;
  return questions
    .flatMap((question) =>
      question.questionId !== screenQuestion.questionId &&
      showsScreen(question) &&
      question.asked.plugin === screenQuestion.asked.plugin &&
      question.asked.action === screenQuestion.asked.action &&
      question.status === "answered" &&
      "output" in question.answer
        ? [question.answer.output]
        : [],
    )
    .at(-1);
}

function useDocumentsSupply({
  projectId,
  shownDocuments,
  screenQuestion,
  openDocument,
  onOpenedFromScreen,
}: {
  projectId: string;
  shownDocuments: readonly ShownDocument[];
  screenQuestion: ScreenQuestion | undefined;
  openDocument: (id: string) => void;
  onOpenedFromScreen: (opened: { questionId: string; id: string }) => void;
}): HostSupplies["documents"] {
  // Keep packageZip and file loaders independent of per-render shownDocuments and openDocument
  // identities, so screens caching by loader never re-suspend or refetch on unrelated renders.
  const screenQuestionId = screenQuestion?.questionId;
  const documentIdsKey = shownDocuments
    .map((item) => `${item.kind}\0${item.artifactId}`)
    .join("\n");
  const packageZip = useMemo<HostSupplies["documents"]["packageZip"]>(
    () => (version, options) =>
      downloadApprovalPackageZip(projectId, version, options),
    [projectId],
  );
  const { read, files } = useMemo(() => {
    const ids = new Map<string, string>();
    for (const entry of documentIdsKey.split("\n")) {
      const sep = entry.indexOf("\0");
      if (sep === -1) continue;
      const kind = entry.slice(0, sep);
      if (!ids.has(kind)) ids.set(kind, entry.slice(sep + 1));
    }
    const readFiled = (kind: string, version: number, signal?: AbortSignal) => {
      const artifactId = ids.get(kind);
      if (artifactId === undefined) throw new Error(`No ${kind} is filed.`);
      return readArtifact(projectId, artifactId, version, signal);
    };
    const readDocument: HostSupplies["documents"]["read"] = async (
      kind,
      version,
      signal,
    ) => (await readFiled(kind, version, signal)).content;
    const filesOf: HostSupplies["documents"]["files"] = async (
      kind,
      version,
    ) => {
      const filed = await readFiled(kind, version);
      if (filed.files === undefined)
        throw new Error(`${kind} v${String(version)} is not a folder.`);
      return filed.files;
    };
    return { read: readDocument, files: filesOf };
  }, [projectId, documentIdsKey]);
  return useMemo(
    () => ({
      list: shownDocuments,
      read,
      files,
      packageZip,
      open: (id) => {
        if (screenQuestionId !== undefined)
          onOpenedFromScreen({ questionId: screenQuestionId, id });
        openDocument(id);
      },
    }),
    [
      shownDocuments,
      read,
      files,
      packageZip,
      screenQuestionId,
      openDocument,
      onOpenedFromScreen,
    ],
  );
}

function useScreenRegistry(projectId: string, runTenantId: string | undefined) {
  const workspaceRead = useQuery({
    queryKey: keys.workspaceTenant,
    queryFn: workspaceTenantId,
  });
  const workspace = workspaceRead.data;
  const credentials =
    runTenantId === undefined || workspace === undefined
      ? null
      : screenCredentials({ project: runTenantId, workspace });
  const projectValues = useMemo(
    () => ({
      read: (keys: readonly string[], signal?: AbortSignal) =>
        readProjectValues(projectId, keys, signal),
    }),
    [projectId],
  );
  return { credentials, screenOf: screenFor, projectValues };
}

type ScreenSuppliesArgs = {
  projectId: string;
  archived: boolean;
  runTenantId: string | undefined;
  artifacts: readonly ProjectArtifact[];
  plan: PlanView;
  /** The coordinator's open question, when it shows a screen. */
  screenQuestion: ScreenQuestion | undefined;
  questions: readonly ConversationQuestion[];
  shownDocuments: readonly ShownDocument[];
  openDocument: (id: string) => void;
  /** The person has words in the box. */
  drafted: boolean;
  reload: () => void;
};

async function invokeScreenAction(
  projectId: string,
  reload: () => void,
  plugin: string,
  action: string,
  input: Parameters<ListedHostProps["act"]>[2],
): Promise<string | undefined> {
  try {
    await runPluginAction(projectId, plugin, action, input);
  } catch (cause) {
    return humanFault(cause, wording.questions.answerFault.refused);
  }
  reload();
  return undefined;
}

export function useScreenSupplies(args: ScreenSuppliesArgs) {
  const {
    projectId,
    archived,
    runTenantId,
    artifacts,
    plan,
    screenQuestion,
    questions,
    shownDocuments,
    openDocument,
    drafted,
    reload,
  } = args;
  const { credentials, screenOf, projectValues } = useScreenRegistry(
    projectId,
    runTenantId,
  );
  const [openedFromScreen, setOpenedFromScreen] = useState<{
    questionId: string;
    id: string;
  } | null>(null);
  const documents = useDocumentsSupply({
    projectId,
    shownDocuments,
    screenQuestion,
    openDocument,
    onOpenedFromScreen: setOpenedFromScreen,
  });
  const waitsOn =
    openedFromScreen !== null &&
    screenQuestion?.questionId === openedFromScreen.questionId
      ? openedFromScreen.id
      : null;
  const actFromScreen: ListedHostProps["act"] = (plugin, action, input) =>
    invokeScreenAction(projectId, reload, plugin, action, input);
  const supplies: HostSupplies = {
    project: projectId,
    design: reviewedDesign(artifacts, latestDesignOption(questions)),
    designs: reviewedDesigns(
      coveredOptions(artifacts, screenQuestion),
      latestDesignOption(questions),
    ),
    designConcepts: choosableConcepts(artifacts),
    earlierAnswer: earlierScreenAnswer(questions, screenQuestion),
    documents,
    reply: { drafted },
    credentials,
    asked: (questionId) =>
      plan.asked.find((each) => each.questionId === questionId)?.data,
    act: actFromScreen,
  };
  const pluginScreens = pluginTabs({
    screens: archived ? [] : plan.screens,
    screenOf,
    supplies,
    act: actFromScreen,
  });
  const { rereadIn } = pluginScreens;
  useEffect(() => {
    if (rereadIn === undefined) return;
    const timer = setTimeout(() => reload(), rereadIn);
    return () => clearTimeout(timer);
  }, [plan, rereadIn, reload]);

  return {
    screenOf,
    projectValues,
    supplies,
    act: actFromScreen,
    pluginScreens,
    waitsOn,
  };
}
