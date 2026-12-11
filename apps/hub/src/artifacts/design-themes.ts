import type { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import { and, eq } from "drizzle-orm";
import type { TenantEnv } from "@intx/hub-api";
import type { DB } from "@intx/db";
import { principal } from "@intx/db/schema";
import {
  DesignDraft,
  DesignThemeList,
} from "@corbits-builder/schemas/artifact";
import { readTokenSet } from "@corbits-builder/schemas/theme-tokens";
import { CATALOG } from "../plugins/catalog.ts";
import { security } from "../http/route-parts.ts";
import { designConcept } from "../db/schema.ts";
import { actorOf, authorizeProject } from "../projects/authorization.ts";
import { ProjectError } from "../projects/errors.ts";
import type { Actor } from "../lib/actor.ts";
import { projectValueStore, readStoredValues } from "../values/store.ts";
import { DESIGN_STYLES, seedTokenSet } from "./design-tweaks.ts";

// The looks that are themes themselves, in the order the plugin lists them, each with its sample
// design; none when no installed plugin drafts designs.
const DESIGN = CATALOG.design;
const THEMES = DESIGN
  ? DESIGN.looks.flatMap((look) => {
      const files = DESIGN.themes.get(look.id);
      return files === undefined ? [] : [{ ...look, files }];
    })
  : [];
const WORKSPACE_DESIGN = ".builder/";

function starterDesign(starter: Readonly<Record<string, string>>) {
  const files: Record<string, string> = {};
  for (const [path, text] of Object.entries(starter))
    if (path.startsWith(WORKSPACE_DESIGN))
      files[path.slice(WORKSPACE_DESIGN.length)] = text;
  return files;
}

// A set of design tokens in use gives the design its whole look, so no theme's files go under it,
// whatever the concept's label shares with a theme's.
function usesTokenSet(values: Readonly<Record<string, unknown>>) {
  const names = DESIGN?.tokens;
  if (names === undefined) return false;
  return (
    "look" in readTokenSet({ sets: values[names.sets], use: values[names.use] })
  );
}

function startingDesign(
  label: string,
  values: Readonly<Record<string, unknown>>,
) {
  if (DESIGN === undefined) return undefined;
  const starter = starterDesign(DESIGN.starter);
  if (usesTokenSet(values)) return starter;
  const theme = DESIGN.themeOf(label);
  const files = theme && DESIGN.themes.get(theme.id);
  if (files) return files;
  return starter;
}

export function mountDesignThemeRoutes(app: Hono<TenantEnv>, db: DB["db"]) {
  const readable = (actor: Actor, projectId: string) =>
    authorizeProject(db, actor, projectId, "read");

  app.get(
    "/:projectId/design-themes",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "listDesignThemes",
      description:
        "The prebuilt design themes a person can preview and pick before any design exists, each a catalog design concept with a sample design of its own. Picking one is a message to the coordinator; nothing here records a choice.",
      security,
      responses: {
        200: {
          description: "Themes in catalog order",
          content: {
            "application/json": { schema: resolver(DesignThemeList) },
          },
        },
      },
    }),
    async (c) => {
      await readable(actorOf(c), c.req.param("projectId"));
      return c.json({
        themes: THEMES.map(({ id, label, direction }) => ({
          id,
          label,
          direction,
        })),
      });
    },
  );

  app.get(
    "/:projectId/design-themes/run",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "readRunDesignTheme",
      description:
        "The sample design the calling design run's workspace starts from: the design starter when the project has a set of design tokens in use, else the theme its design concept names, else the starter, with the project's set of design tokens in use written into its stylesheet.",
      security,
      responses: {
        200: {
          description: "The design bundle: DESIGN.md and designs/",
          content: { "application/json": { schema: resolver(DesignDraft) } },
        },
        404: {
          description:
            "The caller is not a design run with a concept, or no installed plugin drafts designs",
        },
      },
    }),
    async (c) => {
      const actor = actorOf(c);
      const projectId = c.req.param("projectId");
      await readable(actor, projectId);
      const [run] = await db
        .select({ label: designConcept.label })
        .from(principal)
        .innerJoin(designConcept, eq(designConcept.runId, principal.refId))
        .where(
          and(
            eq(principal.id, actor.principalId),
            eq(designConcept.tenantId, actor.tenantId),
          ),
        );
      if (!run) throw new ProjectError(404, "design_theme_not_found");
      const values = await readStoredValues(
        projectValueStore(db, actor.tenantId, projectId),
      );
      const files = startingDesign(run.label, values);
      if (!files) throw new ProjectError(404, "design_theme_not_found");
      const styles = files[DESIGN_STYLES];
      const tokens = DESIGN?.tokens;
      if (styles === undefined || tokens === undefined)
        return c.json({ files });
      return c.json({
        files: {
          ...files,
          [DESIGN_STYLES]: seedTokenSet(styles, values, tokens),
        },
      });
    },
  );

  app.get(
    "/:projectId/design-themes/:themeId",
    describeRoute({
      tags: ["Artifacts"],
      operationId: "readDesignTheme",
      description:
        "One design theme's sample design, to preview and tweak before picking it.",
      security,
      responses: {
        200: {
          description: "The theme's design bundle: DESIGN.md and designs/",
          content: { "application/json": { schema: resolver(DesignDraft) } },
        },
        404: { description: "No theme has this id" },
      },
    }),
    async (c) => {
      await readable(actorOf(c), c.req.param("projectId"));
      const themeId = c.req.param("themeId");
      const files = THEMES.find(({ id }) => id === themeId)?.files;
      if (!files) throw new ProjectError(404, "design_theme_not_found");
      return c.json({ files });
    },
  );
}
