export const LIVE_TAB = "live-app";

/** The app's live user manual preview, shown only before a user_manual artifact is filed. */
export const MANUAL_TAB = "user-manual";

/** The filed user manual document tab. */
export const USER_MANUAL_TAB = "user_manual";

export type FollowDocument = {
  readonly id: string;
  readonly title: string;
  readonly filed: boolean;
};

export function followDeliverableId(
  documents: readonly FollowDocument[],
  focus: {
    /** The document whose newest version was filed while the room was open. */
    readonly filedDeliverableId?: string | null;
    readonly liveText?: string;
    readonly working?: boolean;
  },
): string | null {
  const id = focus.filedDeliverableId;
  if (
    id !== undefined &&
    id !== null &&
    documents.some((item) => item.id === id)
  )
    return id;
  const live = focus.working === true ? (focus.liveText ?? "") : "";
  const haystack = live.toLowerCase();
  if (haystack.length > 0) {
    const mentioned = [...documents]
      .reverse()
      .find(
        (item) =>
          item.title.trim().length >= 3 &&
          haystack.includes(item.title.toLowerCase()),
      );
    if (mentioned !== undefined) return mentioned.id;
  }
  return (
    [...documents].reverse().find((item) => item.filed)?.id ??
    documents[0]?.id ??
    null
  );
}

export type DocumentChoice = {
  readonly id: string;
  /** How many versions had been filed when the person chose. */
  readonly filedCount: number;
};

/** The tab to render. The person's choice wins until a version is filed after it. */
export function shownDeliverableId(input: {
  readonly choice: DocumentChoice | null;
  readonly filedCount: number;
  readonly followId: string | null;
}): string | null {
  const { choice } = input;
  if (choice !== null && choice.filedCount === input.filedCount)
    return choice.id;
  return input.followId;
}
