// The labels the hub starts every run with, children included: the project it works for and the
// workspace (the project's tenant) it belongs to. A run without them is not one the hub started.

type Labelled = {
  readonly runId: string;
  readonly labels: Readonly<Record<string, string>>;
};

function label(run: Labelled, name: string): string {
  const value = run.labels[name];
  if (value === undefined || value === "")
    throw new Error(`run ${run.runId} carries no ${name} label`);
  return value;
}

/** The project a run works for. */
export const projectOf = (run: Labelled): string => label(run, "project");

/** The workspace a run belongs to: its project's tenant. */
export const workspaceOf = (run: Labelled): string => label(run, "workspace");
