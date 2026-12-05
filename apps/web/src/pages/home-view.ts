/** Home view: its composer's create gate. */

/** Any idea starts a project; only an empty box does not. */
export function canStartProject(problem: string): boolean {
  return problem.trim().length > 0;
}
