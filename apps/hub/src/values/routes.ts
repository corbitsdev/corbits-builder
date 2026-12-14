import { type } from "arktype";
import type { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import {
  ProjectValues,
  ProjectValuesWrite,
} from "@corbits-builder/schemas/artifact";
import { actorOf, type AccessEnv } from "../access/index.ts";
import { body, security } from "../http/route-parts.ts";
import { RequestError } from "../http/errors.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { readProjectValues } from "./project-values.ts";
import { saveValues, undeclaredValue, type ValueStores } from "./save.ts";

export function mountValueRoutes(app: Hono<AccessEnv>, stores: ValueStores) {
  const { artifacts, runs } = stores;
  app.post(
    "/:projectId/values",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "saveProjectValues",
      description:
        "Saves project values by name, each checked against its declared type and written to its home. Once a design is filed, a value its plugin keeps in the design's styles becomes that design token, leading any list the token holds, written as design-tweaks writes them. Before that, and for every other value, they go to the project's own store. Returns the saved values read back.",
      security,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: resolver(ProjectValuesWrite) },
        },
      },
      responses: {
        200: {
          description: "Each saved value as now stored",
          content: { "application/json": { schema: resolver(ProjectValues) } },
        },
        400: {
          description:
            "A name that no plugin declares or a value its type refuses",
        },
      },
    }),
    async (c) => {
      const current = actorOf(c);
      const projectId = c.req.param("projectId");
      const input = ProjectValuesWrite(await body(c));
      if (input instanceof type.errors)
        throw new RequestError(400, "invalid_project_values", {
          issues: input,
        });
      await saveValues(
        current,
        projectId,
        input.values,
        CATALOG.values,
        stores,
      );
      const state = await artifacts.projectState(current, projectId);
      return c.json({
        values: readProjectValues(
          Object.keys(input.values),
          state,
          CATALOG.values,
        ),
      });
    },
  );
  app.get(
    "/:projectId/values",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "readProjectValues",
      description:
        "The project values named in keys, comma separated, each read from its home: a value its plugin keeps in the design's styles from the filed design's styles.css once a design is filed, and before that, like every other declared value, from the project's own store. A value the project has none of yet is null, and so is a private one to a caller who may not manage the project.",
      security,
      responses: {
        200: {
          description: "Each named value, or null",
          content: { "application/json": { schema: resolver(ProjectValues) } },
        },
        400: { description: "No keys, or a key that no plugin declares" },
      },
    }),
    async (c) => {
      const keys = c.req.query("keys");
      if (keys === undefined)
        throw new RequestError(400, "project_value_keys_required");
      const names = keys.split(",");
      const unknown = undeclaredValue(names, CATALOG.values);
      if (unknown !== undefined)
        throw new RequestError(400, "unknown_project_value", { key: unknown });
      const current = actorOf(c);
      const projectId = c.req.param("projectId");
      const state = await artifacts.projectState(current, projectId);
      // Only a private value needs to know whether the caller manages the project.
      const manages =
        !names.some((name) => CATALOG.values.get(name)?.private) ||
        (await runs.managesProject(current, projectId));
      return c.json({
        values: readProjectValues(names, state, CATALOG.values, manages),
      });
    },
  );
}
