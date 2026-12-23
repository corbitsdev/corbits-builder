import { fileSize, forCount, megabytes, productName } from "./shared.ts";

const ATTACH_FAULTS: Record<string, string> = {
  material_type_not_accepted: "That file type is not supported yet.",
  disallowed_mime_type: "That file type is not supported yet.",
  material_missing: "Pick a file to attach.",
  invalid_form: "Those files could not be read. Try attaching them again.",
  too_many_attachments: "That is too many files for one message.",
  oversize_attachment: "One of those files is too large.",
  oversize_total: "Those files are too large together.",
  invalid_attachment_name:
    "One of those file names cannot be used. Rename it and try again.",
  coordinator_not_running:
    "Still starting up—wait a moment, then attach your files again.",
  artifact_write_refused:
    "Those files could not be attached. Check the supported file types and size limit, try again, or report this issue.",
};

export const workspaceWording = {
  conversation: {
    label: "Conversation",
    of: (title: string) => `Conversation for ${title}`,
    project: "Project conversation",
    empty: "Nothing in the conversation yet",
    emptyLead:
      "Replies show here, and each saved document opens from where it was saved.",
    startingCoordinator: "Starting Builder…",
    enableAiFirst: "Enable AI to start the conversation",
    dropFiles: "Drop files to attach them",
    noCoordinator: "Builder is not running for this project.",
    closeOverlay: "Close",
    scrollToLatest: "Scroll to bottom",
    closeDesign: "Close design",
    closeOverlayHint: (label: string) => `${label} (Esc)`,
    tabStatus: (tab: string, status: string) => {
      if (status === tab) return tab;
      return `${tab}: ${status}`;
    },
    openTab: (tab: string) => `Open the ${tab} page`,
    plan: {
      notChanged: "That step could not be changed.",
    },
  },
  composer: {
    change: "What needs to change…",
    fix: "What needs fixing…",
    making: "What are you making…",
    reply: "What do you want to say…",
  },
  promptBox: {
    pill: {
      open: "Open",
      seeChanges: "See what changed",
    },
    status: {
      sending: "Sending your message",
      thinking: "Thinking…",
      andMore: (doing: string, more: number) =>
        `${doing} and ${String(more)} more`,
      stopped: (what: string) => `${what} stopped`,
      tryAgain: "Try again",
      tryAgainMessage: "That did not finish. Please try again.",
      ready: (title: string, version: number) => {
        if (version > 1) return `${title} version ${String(version)} is ready`;
        return `${title} is ready`;
      },
      appRunning: "The app is running",
      appFailed: "The app did not start",
      open: "Open",
    },
    waiting: {
      step: (title: string) => `Go ahead with “${title}”?`,
      stepDetail:
        "Paused for your approval because you set this step to pause before starting.",
      goAhead: "Yes, go ahead",
      screen: (title: string) => `${title} is waiting for you`,
      openScreen: "Open",
      makeChanges: "Make changes",
      stepPlaceholder: "Or say what to do instead…",
    },
    comments: (count: number) =>
      forCount(count, "1 comment", `${String(count)} comments`),
    commentsPlaceholder: "Add to your comments…",
    message: "Message",
    showComments: (count: number) =>
      forCount(count, "Show the comment", `Show the ${String(count)} comments`),
    removeComments: (count: number) =>
      forCount(
        count,
        "Remove the comment",
        `Remove the ${String(count)} comments`,
      ),
    commentsRemoved: (count: number) =>
      forCount(count, "Comment removed", `${String(count)} comments removed`),
    undoRemove: "Undo",
    removePick: (label: string) => `Remove “${label}”`,
    suggestedReplies: "Suggested replies",
    notificationOffer: {
      browser: {
        words: (whenDone: boolean) =>
          `Should ${productName} tell you when it needs you${whenDone ? " or is done" : ""}?`,
        accept: "Notify me",
      },
      // The Mac app notifies from the start, so this states it rather than asks.
      mac: {
        words: (whenDone: boolean) =>
          `${productName} tells you when it needs you${whenDone ? " or is done" : ""}. Allow it now, so macOS does not ask while you are away.`,
        accept: "Allow",
      },
      decline: "Not now",
    },
    commentsAfterQuestion:
      "Answer the question first, then send your comments.",
    commentsAfterApproval:
      "Decide the approval first, then send your comments.",
    handle: {
      label: "Show the chat",
      hint: "Drag up or press to show the chat",
    },
    chat: {
      title: "Chat",
      fullScreen: "Full screen",
      putBack: "Put the chat back",
    },
  },
  speaker: {
    coordinator: "Builder",
    you: "You",
  },
  activity: {
    notRead: "What is happening could not be read.",
    thinkingNow: "Thinking…",
    runningFor: (total: number) => {
      const hours = Math.floor(total / 3600);
      const minutes = Math.floor(total / 60) % 60;
      const seconds = total % 60;
      const two = (count: number) => String(count).padStart(2, "0");
      const say = (count: number, unit: string) =>
        `${String(count)} ${unit}${forCount(count, "", "s")}`;
      if (hours > 0)
        return {
          parts: [
            { figure: String(hours), unit: "h" },
            { figure: two(minutes), unit: "m" },
          ],
          spoken: `${say(hours, "hour")} ${say(minutes, "minute")}`,
        };
      if (minutes > 0)
        return {
          parts: [
            { figure: String(minutes), unit: "m" },
            { figure: two(seconds), unit: "s" },
          ],
          spoken: `${say(minutes, "minute")} ${say(seconds, "second")}`,
        };
      return {
        parts: [{ figure: String(seconds), unit: "s" }],
        spoken: say(seconds, "second"),
      };
    },
  },
  design: {
    frameTitle: "Design",
  },
  attach: {
    add: "Attach files",
    size: fileSize,
    tooMany: (max: number) =>
      `You can attach up to ${String(max)} files at a time.`,
    tooLarge: (name: string, bytes: number) =>
      `${name} is too large. Each file can be up to ${megabytes(bytes)}.`,
    tooLargeTotal: (bytes: number) =>
      `These files are too large together. They can add up to ${megabytes(bytes)}.`,
    duplicate: (name: string) => `${name} is already attached.`,
    notSent:
      "Those files could not be attached. Check the supported file types and size limit, try again, or report this issue.",
    open: (name: string) => `Download ${name}`,
    // What an answer says when files are sent with no words.
    alone: "See the attached files.",
    fault: ATTACH_FAULTS,
  },
  projectImported: "Project imported",
  approval: {
    notRead: "Open decisions could not be read.",
    decidedNotRead: "Decided approvals could not be read.",
    settledUnnamed: "the request",
    approved: (line: string) => `Approved · ${line}`,
  },
  comments: {
    field: "Comment",
    placeholder: "Add a comment…",
    save: "Save comment",
    edit: "Edit comment",
    remove: "Delete comment",
    saveFailed:
      "Could not save your changes just now—your draft is still intact. Try again, or report this issue if it keeps happening.",
    quote: (title: string, version: number, quote: string) =>
      `On "${title}" v${String(version)}:\n\n> ${quote}\n\n`,
  },
  documentBar: "Document controls",
  documentViewer: {
    contentsLabel: "Sections of this document",
    contentsToggle: "Contents",
    file: "Document file",
    commented: "Has comments",
    filedOn: (filedAt: string) =>
      new Date(filedAt).toLocaleDateString("en-US", {
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    writing: (version: number) => `Writing · Version ${String(version)}`,
    asBuilt: "As built",
    stopped: "Writing stopped here",
    page: (current: number, total: number) =>
      `Page ${String(current)} of ${String(total)}`,
    passageNote: (quote: string) => {
      if (quote.length > 40)
        return `Comment on “${quote.slice(0, 40).trimEnd()}…”`;
      return `Comment on “${quote}”`;
    },
  },
  versions: {
    menu: (version: number) => `Version ${String(version)}, pick a version`,
    comparePrevious: "Compare with previous",
    comparing: (older: number, newer: number) =>
      `Comparing v${String(older)} → v${String(newer)}`,
    stopComparing: "Stop comparing",
    style: "Comparison style",
    inline: "Inline",
    lines: "Lines",
    trackedChanges: "Tracked changes",
    noEarlier: "No earlier version.",
    range: (older: number, newer: number) =>
      `v${String(older)} → v${String(newer)}`,
    showing: (shown: number, newest: number) =>
      `Viewing v${String(shown)}. The latest is v${String(newest)}.`,
    reading: (version: number) => `Reading v${String(version)}…`,
    readingForComparison: (version: number) =>
      `Reading v${String(version)} for comparison…`,
    historyUnavailable: (reason: string) => `History unavailable: ${reason}`,
    earlierUnavailable: "Earlier versions are not available.",
    unreadable: "This version could not be read.",
    noneSelected: "No document is selected.",
  },
  preview: {
    actions: "Preview controls",
    device: "Device preview",
    desktop: "Desktop",
    phone: "Phone",
    sizes: "Sizes",
    everySize: "Every form factor",
    screens: "Screens",
    live: "Live",
    expand: "Expand to full screen",
    expandedTitle: "Preview",
    comment: "Comment on preview",
    commentHint: "Click anywhere on the preview to comment",
    permissions: "App permissions",
    permissionsTitle: "Preview permissions",
    permissionsLead:
      "Blocked by default. Turn on only what this app needs to test.",
    permissionMedia: "Camera and microphone",
    permissionLocation: "Location",
    permissionClipboard: "Clipboard",
  },
  message: {
    actions: "Message actions",
    copy: "Copy",
    copied: "Copied",
    copyFailed: "That could not be copied.",
    coordinatorStopped:
      "Stopped before replying—try sending your message again.",
    coordinatorNotStarted: "Could not start this project right now.",
    projectNotOpened: "The project could not be opened.",
    projectLoading: (title: string) => `Opening ${title}…`,
    projectEmpty: "Describe what you want to build to start a project.",
    stepFailed: "That step could not finish.",
    notSent: "That message was not sent.",
    directorReady: "Builder is ready for the next step.",
    directorNotReady: "Builder is not ready yet.",
  },
  dictation: {
    downloading: "Downloading voice model for offline dictation…",
    refused: {
      "not-allowed":
        "Microphone access was blocked. Allow the microphone and try again.",
      "audio-capture": "No microphone was found.",
      unavailable:
        "Voice dictation could not load its local model. Check your connection and try again.",
    },
    failed: (message: string | undefined) =>
      message
        ? `Dictation stopped unexpectedly: ${message}`
        : "Dictation stopped unexpectedly. Try again.",
  },
  questions: {
    title: "A question for you",
    setAsideTitle: "Question",
    hide: "Hide",
    seeAll: "See all options",
    position: (at: number, count: number) =>
      `${String(at)} of ${String(count)}`,
    pickOne: "Pick one",
    pickAny: "Pick any that apply",
    selected: (picked: number, count: number) =>
      `${String(picked)} of ${String(count)} selected`,
    typed: "Type your answer…",
    back: "Back",
    next: "Continue",
    send: "Send answers",
    backKeys: { label: "Previous question", keys: ["←"] },
    nextKeys: { label: "Next question", keys: ["Enter", "→"] },
    sendKeys: { label: "Send your answers", keys: ["Enter"] },
    composerPlaceholder: "Or reply in your own words…",
    addDetails: (picked: string) => `Add details for ${picked}…`,
    recommended: "Recommended",
    sending: "Sending…",
    cancel: "Cancel",
    cancelReply: "Canceled without choosing.",
    answered: "Your answers",
    answeredInChat: "Answered in your own words",
    closed: (count: number) =>
      forCount(
        count,
        "This question is no longer open",
        "These questions are no longer open",
      ),
    notAnswered: "Not answered",
    screenAnswered: "Your answer",
    answerFault: {
      accepted:
        "Your answer was accepted, but the conversation could not refresh. Reload to continue.",
      refused: "Your answer was not accepted. Your choice is kept.",
      unsent: "Your answer could not be sent. Try again.",
      unknown:
        "Your answer could not be confirmed. Reload to see whether it arrived.",
    },
    screenUnavailable:
      "This question cannot be shown here. Answer it in your own words below.",
    screenLoading: "Loading…",
  },
  designReview: {
    noOption: "Only a filed design option can be approved here.",
    approved: "This design is already approved.",
  },
  archivedProject: {
    notice: "This project is archived.",
    restore: "Restore",
    restoring: "Restoring…",
    restoreFailed: "The project could not be restored.",
    conversationTitle: "The conversation is closed",
    conversationLead:
      "Restore the project to see its conversation and continue it.",
  },
  folderProject: {
    missing: (path: string) =>
      `Can't find the folder at ${path}. Move it back, or start a new project from where it is now.`,
    retry: "Try again",
    retrying: "Trying again…",
  },
} as const;
