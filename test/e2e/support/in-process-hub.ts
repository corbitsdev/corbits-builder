import { randomBytes, randomUUID } from "node:crypto";
import { type } from "arktype";
import { sql } from "drizzle-orm";
import { createProductApiClient } from "@corbits-builder/client";
import {
  HUB_AUTHOR,
  projectAppRepository,
} from "@corbits-builder/hub/projects/app-repository";
import { CATALOG } from "@corbits-builder/hub/plugins/catalog";
import { runEnded } from "@corbits-builder/run-control";
import { bootHub, signUpPerson, type HubTesting } from "./hub.ts";
import { COORDINATOR_REF, specialistRef, untilRun } from "./runs.ts";

const origin = "http://127.0.0.1:1";
export const TenantId = type({ id: "string" });
const ProjectRow = type({ id: "string" });
const encoder = new TextEncoder();

/** A person in a project's tenant: the tenant, and who they are. */
export type Person = { readonly tenantId: string; readonly userId: string };

/** The plugin, agent and action that start a run of the role, and the slot the role holds. */
function playing(role: string) {
  for (const [agent, declared] of CATALOG.agents) {
    if (declared.role.name !== role) continue;
    const action = CATALOG.actions.find(
      (each) => each.kind === "workflow" && each.agent === agent,
    );
    if (!action) throw new Error(`no installed action starts ${agent}`);
    return {
      plugin: action.plugin,
      agent,
      action: action.action,
      slot: declared.role.slot ?? role,
    };
  }
  throw new Error(`no installed agent plays ${role}`);
}

/**
 * The real hub in process, never served and its worker not started unless a test starts it, so the
 * runs a test seeds stay as seeded, with a signed-up person who calls it. `settings` adds to or overrides the hub's
 * environment.
 */
