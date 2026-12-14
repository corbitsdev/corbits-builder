/** Who did something, as Builder records it: a person, a run, or the hub itself. */
export type ActorRef = {
  readonly kind: "person" | "run" | "host";
  readonly id: string;
};

/** A caller of a hub service, in the tenant its route or run resolved. */
export type Actor = ActorRef & { readonly tenantId: string };

/** The signed-in person a route serves, in the tenant its path names: a person's Actor. */
export type Caller = Omit<Actor, "kind">;

/** The principal Core records for what the hub does on no one's behalf. */
export const HOST_PRINCIPAL = "host";

/** `person:<id>`, `run:<id>` or `host`: an actor as one text column holds it. */
export const actorKey = (actor: ActorRef): string =>
  actor.kind === "host" ? "host" : `${actor.kind}:${actor.id}`;
