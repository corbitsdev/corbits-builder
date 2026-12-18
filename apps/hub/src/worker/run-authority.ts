// What a run may do in its project. A run is not a principal: the hub decides each call from the
// role's manifest declaration and the run's run_action row, the action it was started for.
import type { RunRef } from "@corbits-builder/agent-runtime";
import type { Role } from "@corbits-builder/plugin";
import type { WorkflowAction } from "@corbits-builder/plugin-host/plugins";
import {
  actionNotInstalled,
  credentialNotProvisioned,
  folderNotWritable,
  kindNotFiled,
  notReadValue,
  notWrittenValue,
} from "../config/tools.ts";
import { isWorkflowAction, projectCatalog } from "../plugins/catalog.ts";
import { RequestError } from "../http/errors.ts";
import type { HubServices, RunAction } from "../services.ts";
import { projectOf } from "../runs/labels.ts";
import type { HostPorts, RunScope } from "./tools/ports.ts";

/** The run's project from the labels every run carries, and the Actor its calls act as. */
export function scopeOf(
  access: Pick<HubServices["access"], "actorForRun">,
  run: RunRef,
): RunScope {
  return {
    run,
    actor: access.actorForRun(run),
    projectId: projectOf(run),
  };
}

export type RunAuthority = {
  readonly scope: RunScope;
  /** The role as its plugin declares it; undefined for the coordinator. */
  readonly role: Role | undefined;
  /** The run's row; undefined for the coordinator, which no action starts. */
  readonly row: RunAction | undefined;
  /** The installed action the row names, as the project's catalog has it; undefined once uninstalled. */
  readonly action: WorkflowAction | undefined;
};

export async function runAuthority(
  deps: {
    readonly delegation: Pick<HubServices["delegation"], "actionOf">;
    readonly values: Pick<HostPorts["values"], "selections">;
  },
  scope: RunScope,
  role: Role | undefined,
): Promise<RunAuthority> {
  const row = await deps.delegation.actionOf(scope.run.runId);
  if (row === undefined) return { scope, role, row, action: undefined };
  const catalog = await projectCatalog((names) =>
    deps.values.selections(scope, names),
  );
  const action = catalog.actions
    .filter(isWorkflowAction)
    .find(
      ({ plugin, action }) => plugin === row.plugin && action === row.action,
    );
  return { scope, role, row, action };
}

// The action a run was started for, named as the model reads it; refused once it is uninstalled.
function installed(authority: RunAuthority) {
  const { row, action } = authority;
  if (row === undefined)
    throw new RequestError(403, "run_action_not_installed", {
      hint: actionNotInstalled("The coordinator"),
    });
  const name = `${row.plugin} ${row.action}`;
  if (action === undefined)
    throw new RequestError(403, "run_action_not_installed", {
      hint: actionNotInstalled(name),
    });
  return { name, action };
}

/** Refuses a value the run's action does not read. */
export function assertReads(authority: RunAuthority, names: readonly string[]) {
  const { name, action } = installed(authority);
  const reads = action.builder.reads ?? [];
  const refused = names.filter((each) => !reads.includes(each));
  if (refused.length > 0)
    throw new RequestError(403, "run_value_not_read", {
      issues: refused.map((path) => ({ path, message: notReadValue(name) })),
    });
}

/** Refuses a value the run's action does not write, naming those it does as they are spelled. */
export function assertWrites(
  authority: RunAuthority,
  names: readonly string[],
) {
  const { name, action } = installed(authority);
  const { writes } = action.builder;
  const refused = names.filter((each) => !writes.includes(each));
  if (refused.length > 0)
    throw new RequestError(403, "run_value_not_written", {
      issues: refused.map((path) => ({
        path,
        message: notWrittenValue(path, name, writes),
      })),
    });
}

/** The one folder of the saved app the run's action writes to. */
export function writableFolder(authority: RunAuthority): string {
  const { name, action } = installed(authority);
  const folder = action.builder.writesToFolder;
  if (folder === undefined)
    throw new RequestError(403, "folder_not_writable", {
      hint: folderNotWritable(name),
    });
  return folder;
}

/** Refuses a credential the run's action does not provision; answers the plugin that owns its key. */
export function provisioningPlugin(
  authority: RunAuthority,
  credential: string,
): string {
  const { name, action } = installed(authority);
  if (!(action.builder.provisions ?? []).includes(credential))
    throw new RequestError(403, "run_credential_not_provisioned", {
      hint: credentialNotProvisioned(name, credential),
    });
  return action.plugin;
}

/**
 * Refuses a document kind the run's role does not file: the kind its role files, a design option
 * for a role that designs, or any kind for one that files documents.
 */
export function assertFiles(authority: RunAuthority, kind: string) {
  const { role } = authority;
  if (
    role !== undefined &&
    (role.filesDocuments === true ||
      role.files === kind ||
      (role.designs === true && kind === "design_option"))
  )
    return;
  throw new RequestError(403, "artifact_kind_not_filed", {
    hint: kindNotFiled(role?.label ?? "coordinator", kind),
  });
}
