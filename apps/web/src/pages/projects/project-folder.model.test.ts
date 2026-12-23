import { describe, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EXISTING_CODE_LEAD } from "@corbits-builder/schemas/conversation";
import type { AppFolderInspection } from "@corbits-builder/schemas/project";
import { ApiFailure } from "../../api/types.ts";
import { wording } from "../../config.ts";
import { keys } from "../../queries/keys.ts";
import {
  readFolder,
  startRefusal,
  startRequest,
  useProjectFolder,
  type FolderReading,
  type ProjectPlace,
} from "./project-folder.model.ts";

const PICKED = "/Users/ada/src/shop";

const reading = (
  picked: string | null,
  inspection: Partial<AppFolderInspection> | undefined,
  rest: Partial<FolderReading> = {},
) =>
  readFolder({
    picked,
    inspection:
      inspection === undefined
        ? undefined
        : {
            path: picked ?? "~/Builder",
            git: true,
            project: false,
            files: false,
            isolation: "sandbox",
            ...inspection,
          },
    asProject: true,
    failed: false,
    refused: null,
    ...rest,
  });

describe("what the folder row says", () => {
  test("a new folder is made in the projects folder, whose git is not judged", () => {
    expect(reading(null, { git: false })).toMatchObject({
      label: "New folder in ~/Builder",
      notes: [],
      refusal: null,
      canStart: true,
    });
  });

  test("a picked repository shows its name alone", () => {
    expect(reading(PICKED, {})).toEqual({
      label: "shop",
      notes: [],
      refusal: null,
      offersImport: false,
      offersAnalysis: false,
      canStart: true,
    });
  });

  test("a folder with files and no project file is offered for conversion", () => {
    expect(reading(PICKED, { files: true })).toMatchObject({
      offersAnalysis: true,
      offersImport: false,
    });
    expect(reading(PICKED, { files: true, project: true })).toMatchObject({
      offersAnalysis: false,
      offersImport: true,
    });
  });

  test("a picked folder without git gets the note and can be used", () => {
    const { notes, canStart } = reading(PICKED, { git: false });
    expect(notes).toEqual([wording.projectFolder.noGit]);
    expect(canStart).toBe(true);
  });

  test("a project file in the folder is offered for import", () => {
    expect(reading(PICKED, { project: true })).toMatchObject({
      offersImport: true,
      notes: [],
    });
  });

  test("leaving the project file out says that the folder's documents are replaced", () => {
    expect(
      reading(PICKED, { project: true }, { asProject: false }).notes,
    ).toEqual([wording.projectFolder.asProjectHint]);
  });

  test("a refused folder, picked or the projects folder, can't be started in", () => {
    for (const picked of [PICKED, null]) {
      const { refusal, canStart } = reading(picked, {
        refused: "outside_home",
      });
      expect(refusal).not.toBeNull();
      expect(canStart).toBe(false);
    }
  });

  test("nothing starts in a picked folder before the server has looked at it", () => {
    expect(reading(PICKED, undefined)).toMatchObject({
      refusal: null,
      canStart: false,
    });
    expect(reading(PICKED, undefined, { failed: true }).refusal).not.toBeNull();
  });

  test("a project file the import refused can still be left out", () => {
    expect(
      reading(
        PICKED,
        { project: true },
        {
          refused: {
            message: "No project file.",
            ofFolder: false,
          },
        },
      ),
    ).toMatchObject({
      refusal: "No project file.",
      offersImport: true,
      canStart: false,
    });
  });
});

describe("which request a send makes", () => {
  const send = (
    place: Pick<ProjectPlace, "path" | "asProject"> &
      Partial<Pick<ProjectPlace, "analyze">>,
    hasFiles = false,
    isolation: ProjectPlace["isolation"] = "sandbox",
  ) =>
    startRequest({
      opening: "Sell bread\nto shops",
      hasFiles,
      profile: undefined,
      place: { analyze: false, ...place, isolation },
    });

  test("a new folder goes with its mode alone", () => {
    expect(send({ path: null, asProject: false }, false, "none")).toEqual({
      via: "create",
      payload: {
        problemStatement: "Sell bread\nto shops",
        appFolder: { isolation: "none" },
      },
    });
  });

  test("a picked folder goes without a mode when the person chose none", () => {
    expect(
      startRequest({
        opening: "Sell bread",
        hasFiles: false,
        profile: undefined,
        place: {
          path: PICKED,
          asProject: false,
          analyze: false,
          isolation: undefined,
        },
      }).payload.appFolder,
    ).toEqual({ path: PICKED });
  });

  test("a new folder in the default mode leaves both to the server", () => {
    expect(
      startRequest({
        opening: "Sell bread",
        hasFiles: false,
        profile: undefined,
        place: {
          path: null,
          asProject: false,
          analyze: false,
          isolation: undefined,
        },
      }),
    ).toEqual({ via: "create", payload: { problemStatement: "Sell bread" } });
  });

  test("a project file is imported with the prompt, files or not", () => {
    for (const hasFiles of [false, true])
      expect(send({ path: PICKED, asProject: true }, hasFiles)).toEqual({
        via: "import",
        payload: {
          problemStatement: "Sell bread\nto shops",
          appFolder: { path: PICKED, isolation: "sandbox" },
        },
      });
  });

  test("code to analyze puts Builder's request before the prompt, which names the project alone", () => {
    const place = { path: PICKED, asProject: false, analyze: true };
    expect(send(place).payload).toMatchObject({
      problemStatement: `${EXISTING_CODE_LEAD}\n\nSell bread\nto shops`,
    });
    expect(send(place, true).payload).toEqual({
      nameFrom: "Sell bread\nto shops",
      appFolder: { path: PICKED, isolation: "sandbox" },
    });
  });

  test("waiting files take the prompt with them, so the creation is named from it", () => {
    expect(send({ path: PICKED, asProject: false }, true)).toEqual({
      via: "create",
      payload: {
        nameFrom: "Sell bread\nto shops",
        appFolder: { path: PICKED, isolation: "sandbox" },
      },
    });
  });
});

test("only a failure about the folder is said on its row", () => {
  const failed = (code: string) =>
    startRefusal(
      new ApiFailure(
        { code, message: code, correlationId: "c-1", retryable: false },
        409,
      ),
    );
  expect(failed("overlaps_project")).toEqual({
    message: "overlaps_project",
    ofFolder: true,
  });
  expect(failed("project_file_missing")?.ofFolder).toBe(false);
  expect(failed("model_provider_missing")).toBeNull();
});

test("the saved default mode is shown and not taken for the person's choice", () => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(keys.serverFeatures, {
    collaborators: false,
    singleUser: true,
    appFolder: true,
  });
  queryClient.setQueryData<AppFolderInspection>(
    keys.appFolderInspection(null),
    {
      path: "~/Builder",
      git: false,
      project: false,
      files: false,
      isolation: "none",
    },
  );
  let folder: ReturnType<typeof useProjectFolder> | undefined;
  function Probe() {
    folder = useProjectFolder({
      busy: false,
      idea: "",
      onChanged: () => {},
      onOpen: () => {},
      resumes: () => false,
    });
    return null;
  }
  renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(Probe),
    ),
  );
  expect(folder?.row?.sandbox?.isolation).toBe("none");
  expect(folder?.place.isolation).toBeUndefined();
});