export async function startInProcessHub(
  settings: Record<string, string> = {},
  testing?: HubTesting,
) {
  const hub = await bootHub(
    {
      NODE_ENV: "test",
      HOST: "127.0.0.1",
      // Never bound: requests go straight to the app.
      PORT: "1",
      BETTER_AUTH_BASE_URL: origin,
      BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
      SERVER_PROVIDER_KEYS: "false",
      ...settings,
    },
    testing,
  );
  const { db, dataDir, current } = hub;
  const { app, services } = current();
  const { cookie, userId } = hub.person;
  const client = createProductApiClient({
    baseUrl: origin,
    headers: { cookie, origin },
    fetch: async (request) => app.fetch(request),
  });

  // The response, or the error naming its status and body; the person's session unless the
  // credentials say otherwise.
  async function call(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    body?: object,
    credentials: Record<string, string> = { cookie },
  ) {
    const init: RequestInit = {
      method,
      headers: { origin, "content-type": "application/json", ...credentials },
    };
    if (body) init.body = JSON.stringify(body);
    const response = await app.fetch(new Request(`${origin}${path}`, init));
    if (!response.ok)
      throw new Error(
        `HTTP ${String(response.status)}: ${await response.text()}`,
      );
    return response;
  }

  const projectOf = async (person: Person) => {
    const [row] = ProjectRow.array().assert(
      await db.execute(
        sql`select id from project where tenant_id = ${person.tenantId}`,
      ),
    );
    if (!row) throw new Error(`tenant ${person.tenantId} holds no project`);
    return row.id;
  };

  // The project's app repository's main, committed as the hub commits a run's saved work.
  async function commitApp(projectId: string, files: Record<string, string>) {
    const repository = await projectAppRepository(dataDir, projectId);
    const main = await repository.read();
    const tree = new Map(main?.files ?? []);
    for (const [path, text] of Object.entries(files))
      tree.set(path, encoder.encode(text));
    await repository.commit(tree, "Edit", HUB_AUTHOR);
  }

  // A run of the director in the project, started by the person: ended or, with running, still
  // where Core put it, since no worker takes it.
  async function startRun(
    person: Person,
    ref: string,
    running: boolean,
    content: string,
    runId?: string,
  ) {
    const actor = await services.access.actorFor(
      person.userId,
      person.tenantId,
    );
    const id = await services.runs.start(actor, {
      ref,
      labels: actor.scope,
      content,
      ...(runId === undefined ? {} : { runId }),
    });
    if (running) return id;
    // No worker serves the run, so Core ends it itself once the cancel has waited out its bound
    // for one (about five seconds), when a later cancel looks at it again.
    const projectId = actor.scope["project"];
    if (projectId === undefined)
      throw new Error(`tenant ${person.tenantId} is not a project's`);
    await services.runs.cancel(actor, id, "stopped");
    await untilRun(
      services.runs,
      projectId,
      id,
      "the cancel to end the run",
      async (record) => {
        if (runEnded(record.status)) return record;
        await services.runs.cancel(actor, id, "stopped");
        return undefined;
      },
      20_000,
    );
    return id;
  }

  return {
    dataDir,
    db,
    userId,
    client,
    // The hub's services: its RunControl, access, coordinators and delegation.
    services,
    // The hub's features over its services, as a run's tools call them.
    features: () => current().features,
    call,
    json: async <T>(response: Promise<Response>) =>
      (await (await response).json()) as T,

    // A project in its own tenant under the workspace (a new one when none is named), created
    // through the hub as the person creates one; the person owns it. The hub has no model
    // provider, so the create is answered with the refusal that asks for one, and the project kept.
    async seedProject(title: string, workspace?: string) {
      const projectId = `p-${randomUUID().replaceAll("-", "")}`;
      const parentId =
        workspace ??
        (await client.createWorkspace({ name: `ws-${projectId}` })).id;
      const created = await app.fetch(
        new Request(
          `${origin}/api/tenants/${parentId}/projects/${projectId}/mutations`,
          {
            method: "POST",
            headers: { origin, cookie, "content-type": "application/json" },
            body: JSON.stringify({
              mutationId: `mut-create-${projectId}`,
              idempotencyKey: `idem-create-${projectId}`,
              command: "create_project",
              payload: { title },
            }),
          },
        ),
      );
      const body = await created.text();
      if (!created.ok && !body.includes('"code":"model_provider_missing"'))
        throw new Error(`HTTP ${String(created.status)}: ${body}`);
      const { tenantId } = await client.project(parentId, projectId);
      return {
        projectId,
        person: { tenantId, userId } satisfies Person,
        path: `/api/tenants/${tenantId}/projects/${projectId}`,
        workspace: parentId,
      };
    },

    // Another person in the project's tenant, holding only the project grants named, and the
    // credentials that call as them.
    async seedMember(
      person: Pick<Person, "tenantId">,
      projectId: string,
      actions: readonly ("read" | "manage")[],
    ) {
      const member = await signUpPerson(
        (request) => app.fetch(request),
        origin,
        `e2e-member-${randomUUID()}@example.invalid`,
        randomBytes(16).toString("hex"),
        "In-process e2e member",
      );
      const roleId = `role_${randomUUID().replaceAll("-", "")}`;
      const membershipId = `membership_${randomUUID().replaceAll("-", "")}`;
      await db.execute(
        sql`insert into role (id, tenant_id, name, is_system) values (${roleId}, ${person.tenantId}, ${roleId}, false)`,
      );
      for (const action of actions)
        await db.execute(
          sql`insert into role_grant (id, role_id, resource, action, effect) values (${randomUUID()}, ${roleId}, ${`project:${projectId}`}, ${action}, 'allow')`,
        );
      await db.execute(
        sql`insert into membership (id, tenant_id, user_id, status) values (${membershipId}, ${person.tenantId}, ${member.userId}, 'active')`,
      );
      await db.execute(
        sql`insert into membership_role (membership_id, role_id) values (${membershipId}, ${roleId})`,
      );
      return { cookie: member.cookie, userId: member.userId };
    },

    // The project's saved app holding these files, at the project path a route names.
    async seedApp(path: string, files: Record<string, string>) {
      const [, , , tenantId, , projectId] = path.split("/");
      if (!tenantId || !projectId) throw new Error(`${path} names no project`);
      await commitApp(projectId, files);
      // Filed as the person's import files it, which is what makes the app count as filed.
      await current().features.artifacts.write(
        { kind: "person", id: userId, tenantId },
        projectId,
        {
          kind: "app",
          title: "App",
          content: JSON.stringify({ files }),
        },
      );
    },

    // The project's app repository, created as the hub creates it for a run's first save.
    seedAppRepository: (projectId: string) =>
      projectAppRepository(dataDir, projectId),

    // A run's save of these files to the project's app repository's main.
    pushApp: commitApp,

    // A run of the role in the person's project: the coordinator's director, or the agent of an
    // installed plugin that plays the role, admitted under the project's coordinator as execute
    // admits one. Ended (cancelled "stopped") or, with running, still deployed, since no worker runs.
    async seedRun(person: Person, role: string, running = false) {
      const projectId = await projectOf(person);
      if (role === "coordinator") {
        const id = await startRun(
          person,
          COORDINATOR_REF,
          running,
          "Seeded coordinator",
        );
        return { id, ref: COORDINATOR_REF, workspace: undefined };
      }
      const { plugin, agent, action, slot } = playing(role);
      const ref = specialistRef(plugin, agent);
      const id = `r-${randomUUID().replaceAll("-", "")}`;
      const parent = await services.coordinators.active(projectId);
      if (!parent) throw new Error(`${projectId} holds no coordinator`);
      await db.execute(
        sql`insert into run_action (run_id, project_id, parent_run_id, plugin, action, agent, role, slot) values (${id}, ${projectId}, ${parent.runId}, ${plugin}, ${action}, ${agent}, ${role}, ${slot})`,
      );
      await startRun(person, ref, running, `Seeded ${role}`, id);
      return {
        id,
        ref,
        workspace: services.workspaces.directoryOf(projectId, slot),
      };
    },

    // The project's coordinator run, started by the person under the run id the project holds open
    // for it, as the person's first message starts it.
    async seedCoordinator(project: { projectId: string; person: Person }) {
      const open = await services.coordinators.active(project.projectId);
      if (!open) throw new Error(`${project.projectId} holds no coordinator`);
      const runId = await startRun(
        project.person,
        COORDINATOR_REF,
        true,
        "Seeded coordinator",
        open.runId,
      );
      return { runId };
    },

    // Starts the hub's embedded worker, which from then on takes the runs it serves.
    startWorker: () => current().start(),

    close: hub.close,
  };
}

export type InProcessHub = Awaited<ReturnType<typeof startInProcessHub>>;
