export type WaitingScreenSource = {
  plugin: string;
  action: string;
  title: string;
};

/** What the room knows that might wait on the person. */
export type WaitingRoom = {
  /**
   * The coordinator's open question; one drawn by a plugin's screen names it. The coordinator asks
   * one at a time, so there is at most one.
   */
  question: {
    signalName: string;
    screen: WaitingScreenSource | null;
  } | null;
  /** The screens plugins show of their own accord, in the order the server lists them. */
  screens: readonly WaitingScreenSource[];
};

export type Waiting =
  | { kind: "question"; key: string; signalName: string }
  | ({ kind: "screen"; key: string } & (
      | { from: "question"; signalName: string }
      | { from: "plugin" }
    ) &
      WaitingScreenSource);

export type WaitingScreen = Extract<Waiting, { kind: "screen" }>;

/** Everything that waits on the person, in the order they meet it. */
export function waitingOn({ question, screens }: WaitingRoom): Waiting[] {
  // The screen that answers the coordinator holds its turn, so it comes before a plugin's own.
  const asked: Waiting[] =
    question === null
      ? []
      : question.screen === null
        ? [
            {
              kind: "question",
              key: `question:${question.signalName}`,
              signalName: question.signalName,
            },
          ]
        : [
            {
              kind: "screen",
              key: `screen:${question.signalName}`,
              from: "question",
              signalName: question.signalName,
              ...question.screen,
            },
          ];
  return [
    ...asked,
    ...screens.map(
      (screen): Waiting => ({
        kind: "screen",
        key: `screen:${screen.plugin} ${screen.action}`,
        from: "plugin",
        ...screen,
      }),
    ),
  ];
}

/** The plugin space's screens, the one it shows first. */
export function spaceScreens(waiting: readonly Waiting[]): WaitingScreen[] {
  return waiting.filter(
    (item): item is WaitingScreen => item.kind === "screen",
  );
}
