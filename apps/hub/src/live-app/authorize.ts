import type { LiveAppScope } from "./proxy.ts";

/**
 * Lets a request through to a project's app only when its sender is signed in to Builder and may
 * read the project, as the hub would show it to them.
 */
export function authorizeLiveApp(options: {
  /** The signed-in person the request's session or bearer names, if any. */
  personOf(request: Request): Promise<string | undefined>;
  authorizeProject(
    userId: string,
    projectId: string,
    action: "read",
  ): Promise<boolean>;
}): (request: Request, scope: LiveAppScope) => Promise<boolean> {
  return async (request, scope) => {
    const person = await options.personOf(request);
    if (person === undefined) return false;
    return options.authorizeProject(person, scope.projectId, "read");
  };
}
