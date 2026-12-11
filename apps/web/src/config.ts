import type { PreferenceGroup } from "@corbits-builder/schemas/preferences";

// The product name and every piece of wording the interface reuses, so a rename is one edit here.
// The interface cannot read the hub's product config: its only route for it is tenant-scoped, and
// the sign-in screens and the page title render before any authenticated request.

export const productName = "Builder";

/**
 * The lead of the opening message the hub sends a newly imported project's
 * coordinator on the person's behalf. It mirrors IMPORTED_PROJECT_LEAD in
 * apps/hub/src/config/import.ts, whose message appends the filed materials and
 * any built app; the thread shows it as a divider.
 */
export const IMPORTED_PROJECT_LEAD =
  "I just imported this project from a file. Acknowledge the import, then tell me in a few plain sentences what the imported documents establish and what happens next.";

const megabytes = (bytes: number) =>
  `${String(Math.floor(bytes / 1_048_576))} MB`;

// The words for a count: the first for one thing, else the second.
const forCount = (count: number, one: string, many: string) => {
  if (count === 1) return one;
  return many;
};

// The words for what a call names, else the words for a call that names nothing.
const withSubject = (
  subject: string | undefined,
  alone: string,
  named: (subject: string) => string,
) => {
  if (subject === undefined) return alone;
  return named(subject);
};

/** Which pieces of the agents' activity the conversation draws, each switched on its own. */
export const ACTIVITY_SHOWN = {
  coordinatorSteps: false,
  specialists: false,
  specialistSteps: false,
  specialistDocument: false,
  specialistInstruction: false,
  specialistReport: false,
  thinking: true,
};
export type ActivityShown = typeof ACTIVITY_SHOWN;

/** A step's row while it works and once done, given what it touches when the call names it. */
type StepPhrase = {
  readonly working: (subject?: string) => string;
  readonly done: (subject?: string) => string;
};

const fixed = (working: string, done: string): StepPhrase => ({
  working: () => working,
  done: () => done,
});

// "Reading src/app.ts", else "Reading a file" when the call names nothing.
const naming = (
  verbs: readonly [string, string],
  alone: readonly [string, string],
): StepPhrase => ({
  working: (subject) =>
    withSubject(subject, alone[0], (named) => `${verbs[0]} ${named}`),
  done: (subject) =>
    withSubject(subject, alone[1], (named) => `${verbs[1]} ${named}`),
});

// The coordinator's runs and plan calls, by operation; a call still streaming names none yet.
const RUNS_OPERATION: Record<string, StepPhrase> = {
  list: fixed(
    "Checking on the work in progress",
    "Checked on the work in progress",
  ),
  wait: fixed(
    "Waiting for the work to finish",
    "Waited for the work to finish",
  ),
  stop: fixed("Stopping the work", "Stopped the work"),
};
const PLAN_OPERATION: Record<string, StepPhrase> = {
  show: fixed("Looking at the plan", "Looked at the plan"),
  set: fixed("Updating the plan", "Updated the plan"),
  add: fixed("Updating the plan", "Updated the plan"),
  remove: fixed("Updating the plan", "Updated the plan"),
};
const byOperation = (
  operations: Record<string, StepPhrase>,
  other: StepPhrase,
): StepPhrase => ({
  working: (operation) => (operations[operation ?? ""] ?? other).working(),
  done: (operation) => (operations[operation ?? ""] ?? other).done(),
});

// Every tool a specialist or the coordinator can call. A file tool's subject is its path, a
// document's its kind in words, an install's its packages and report_values' the names it saves.
const STEPS: Record<string, StepPhrase> = {
  read_file: naming(["Reading", "Read"], ["Reading a file", "Read a file"]),
  write_file: naming(["Writing", "Wrote"], ["Writing a file", "Wrote a file"]),
  edit_file: naming(["Editing", "Edited"], ["Editing a file", "Edited a file"]),
  search_files: naming(
    ["Looking for files matching", "Looked for files matching"],
    ["Looking through the files", "Looked through the files"],
  ),
  grep: {
    working: (subject) =>
      withSubject(
        subject,
        "Searching the code",
        (named) => `Searching the code for “${named}”`,
      ),
    done: (subject) =>
      withSubject(
        subject,
        "Searched the code",
        (named) => `Searched the code for “${named}”`,
      ),
  },
  run_shell: naming(["Running", "Ran"], ["Running a command", "Ran a command"]),
  app_status: {
    working: (command) =>
      withSubject(command, "Checking the app", () => "Starting the app"),
    done: (command) =>
      withSubject(command, "Checked the app", () => "Started the app"),
  },
  install_packages: naming(
    ["Installing", "Installed"],
    ["Installing packages", "Installed packages"],
  ),
  run_done_checks: fixed("Running the final checks", "Ran the final checks"),
  check_design: fixed("Checking the design", "Checked the design"),
  file_design_option: fixed(
    "Filing the design option",
    "Filed the design option",
  ),
  read_skill: {
    working: (guide) =>
      withSubject(
        guide,
        "Studying a guide",
        (named) => `Studying the ${named.replaceAll("-", " ")} guide`,
      ),
    done: (guide) =>
      withSubject(
        guide,
        "Studied a guide",
        (named) => `Studied the ${named.replaceAll("-", " ")} guide`,
      ),
  },
  read_artifact: naming(
    ["Reading the", "Read the"],
    ["Checking the project's documents", "Checked the project's documents"],
  ),
  write_artifact: naming(
    ["Filing the", "Filed the"],
    ["Filing a document", "Filed a document"],
  ),
  report_values: naming(
    ["Saving the", "Saved the"],
    ["Saving what it learned", "Saved what it learned"],
  ),
  write_deck: fixed("Building the slide deck", "Built the slide deck"),
  check_deck: fixed("Checking the slide deck", "Checked the slide deck"),
  file_package: fixed(
    "Filing the approval package",
    "Filed the approval package",
  ),
  mail_send: fixed("Sending a note", "Sent a note"),
  mail_reply: fixed("Replying", "Replied"),
  mail_read: fixed("Reading a note", "Read a note"),
  mail_search: fixed("Reading notes", "Read notes"),
  mail_wait: fixed("Waiting for a reply", "Got a reply"),
  exec: fixed("Rewriting a step", "Rewrote a step"),
  discover: fixed("Choosing how to do this", "Chose how to do this"),
  execute: fixed("Handing work to a specialist", "Handed work to a specialist"),
  question: fixed("Asking you a question", "Asked you a question"),
  runs: byOperation(
    RUNS_OPERATION,
    fixed(
      "Checking on the work in progress",
      "Checked on the work in progress",
    ),
  ),
  plan: byOperation(
    PLAN_OPERATION,
    fixed("Working on the plan", "Worked on the plan"),
  ),
};

// The coder's browser, which only reaches its own running app.
const BROWSER_STEPS: Record<string, StepPhrase> = {
  navigate: fixed("Opening the app's page", "Opened the app's page"),
  navigate_back: fixed("Going back a page", "Went back a page"),
  tabs: fixed("Switching tabs", "Switched tabs"),
  close: fixed("Closing the browser", "Closed the browser"),
  snapshot: fixed("Looking at the page", "Looked at the page"),
  find: fixed(
    "Looking for something on the page",
    "Looked for something on the page",
  ),
  click: fixed("Clicking on the page", "Clicked on the page"),
  type: fixed("Typing into the page", "Typed into the page"),
  fill_form: fixed("Filling in a form", "Filled in a form"),
  select_option: fixed("Picking an option", "Picked an option"),
  press_key: fixed("Pressing a key", "Pressed a key"),
  hover: fixed("Pointing at the page", "Pointed at the page"),
  drag: fixed("Dragging on the page", "Dragged on the page"),
  handle_dialog: fixed("Answering a pop-up", "Answered a pop-up"),
  evaluate: fixed("Running a script on the page", "Ran a script on the page"),
  emulate_media: fixed(
    "Trying the page in another display mode",
    "Tried the page in another display mode",
  ),
  wait_for: fixed("Waiting for the page", "Waited for the page"),
  resize: fixed("Resizing the window", "Resized the window"),
  console_messages: fixed(
    "Reading the page's console",
    "Read the page's console",
  ),
  network_requests: fixed(
    "Checking the page's requests",
    "Checked the page's requests",
  ),
  network_request: fixed("Looking at a request", "Looked at a request"),
  take_screenshot: fixed("Taking a screenshot", "Took a screenshot"),
  run_code_unsafe: fixed(
    "Running code in the browser",
    "Ran code in the browser",
  ),
  file_upload: fixed("Uploading a file", "Uploaded a file"),
  drop: fixed("Dropping a file onto the page", "Dropped a file onto the page"),
};

// The lookups below are read by a key the hub sends, so each is typed for any key.

/** Tab labels by document kind; the document's own title is the tab's tooltip and heading. */
const DOCUMENT_TABS: Record<string, string> & { user_manual: string } = {
  problem_brief: "Brief",
  constraints: "Constraints",
  approaches: "Approaches",
  product_requirements: "Requirements",
  build_plan: "Build plan",
  design: "Design plan",
  approval_package: "Approval",
  app: "App",
  user_manual: "User manual",
};

// Refusals of the app's code a person reads in plain words instead of by status and code.
const CODE_REFUSALS: Record<string, string | undefined> = {
  app_repository_unreadable: `${productName} cannot read this project's saved code right now.`,
};

const PROJECT_REFUSALS: Record<string, string | undefined> = {
  forbidden: "You can see this project but not change it.",
  project_archived: "This project is archived. Restore it to make changes.",
  project_not_found: "This project is no longer in this workspace.",
};

const KNOWN_FILES: Record<string, string> = {
  "DESIGN.md": "the design notes",
  "README.md": "the read-me",
  "USER-MANUAL.md": "the user manual",
  "ACCEPTANCE.md": "the acceptance checklist",
  "AGENTS.md": "the project guide",
  "package.json": "the package setup",
  "index.html": "the main page",
  "styles.css": "the styles",
  "deck.json": "the slide deck",
  "deck.pptx": "the PowerPoint deck",
  "deck.pdf": "the PDF deck",
};

/** Verbs for file work, one picked per file so a line reads like a person at work. */
const FILE_VERBS: Record<string, readonly string[]> = {
  read_file: ["reading", "studying", "looking over", "checking"],
  write_file: ["drafting", "sketching", "shaping", "building", "writing"],
  edit_file: ["polishing", "refining", "tweaking", "reworking"],
};

/** The recorded native failure code in plain words. */
const FAILURE_CAUSES: Record<string, string> = {
  "crash-mid-invocation": "the server restarted while it was working",
  cancelled: "it was cancelled",
  timeout: "it ran out of time",
  "timed-out": "it ran out of time",
};

/** The work, by the kind of thing it files. */
const FILED_WORK: Record<string, string> = {
  design: "the design",
  app: "the build",
  approval_package: "the presentation",
};

const ATTACH_FAULTS: Record<string, string> = {
  material_type_not_accepted: "The coordinator cannot read that kind of file.",
  disallowed_mime_type: "The coordinator cannot read that kind of file.",
  material_missing: "Pick a file to attach.",
  invalid_form: "Those files could not be read. Try attaching them again.",
  too_many_attachments: "That is too many files for one message.",
  oversize_attachment: "One of those files is too large.",
  oversize_total: "Those files are too large together.",
  invalid_attachment_name:
    "One of those file names cannot be used. Rename it and try again.",
  coordinator_not_running:
    "The coordinator is not running, so it cannot receive files yet.",
  artifact_write_refused: "Files cannot be added to this project.",
};

const AFFIRMATIONS: readonly string[] = [
  "yes",
  "yep",
  "yeah",
  "ok",
  "okay",
  "sure",
  "approve",
  "approved",
  "go",
  "go ahead",
  "yes go ahead",
  "do it",
  "make it happen",
  "sounds good",
  "lgtm",
  "ship it",
];

/** A document's name as an earlier-document warning says it. */
const DOCUMENT_SHORT_NAMES: Record<string, string> = {
  problem_brief: "brief",
  constraints: "constraints",
  approaches: "approaches",
  product_requirements: "requirements",
  build_plan: "build plan",
  design: "design",
  approval_package: "approval package",
};

const MOCKUP_FONTS: Record<string, string> = {
  current: "Mockup's own",
  system: "System sans",
  serif: "Serif",
  rounded: "Rounded",
  mono: "Monospace",
};

const INVITATION_REFUSALS: Record<string, string> = {
  invitation_delegation_refused:
    "You can only invite someone to a role whose access you hold yourself.",
  invitation_management_refused:
    "Your role does not let you manage invitations.",
  invitation_role_too_large:
    "That role has too many permissions to offer by invitation.",
  invitation_role_not_found: "That role no longer exists. Pick another.",
  invalid_invitation: "Enter a valid email address and pick a role.",
  human_session_required: "Sign in again to invite collaborators.",
};

export const wording = {
  builtBy: { label: "Built by Corbits.dev", href: "https://corbits.dev" },
  flourish: {
    fine: "My UX is FINE.",
    madeWithCare: "Made with care by the OSS Builders at corbits.dev",
    shellRequest: "sudo make me a sandwich",
    shellAnswer: "Okay.",
    consoleNote:
      "Builder's source: https://github.com/corbitsdev/corbits-builder",
  },
  auth: {
    signUpHeading: "Create your account",
    signInHeading: "Welcome back",
    haveAccount: "Already have an account?",
    noAccount: "No account yet?",
    createAccount: "Create an account",
    passwordTooShort: (min: number) =>
      `Use at least ${String(min)} characters for the password.`,
    unreachable: "Connection failed. Try again.",
    signIn: {
      failed: "Could not sign in.",
      noUser: "Could not sign in. Try again.",
    },
    signUp: {
      failed: "Could not create the account.",
      noUser: "Could not create the account. Try again.",
    },
    signOutFailed: "Could not sign out.",
    noWorkspace: "You are not a member of any workspace yet.",
    accountUnreadable: "Your account could not be read.",
  },
  hub: {
    notAnswering: "Connection lost. Reconnecting…",
  },
  /** What a person reads when a request fails, in place of its status and code. */
  fault: {
    /** A refusal by its code. */
    refused: {
      artifact_ask_target_changed:
        "This document changed while you were reviewing it. Reopen it to see the latest version.",
      artifact_review_mismatch:
        "This request no longer matches the document. Reopen it to see the latest version.",
      invalid_artifact_ask:
        "This request could not be read. Ask the coordinator to send it again.",
      artifact_ask_coordinator_unavailable:
        "The coordinator is not running, so it cannot receive your decision yet.",
      artifact_ask_bytes_unavailable:
        "That document is not available to review yet.",
      artifact_decision_invalid: "That decision could not be read.",
      artifact_decision_native_proof_unavailable:
        "That decision cannot be confirmed right now.",
      project_archived: "This project is archived. Restore it to make changes.",
      stale_revision:
        "The project changed while you were working. Reopen it and try again.",
      artifact_ref_stale:
        "A newer version of this document is filed. Read that one, then approve it.",
      project_busy: "The project is busy right now. Try again in a moment.",
      coordinator_capacity_full:
        "This computer is running as many agents as it allows, so this project could not start. Archive another project, then try again.",
    } as Record<string, string>,
    /** A failure by its HTTP status, where no code says more. */
    status: {
      signIn: "You need to sign in again.",
      notFound: "That is not available.",
      slow: "That is taking too long. Try again.",
      busy: "That is still being updated. Try again.",
      unreachable: "The project could not be reached. Try again.",
    },
  },
  boot: {
    starting: "Starting…",
    slow: "Still starting. This takes longer the first time.",
  },
  /** While the hub cannot be reached: the app waits on its loading screen and retries. */
  loading: `${productName} is loading…`,
  /** The tick on the menu item already on show, as a screen reader names it. */
  shownMark: "Shown",
  /** Between keys a tooltip offers, any one of which does it: "Enter or →". */
  keyHint: { or: "or" },
  action: {
    archive: "Archive",
    confirmArchive: "Yes, archive it",
    cancel: "Cancel",
    skipForNow: "Skip for now",
    retry: "Retry",
    save: "Save",
    saving: "Saving…",
    signIn: "Sign in",
    signOut: "Sign out",
    tryAgain: "Try again",
    openSettings: "Open Settings",
    enableAi: "Enable AI",
    unarchive: "Restore",
    markShipped: "Mark as shipped",
    reopen: "Reopen",
  },
  status: {
    active: "Active",
    archived: "Archived",
    shipped: "Shipped",
    delivered: "Delivered",
    working: "Working",
  },
  documentTab: DOCUMENT_TABS,
  documentRetryFailed: "The project could not be read. Try again.",
  liveApp: {
    frameTitle: "The running preview",
    notBuiltTitle: "Anything that runs appears here",
    notBuilt: "When the coder builds something you can run, it shows here.",
    setup: {
      working: "The coder is setting this up…",
      note: "It shows here as soon as the coder's first changes run.",
      elapsed: (clock: string) => `${clock} elapsed`,
      checking: "Checking on the coder…",
      unknown:
        "The coder's progress cannot be read right now; it shows here once it can.",
      notWritten: "The coder has not written any files yet.",
      /** The build so far: "12 files written · last: routines · 20 s ago". */
      progress: (files: number, last: string | undefined, ago: string) =>
        `${String(files)} ${forCount(files, "file", "files")} written` +
        withSubject(last, "", (named) => ` · last: ${named}`) +
        ` · ${ago}`,
      nothingYet: (ago: string) =>
        `No files written yet · last activity ${ago}`,
      justNow: "just now",
      secondsAgo: (seconds: number) => `${String(seconds)} s ago`,
      minutesAgo: (minutes: number) => `${String(minutes)} min ago`,
    },
    phase: {
      installing: "Installing the packages it needs",
      starting: "Starting it",
    },
    filedVersion: (version: number) => `App v${String(version)}`,
    savedWork: (commit: string) => `Latest saved work (${commit.slice(0, 7)})`,
    stopped: "It is stopped.",
    stoppedNote: "Nothing is running it right now.",
    failed: "It could not start.",
    restarts: "It starts again when its files next change.",
    lastOutput: "Its last output",
    unavailableTitle: "No preview here",
    unavailable:
      "This Builder cannot run what the coder makes, so it cannot be shown here.",
    openInNewTab: "Open in a new tab",
    download: "Download the code",
    share: "Share the code",
    demoLogin: (email: string, password: string) =>
      `Demo login: ${email} · ${password}`,
    checklistShow: "Show the acceptance checklist",
    checklistHide: "Hide the acceptance checklist",
    controls: "Preview controls",
    checklistTitle: "Acceptance checklist",
    checklistProgress: (done: number, total: number) =>
      `${String(done)} of ${String(total)} checked so far.`,
    checklistDone: "Checked",
    checklistOpen: "Not checked yet",
  },
  paneBar: {
    hide: "Hide the controls",
    show: "Show the controls",
  },
  paneFile: {
    /** The short words beside the icons, where there is room for them. */
    download: "Download",
    share: "Share",
    downloadDocument: "Download as Markdown",
    shareDocument: "Share as Markdown",
    downloadDesign: "Download the design",
    shareDesign: "Share the design",
    downloadSheet: "Download as CSV",
    shareSheet: "Share as CSV",
    downloaded: (name: string, version: number) =>
      `Downloaded ${name}, version ${String(version)}.`,
    shareReady: (name: string) => `${name} is ready to share.`,
    shareNow: "Share now",
  },
  /** The pane beside the conversation where documents open. */
  documentPane: {
    label: "Documents",
    emptyTitle: "What you make appears here",
    emptyLead:
      "Keep the conversation going on the left. Documents, designs, code and previews show here as they are made.",
    /** Before a document is there to read. */
    nothing: "Nothing to read yet.",
    reading: "Reading the document…",
    readFailed: "The document could not be read. Try again.",
    unavailable: "This document is not available.",
  },
  documentStatus: {
    /** An approved document at the version on show, its newest, whichever version the approval named. */
    approved: (version: number) => `Approved · v${String(version)}`,
    drafted: (version: number) => `Drafted v${String(version)}`,
  },
  /** The document bar's approval of the version being read, with no question asking for it. */
  documentApproval: {
    approve: (version: number) => `Approve v${String(version)}`,
    approveLabel: (version: number) => `Approve version ${String(version)}`,
    approved: (version: number) => `Approved v${String(version)}`,
    approvedLabel: (version: number, at: string | undefined) =>
      withSubject(
        at,
        `Version ${String(version)} is approved`,
        (approvedAt) =>
          `Version ${String(version)} was approved on ${new Date(approvedAt).toLocaleString()}`,
      ),
    failed: "That approval was not recorded.",
  },
  newProject: {
    title: "What do you want to make today?",
    lead: "Build, publish and maintain anything. Say what you want and Builder will guide you from there.",
    placeholder: "Describe what you want to build…",
    starting: "Starting your project…",
    titleRequired: "A project needs a title.",
    createFailed: "The project could not be created.",
  },
  appVersion: {
    current: (version: number) => `Downloaded version ${String(version)}.`,
    saved: "Downloaded the saved code.",
    forbidden:
      "Downloaded the saved code. You can view this project but not save a new version of its code.",
    elsewhere:
      "Downloaded the saved code. The coder's working copy cannot be read from here, so its current code is not in it.",
    failed:
      "Downloaded the saved code. The latest changes could not be included.",
    refused: "Request failed. Try again.",
    refusals: CODE_REFUSALS,
    unreadable: "The saved code could not be read. Reload the page.",
  },
  renameProject: {
    action: "Rename",
    name: "Name",
    nameLabel: "Project name",
  },
  exportProject: {
    title: "Export the project",
    loading: "Checking what this project has to export…",
    sectionsFailed: (reason: string) =>
      `Only the documents can be offered: ${reason}`,
    sections: {
      planning: "Documents",
      design: "Designs and mockups",
      build: "Code",
    },
    action: "Export",
  },
  importProject: {
    action: "Import project",
    source: `A project ${productName} or the original Solution Builder exported`,
    invalid: `This file is not a project ${productName} or the original Solution Builder exported.`,
    omitted: (kinds: string[]) => `Not carried over: ${kinds.join(", ")}.`,
    /** A file that carries approvals: the person picks whether they become their own. */
    marksApproved: (fileName: string, documents: readonly string[]) =>
      `${fileName} marks ${documents.join(", ")} as approved.`,
    approvalsLead:
      "Importing with approvals records your own approval of exactly these versions.",
    withApprovals: "Import and approve",
    withoutApprovals: "Import without approvals",
    importing: (name: string) => `Importing ${name}…`,
    imported: (name: string) => `Imported ${name}.`,
    folderAction: "Import a folder",
    folderSource:
      "A folder of code, usually a git repository, to make a project from",
    folderTitle: (title: string, folder: string) =>
      `Import ${title} from ${folder}?`,
    folderCode: (files: number, size: string) =>
      `Code: ${files} files, ${size}. It is filed as the project's code, and the coder starts from it.`,
    folderNoCode:
      "No package.json was found, so no code is filed; only the documents found are.",
    folderNothing: "Nothing to import: no code and no documents were found.",
    folderFound: (names: string) => `Found in the folder: ${names}.`,
    folderToWrite: (names: string) =>
      `${productName} writes with you, for your approval: ${names}.`,
    folderLeaveOut: "Leave out:",
    folderReasons: {
      secret: "looks like a secret",
      lockfile: `a lockfile ${productName} does not use`,
    },
    folderImport: "Import",
  },
  shell: {
    back: "Back",
    newProject: "New project",
    projectOptions: (title: string) => `Options for ${title}`,
    projects: "Projects",
    settings: "Settings",
    untitledProject: "Project",
    noProjectTitle: "No project open",
    noProjectLead:
      "Pick a project from the list. Its outputs open from the conversation.",
    /** The sidebar outside a project, as a screen reader names it. */
    sidebar: "Workspace",
    connectModel: "Connect a model",
    /** The projects last worked on, in the sidebar. */
    recent: "Recent",
    /** The projects last worked on, under the new project's prompt. */
    recentProjects: "Recent projects",
    /** Beside Recent projects under the new project's prompt: the Projects page, with every project. */
    allProjects: "All projects",
    /** The mark and name in the top left corner of the pages without a sidebar, which lead home. */
    home: `${productName} home`,
    /** The new project page's top right corner, as a screen reader names it. */
    corner: "Workspace and account",
  },
  /** What frames an open project: its name and sidebar top left. */
  projectShell: {
    /** The control under the sidebar's cards expands and collapses it; the shortcut does the same. */
    openSidebar: "Open the sidebar",
    closeSidebar: "Close the sidebar",
    /** What that control shows beside its chevron, collapsed and expanded. */
    sidebarMore: "More",
    sidebarLess: "Less",
    shortcut: { mac: "⌘\\", other: "Ctrl+\\" },
    sidebar: "Project",
    /** Read after a step's name, since its mark alone does not say it. */
    stepState: {
      to_do: "to do",
      running: "running",
      needs_you: "needs you",
      done: "done",
      failed: "stopped",
      declined: "declined",
    },
    /** The heading over the plan's steps in the open sidebar. */
    plan: "Plan",
    /** Under a step's name, where it stands; a running one's line starts with how long it has run. */
    stepNow: {
      working: "Working",
      needsYou: "Waiting on you",
      stopped: "Stopped",
      skipped: "Skipped",
    },
    /** Read after a step's name, and shown on its pause mark. */
    pausesFirst: "pauses for you before it starts",
    skipped: "skipped",
    /** The row at the sidebar's foot that opens the running app. */
    preview: "Preview",
    /** The row under Preview that opens the app's user manual, once the hub has one. */
    userManual: "User manual",
    /** The group of the project's files, under the plan. */
    files: "Files",
    /** A filed design's two rows in Files, named after the design: "Friendly design plan". */
    designFile: {
      plan: (design: string) => `${design} design plan`,
      mockup: (design: string) => `${design} design mockup`,
    },
    /** The mark at the sidebar's top opens a menu that leaves the page. */
    menu: "Menu",
    backToProjects: "Back to projects",
    settings: "Settings",
  },
  projectLoadFailure: {
    title: "This project could not be opened",
    lead: "Something went wrong while opening it. You can try again, or go back and pick another project.",
    back: "Back to projects",
    details: "Technical details",
    copy: "Copy",
    copied: "Copied",
    notListed:
      "This project is not in this workspace, or it could not be read.",
  },
  library: {
    title: "Projects",
    subtitle:
      "Every project in this workspace. Archived ones wait under Archived until restored.",
    filterLabel: "Show projects by status",
    all: "All",
    filter: {
      idea: "Idea",
      building: "Building",
      shipped: "Shipped",
      archived: "Archived",
    },
    lastActivity: (relative: string) => `Active ${relative}`,
    view: {
      label: "Show projects as",
      grid: "Tiles",
      rows: "List",
    },
    loading: "Reading your projects…",
    emptyTitle: "No projects yet",
    emptyLead: "Describe what you want made and it starts here as an idea.",
    allArchivedTitle: "Every project is archived",
    allArchivedLead: "Restore one from Archived, or start a new project.",
    /** A stage with nothing in it: what it holds, and how a project gets there. */
    emptyFilter: {
      idea: {
        title: "No ideas waiting",
        lead: "Every new project starts here as an idea, until work on it begins.",
      },
      building: {
        title: "Nothing being built",
        lead: "An idea moves here once its first build starts.",
      },
      shipped: {
        title: "Nothing shipped yet",
        lead: "When a project is done, choose Mark as shipped from its menu and it moves here.",
      },
      archived: {
        title: "Nothing archived",
        lead: "Archive a project from its menu to put it away. It waits here until you restore it.",
      },
    } satisfies Record<
      "idea" | "building" | "shipped" | "archived",
      { title: string; lead: string }
    >,
    /** The way out of an empty stage, to the projects to look at next. */
    show: {
      all: "Show all projects",
      idea: "Show ideas",
      building: "Show projects being built",
      archived: "Show archived",
    },
    failed: "Your projects could not be read.",
    actionFailed: "That change to the project did not go through.",
    nameRequired: "A project needs a name.",
    refused: PROJECT_REFUSALS,
  },
  workspace: {
    setupFailed: "The workspace could not be set up.",
    setupIncomplete: "Setup did not finish",
  },
  conversation: {
    label: "Conversation",
    /** The project's whole page, and its conversation within it, as a screen reader names them. */
    of: (title: string) => `Conversation for ${title}`,
    project: "Project conversation",
    empty: "Nothing in the conversation yet",
    emptyLead:
      "Replies show here, and each saved document opens from where it was saved.",
    startingCoordinator: "Starting the coordinator…",
    enableAiFirst: "Enable AI to start the conversation",
    dropFiles: "Drop files to attach them",
    noCoordinator: "This project has no running coordinator.",
    /** Puts the project view away, back to the conversation under it. */
    backToChat: "Back to chat",
    backToChatHint: "Back to chat (Esc)",
    /** A plugin tab's status in the room's top bar, for a screen reader, which otherwise hears only it. */
    tabStatus: (tab: string, status: string) => {
      if (status === tab) return tab;
      return `${tab}: ${status}`;
    },
    openTab: (tab: string) => `Open the ${tab} page`,
    /** A plan step's settings, in its row's menu in the project sidebar. */
    plan: {
      notChanged: "That step could not be changed.",
    },
  },
  /** The composer's placeholder when no approval is open. An open approval keeps approval.composerPlaceholder. */
  composer: {
    change: "What needs to change…",
    fix: "What needs fixing…",
    making: "What are you making…",
    reply: "What do you want to say…",
  },
  /** The prompt box, the status pill above it, and the chat that pulls up around it. */
  promptBox: {
    /** What the pill offers, after the line saying what is happening. */
    pill: {
      open: "Open",
      seeChanges: "See what changed",
    },
    /** The pill's one line, and its button, as room-status.ts picks them. */
    status: {
      sending: "Sending your message",
      thinking: "Thinking…",
      /** One piece of work, and how many more go on beside it. */
      andMore: (doing: string, more: number) =>
        `${doing} and ${String(more)} more`,
      /** Work or a step of the plan that stopped, said as what to do next rather than an error. */
      stopped: (what: string) => `${what} stopped`,
      /** The hub has no retry, so the button asks for one in the chat. */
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
    /** The box's card for what waits on the person, where no card of its own says it. */
    waiting: {
      /** A step the person asked to be consulted on, held until they say go ahead. */
      step: (title: string) => `Go ahead with “${title}”?`,
      stepDetail: "You asked to be asked first.",
      goAhead: "Yes, go ahead",
      /** A plugin's screen waiting in the plugin space. */
      screen: (title: string) => `${title} is waiting for you`,
      openScreen: "Open",
      /** Send, while words are typed beside a screen asking to approve something. */
      makeChanges: "Make changes",
      /** The placeholder while a step waits: words sent instead go to the coordinator. */
      stepPlaceholder: "Or say what to do instead…",
    },
    /** The space beside the main area where plugin screens open. */
    /** The token in the typing row while comments on a document wait to be sent. */
    comments: (count: number) =>
      forCount(count, "1 comment", `${String(count)} comments`),
    /** The placeholder beside that token: Send sends the comments, with any words typed after them. */
    commentsPlaceholder: "Add to your comments…",
    /** The token's name and what it does: opens the page the comments are on. */
    showComments: (count: number) =>
      forCount(count, "Show the comment", `Show the ${String(count)} comments`),
    /** The cross on the token, which removes every comment waiting. */
    removeComments: (count: number) =>
      forCount(
        count,
        "Remove the comment",
        `Remove the ${String(count)} comments`,
      ),
    /** Said once they are removed, with Undo to bring them back. */
    commentsRemoved: (count: number) =>
      forCount(count, "Comment removed", `${String(count)} comments removed`),
    undoRemove: "Undo",
    /** The cross on the chip a screen shows for its pick, which drops the pick. */
    removePick: (label: string) => `Remove “${label}”`,
    /** The replies the coordinator offers, one press each. */
    suggestedReplies: "Suggested replies",
    /** Why the comments wait: a message now would answer the question or decline the approval. */
    commentsAfterQuestion:
      "Answer the question first, then send your comments.",
    commentsAfterApproval:
      "Decide the approval first, then send your comments.",
    /** The handle on the top edge of the box, and the pill while it stands in for it. */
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
    coder: "Coder",
    coordinator: "Coordinator",
    specialist: "Specialist",
    you: "You",
  },
  activity: {
    notRead: "Who is working could not be read.",
    /** Before the run's first tool call: the hub has seen nothing from it yet. */
    starting: "getting started",
    /** How files and commands read in a status line: plain names, never paths or ids. */
    files: {
      earlierOutput: "earlier results",
      generic: "the project's files",
      checkApp: "a full check of the work",
      command: "a quick check",
      known: KNOWN_FILES,
    },
    fileVerbs: FILE_VERBS,
    thinking: "thinking",
    /** The line while the coordinator works before it has said anything. */
    thinkingNow: "Thinking…",
    /** A step's state at the end of its row. */
    status: {
      pending: "Queued",
      running: "Working",
      "output-available": "Done",
      "approval-requested": "Waiting for you",
      // A call its run was stopped, or failed, before it returned from.
      "output-denied": "Stopped",
    },
    /** A list's header: how many steps it holds, which no one of its rows says. */
    run: (count: number) => forCount(count, "1 step", `${String(count)} steps`),
    /** A run's live line and failure count. */
    trigger: {
      thinking: "Thinking",
      working: "Working",
      failed: (count: number) => `${String(count)} did not finish`,
    },
    /** A step's row by tool name; a tool with none reads as its name in words. */
    step: STEPS,
    /** A browser tool's row, by the name after the browser's own prefix. */
    browserStep: BROWSER_STEPS,
    otherTool: (name: string) =>
      name.replace(/^browser\.browser_/, "").replaceAll(/[_.]/g, " "),
    /** A command that runs the project's own checks, by what it does rather than its name. */
    checks: fixed("Running the project's checks", "Ran the project's checks"),
    /** The word before a command shown as itself: "Ran" `bun test`. */
    ran: (done: boolean) => {
      if (done) return "Ran";
      return "Running";
    },
    /** An opened step: the command it ran and what that printed, else what came of it in words. */
    command: "Command",
    commandOutput: "Output",
    output: "Result",
    exitCode: (code: number) => `Exit code ${String(code)}`,
    /** What came of a step, in a line, where its raw result means nothing to a person. */
    detail: {
      changedIn: (count: number) => `Changed in ${String(count)} places`,
      lines: (count: number) =>
        forCount(count, "1 line", `${String(count)} lines`),
      matchingLines: (count: number) =>
        forCount(count, "1 matching line", `${String(count)} matching lines`),
      matchingFiles: (count: number) =>
        forCount(count, "1 file matched", `${String(count)} files matched`),
      nothingMatched: "Nothing matched",
      version: (version: number) => `Version ${String(version)}`,
      document: (title: string, version: number) =>
        `${title}, version ${String(version)}`,
      part: (part: number, parts: number) =>
        `part ${String(part)} of ${String(parts)}`,
      documents: (count: number) =>
        forCount(count, "1 document", `${String(count)} documents`),
      unchanged: "Nothing changed since the version already filed",
      slides: (count: number) =>
        forCount(count, "1 slide", `${String(count)} slides`),
      deckPassed: "The slide deck passed its checks",
      running: (url: string) => `Running at ${url}`,
      notRunning: "Not running",
      checksNotRun: (why: string) => `The checks did not run: ${why}`,
      filed: (version: number) => `Filed as version ${String(version)}`,
      rewritten:
        "The coordinator wrote this step in a form Builder cannot run, so it was asked to write it again.",
    },
    elapsed: (minutes: number, seconds: number) =>
      `${String(minutes)}:${String(seconds).padStart(2, "0")}`,
    /**
     * How long a plan step has run, as figures and units styled apart (41s, 3m 05s, 1h 03m), and in
     * words for a screen reader.
     */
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
    mockupTab: "Design mockup",
    noPlan: "This design has no written plan.",
    /** One design concept as the person compares it: "Bold concept". */
    conceptTitle: (label: string) => `${label} concept`,
    /** A concept's tab, numbered in the order its designer started: "Design mockup 1 · Retro". */
    conceptTab: (number: number, label: string) =>
      `Design mockup ${number} · ${label}`,
    /** The pane bar's control that shows what a design concept is going for. */
    conceptDirection: "What this design mockup is going for",
    /** The frame a design's page is drawn in, as a screen reader names it. */
    frameTitle: "Design",
    nothing: "No design to show.",
    unreadable: "This design cannot be shown.",
  },
  /** The approaches document's comparison, above its prose. */
  approaches: {
    label: "Approaches side by side",
    recommended: "Recommended",
    effort: {
      low: "Low effort",
      medium: "Medium effort",
      high: "High effort",
    },
    bestFor: "Best for",
    pros: "Pros",
    cons: "Cons",
    risks: "Risks",
    choose: "Pick this one",
    choosing: "Sending…",
    chosen: "Your choice",
    /** The message the person sends the coordinator when they pick one. */
    message: (name: string) => `I choose the ${name} approach.`,
    notSent: "Your choice was not sent. Try again.",
  },
  /** A specialist that ended before finishing, as the thread's quiet notice. */
  specialistEnded: {
    cause: FAILURE_CAUSES,
    restart: "The coordinator can start it again.",
    details: "Details",
  },
  /** A coordinator hand-off and what came of it, as one message in the conversation. */
  dispatch: {
    /** Heads the work still running, gathered in one list under the coordinator's words. */
    inProgress: (count: number) =>
      forCount(
        count,
        "1 thing in progress",
        `${String(count)} things in progress`,
      ),
    /** What a specialist of no known role does when no action of its own names it. */
    working: "Working",
    done: "Done",
    /** Where the work stands, at the end of its row. */
    status: {
      pending: "Starting…",
      running: "Working",
      "output-available": "Done",
      error: "Did not finish",
      "approval-requested": "Waiting for you",
    },
    /** A row whose run is held on the person, with what it asked: "Waiting for you to approve installing zod". */
    waitingFor: (asked: string) => `Waiting for you to approve ${asked}`,
    /** What a held run asked, as `waitingFor` ends: its packages, else its tool. */
    asked: {
      install: (packages: readonly string[]) =>
        `installing ${packages.join(", ")}`,
      tool: (tool: string) => `its use of ${tool}`,
    },
    /** Opens the document the run filed; named in full for a screen reader and on hover. */
    open: "Open",
    openNamed: (document: string, version: number) =>
      `Open ${document} v${String(version)}`,
    /** Names what a working run is writing, shown as it streams in. */
    preview: "What it is writing",
    /** A working run's model is thinking and has written nothing yet. */
    thinkingThrough: "Thinking it through",
    /** A working run with nothing streaming in right now: a tool running, or a model call not yet in. */
    waitingForStep: "Working.",
    askedTo: "Asked to",
    /** Shows the rest of a finished specialist's report, and folds it again. */
    more: "More",
    less: "Less",
    failedUnknown: "the run stopped without a reason",
    /** A run the person or the coordinator stopped, at the end of its row. */
    stopped: "Stopped",
    /** A run that hit something it could not get past, at the end of its row; why shows under it. */
    blocked: "Blocked",
    /** Stops a working specialist, asked once in its row before it does. */
    stop: "Stop",
    stopAsk: (role: string) => `Stop the ${role.toLowerCase()}?`,
    keepGoing: "Keep going",
    notStopped: "The run could not be stopped.",
  },
  /**
   * Above the typing row while the words name a document work already builds from. It names the
   * work, never who does it, and Send still sends at once.
   */
  earlierDocument: {
    restarts: (work: string) => `Sending this restarts ${work}.`,
    work: FILED_WORK,
    /** Work that files something not named above. */
    someWork: "work that has started",
  },
  /** Files the person attaches to a message, filed as materials the coordinator reads. */
  attach: {
    add: "Attach files",
    tooMany: (max: number) =>
      `You can attach up to ${String(max)} files at a time.`,
    tooLarge: (name: string, bytes: number) =>
      `${name} is too large. Each file can be up to ${megabytes(bytes)}.`,
    tooLargeTotal: (bytes: number) =>
      `These files are too large together. They can add up to ${megabytes(bytes)}.`,
    duplicate: (name: string) => `${name} is already attached.`,
    notSent: "Those files were not sent.",
    open: (name: string) => `Download ${name}`,
    fault: ATTACH_FAULTS,
  },
  projectImported: "Project imported",
  /** The opened body of a specialist's reports. */
  reported: "What they reported",
  /** A specialist's reports, named by what they were about: "Constraints", "Build · 4 updates". */
  updates: (subject: string, count: number) =>
    forCount(count, subject, `${subject} · ${String(count)} updates`),
  /** Report rows in a row, gathered under one line. */
  updatesFolded: (count: number) => `${String(count)} updates`,
  /** Folds a list of the agents' items in the conversation, and opens it again. */
  threadList: { hide: "Hide", show: "Show" },
  /** What the coder's reports are about. */
  buildSubject: "Build",
  approval: {
    approve: "Yes, go ahead",
    notYet: "Not yet",
    decline: "Decline",
    /** The composer's placeholder while an approval is open: a message declines it, with these words as the reason. */
    composerPlaceholder: "Or say what to do instead…",
    /** The open decisions could not be read, so no card can be offered. */
    notRead: "Open decisions could not be read.",
    /** A decision on an approval card did not reach the hub. */
    notSaved: "That decision was not saved.",
    decidedNotRead: "Decided approvals could not be read.",
    /** In the prompt box, the ask to run a shell command; the command shows beneath. */
    run: "Allow this command to run?",
    /** Before a command line in the prompt box, as a terminal shows one. */
    shellPrompt: "$ ",
    /** A whole message that approves the one open card, after a countdown the person can undo. */
    typedYes: {
      affirmations: AFFIRMATIONS,
      countdown: (seconds: number) => `Approving in ${String(seconds)}s`,
      undo: "Undo",
      undoHint: "Undo sends your message instead",
    },
    /** An ask that names no tool. */
    unnamed: "Happy for this to go ahead?",
    /** The settled line of an ask that names no tool. */
    settledUnnamed: "the request",
    /** An ask by its tool and main argument. */
    tool: (tool: string, subject?: string) =>
      withSubject(
        subject,
        `Allow ${tool}?`,
        (named) => `Allow ${tool} on ${named}?`,
      ),
    shortName: DOCUMENT_SHORT_NAMES,
    /** A decided card's one line: "Approved · the request". */
    approved: (line: string) => `Approved · ${line}`,
    /** A declined card's one line. */
    declined: "Not yet",
    packages: (list: string) => `Install ${list} into your project?`,
    packagesDetail:
      "The coder needs these to do the work. They are not in an approved build plan, so they wait for you.",
    packagesAllowed: (list: string) => `Allowed · ${list}`,
    /** Allows every later install in this build or change without asking; the next one asks again. */
    packagesAlways: "Always allow",
    packagesDeclined: (list: string) => `Declined · ${list}`,
    /** A decided card's line when the decision stands for the rest of the run. */
    always: (line: string) => `${line} · from now on`,
  },
  /** A comment left beside a passage, kept as a draft until the person sends it. */
  comments: {
    /** The comment field's label. */
    field: "Comment",
    placeholder: "Add a comment",
    save: "Save comment",
    edit: "Edit comment",
    remove: "Delete comment",
    saveFailed: "Your comment was not saved. Try again.",
    /** A quoted passage as it opens a message: the document, the version and the words. */
    quote: (title: string, version: number, quote: string) =>
      `On "${title}" v${String(version)}:\n\n> ${quote}\n\n`,
  },
  documentBar: "Document controls",
  /** The print-like page a written document is read on, with its contents beside it. */
  documentViewer: {
    contentsLabel: "Sections of this document",
    /** The control at the contents' head that folds them away and brings them back. */
    contentsToggle: "Contents",
    /** Download and Share, as a screen reader names them together. */
    file: "Document file",
    /** A section someone has commented on. */
    commented: "Has comments",
    /** The running header's right side, opposite the project: when the document was filed. */
    filedOn: (filedAt: string) =>
      new Date(filedAt).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    writing: (version: number) => `Writing · Version ${String(version)}`,
    /** The manual's running header: it follows the app, so it has no filing date. */
    asBuilt: "As built",
    stopped: "Writing stopped here",
    page: (current: number, total: number) =>
      `Page ${String(current)} of ${String(total)}`,
    /** Opens what is said about a passage when the margin is too narrow to show it beside. */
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
    /** How a comparison of prose is drawn: changes marked in the text, or line by line. */
    style: "Comparison style",
    inline: "Inline",
    lines: "Lines",
    trackedChanges: "Tracked changes",
    noEarlier: "No earlier version.",
    /** The versions a line comparison runs between: "v1 → v2". */
    range: (older: number, newer: number) =>
      `v${String(older)} → v${String(newer)}`,
    /** An older version read from the menu, while the plan names the newest. */
    showing: (shown: number, newest: number) =>
      `Showing v${String(shown)}. The plan names v${String(newest)}.`,
    reading: (version: number) => `Reading v${String(version)}…`,
    readingForComparison: (version: number) =>
      `Reading v${String(version)} for comparison…`,
    historyUnavailable: (reason: string) => `History unavailable: ${reason}`,
    earlierUnavailable: "Earlier versions are not available.",
    unreadable: "This version could not be read.",
    noneSelected: "No document is selected.",
    /** A design version whose bundle carries no written plan, read from the plan's page. */
    noPlan: (version: number) => `v${String(version)} has no design plan.`,
  },
  preview: {
    actions: "Preview controls",
    device: "Device preview",
    screen: "Screen",
    defaultState: "Default",
    /** The strip of one-click states for the screen shown: "States of Home". */
    states: (screen: string) => `States of ${screen}`,
    theme: "Switch light and dark",
    desktop: "Desktop",
    phone: "Phone",
    expand: "Expand to full screen",
    expandedTitle: "Preview",
  },
  /** Live look tweaks over the design mockup, kept only when the person sends them. */
  tweak: {
    open: "Tweak the look",
    panel: "Look tweaks",
    primary: "Primary color",
    background: "Background",
    radius: "Corner radius",
    font: "Font",
    fonts: MOCKUP_FONTS,
    reset: "Reset",
    save: "Save these",
    /** Where a save landed; it never approves the design. */
    saved: (updated: readonly ("workspace" | "version")[]) => {
      if (!updated.includes("version"))
        return "Saved to the designer's draft. Saving does not approve it.";
      if (updated.length > 1)
        return "Saved as a new version of the design and the designer's draft. Saving does not approve it.";
      return "Saved as a new version of the design. Saving does not approve it.";
    },
    saveFailed: "The look could not be saved.",
  },
  message: {
    actions: "Message actions",
    copy: "Copy",
    copied: "Copied",
    copyFailed: "That could not be copied.",
    coordinatorStopped: "The coordinator stopped before it replied.",
    coordinatorNotStarted: "The coordinator for this project did not start.",
    projectNotOpened: "The project could not be opened.",
    projectLoading: (title: string) => `Opening ${title}…`,
    projectEmpty: "Describe what you want to build to start a project.",
    stepFailed: "That step could not finish.",
    notSent: "That message was not sent.",
    /** A specialist's report that says only whether it is ready to go on. */
    specialistReady: "The specialist can take the next step.",
    specialistNotReady: "The specialist is not ready yet.",
  },
  /** Speaking into a box instead of typing, by the browser's speech recognition. */
  dictation: {
    /** Why it stopped, in words a person can act on, by the recognizer's error. */
    refused: {
      "not-allowed":
        "Dictation was not allowed. Allow the microphone and speech recognition, then try again.",
      "service-not-allowed":
        "Speech recognition is not available on this system.",
      "audio-capture": "No microphone was found.",
      network: "Speech recognition could not reach its service.",
    } as Record<string, string | undefined>,
    unsupported: "Speech recognition is not available in this browser.",
    failed: (error: string, message: string | undefined) =>
      `Dictation stopped unexpectedly (${error}${message ? `: ${message}` : ""}). Try again.`,
    nothingHeard: "Dictation ended before anything was heard.",
    starting: "Starting the microphone… If macOS asks, allow it.",
  },
  /** The coordinator's questions as a card the person answers in the conversation. */
  questions: {
    /** What a question is called when it has no name of its own. */
    title: "A question for you",
    /** Where the open question sits among them, beside the heading. */
    position: (at: number, count: number) =>
      `${String(at)} of ${String(count)}`,
    pickOne: "Pick one",
    pickAny: "Pick any that apply",
    selected: (picked: number, count: number) =>
      `${String(picked)} of ${String(count)} selected`,
    /** The prompt box under a question with no options to pick from, or once any question is answered. */
    typed: "Type your answer…",
    back: "Back",
    next: "Continue",
    /** The step buttons' tooltips, each with the keys that do the same. */
    backKeys: { label: "Previous question", keys: ["←"] },
    nextKeys: { label: "Next question", keys: ["Enter", "→"] },
    sendKeys: { label: "Send your answers", keys: ["Enter"] },
    /** The prompt box before any question is answered: words sent now are a reply. */
    composerPlaceholder: "Or reply in your own words…",
    /** The prompt box once an option is picked: words sent now go with it. */
    addDetails: (picked: string) => `Add details for ${picked}…`,
    /** The tag on the option the coordinator recommends. */
    recommended: "Recommended",
    sending: "Sending…",
    /** Closes an open question without choosing; the reply is what the settled card then shows. */
    cancel: "Cancel",
    cancelReply: "Cancelled without choosing.",
    /** The settled card's name to assistive technology; on the page its questions and answers say it. */
    answered: "Your answers",
    answeredInChat: "Answered in your own words",
    /** A question whose coordinator stopped before it was answered, so it takes no answer now. */
    closed: (count: number) =>
      forCount(
        count,
        "This question is no longer open",
        "These questions are no longer open",
      ),
    notAnswered: "Not answered",
    /** The frame of an answered screen, over what it asked and what the person chose. */
    screenAnswered: "Your answer",
    /** What the answer request confirms, without exposing internal refusal details. */
    answerFault: {
      accepted:
        "Your answer was accepted, but the conversation could not refresh. Reload to continue.",
      refused: "Your answer was not accepted. Your choice is kept.",
      unsent: "Your answer could not be sent. Try again.",
      unknown:
        "Your answer could not be confirmed. Reload to see whether it arrived.",
    },
    /** In place of a plugin's screen the interface has no view for, or whose input it refuses. */
    screenUnavailable:
      "This question cannot be shown here. Answer it in your own words below.",
    screenLoading: "Loading…",
    /** Beside Send, and its name, while a screen's decision has items to send back, such as "2 comments". */
    sendBack: (items: string) => `Send feedback · ${items}`,
    /** How many items a decision would send back, counted in the decision's own nouns: "2 comments". */
    items: (count: number, one: string, many: string) =>
      count === 1 ? `1 ${one}` : `${String(count)} ${many}`,
  },
  /** Why the mockup review cannot record an approval of the design it shows. */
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
  secrets: {
    lead: "Keys your plugins use.",
    none: "No secrets saved",
    noneHint: "A plugin asks for its key the first time it needs one.",
    loading: "Reading your secrets…",
    workspace: "Workspace",
    workspaceNote: "Every project",
    projectNote: "This project only",
    usedBy: (plugins: readonly string[]) => `Used by ${plugins.join(", ")}`,
    unused: "No plugin uses it",
    options: (label: string) => `Options for ${label}`,
    replace: "Replace",
    revoke: "Revoke…",
    confirmRevoke: "Yes, revoke it",
    confirmRevokeServer: `Yes, revoke it: ${productName} can no longer reach its server`,
    disconnect: "Disconnect…",
    confirmDisconnect: "Yes, sign out at the provider",
    signedInAs: (account: string) => `Signed in as ${account}`,
    signedOut:
      "Signed out at the provider: sign in again where the plugin asks",
    providerMayHold:
      "Disconnected. The provider may still hold the sign-in: remove it in your account there.",
    save: "Save",
    saving: "Saving…",
    cancel: "Cancel",
    refused: (code: string) => `Not saved (${code})`,
    notRevoked: (code: string) => `Not revoked (${code})`,
  },
  providers: {
    section: "Providers",
    lead: "Where the models come from. Keys are kept encrypted and never shown again.",
    add: "Add provider",
    connect: "Connect a model provider",
    none: "No model provider connected",
    noneHint: `${productName} needs one before a project can start.`,
    addLater: "You can add one later in Settings → Providers.",
    login: (label: string) => `Sign in with ${label} (subscription)`,
    loginConnection: (label: string) => `${productName} ${label} sign-in`,
    loginUnsupported: (label: string) =>
      `${productName} cannot sign in to ${label} yet.`,
    signIn: "Sign in",
    signInAgain: "Sign in again",
    waiting: "Waiting for sign-in…",
    timedOut: "The sign-in timed out.",
    notConnected: "Not connected",
    loginGroup: "Connect with a subscription",
    apiKeyGroup: "Connect providers via API key",
    dialogTitle: "Add a model provider",
    dialogLead:
      "Pick a provider, paste its key, and test it. It is saved once the test passes.",
    connectOne: (label: string) => `Connect ${label}`,
    keyLead: "Paste its API key and test it. It is saved once the test passes.",
    provider: "Provider",
    baseUrl: "Base URL",
    key: "API key",
    keyless: "Keyless",
    keylessHint: `For servers that need no API key; ${productName} sends a placeholder.`,
    custom: {
      tile: "Custom server",
      modelsUnreadable:
        "This provider's models could not be read, so nothing was saved.",
      tileHint: "Your own server, on the API it speaks.",
      baseUrlPlaceholder: "https://example.com/v1",
      addTitle: "Add a custom server",
      addLead: "Connect your own server. It is saved once the test passes.",
      name: "Name",
      api: "API type",
      apiLead: "Pick the API your server speaks.",
      apiPaths: {
        "openai-compatible": "/v1/chat/completions",
        "openai-responses": "/v1/responses",
        anthropic: "/v1/messages",
      },
      apiTips: {
        "openai-compatible":
          "OpenAI's chat format. vLLM, Ollama, LM Studio, llama.cpp and most hosted servers use it.",
        "openai-responses":
          "OpenAI's newer Responses format. OpenAI and a few servers that copy it use it.",
        anthropic:
          "Anthropic's Messages format. Anthropic and servers that copy it use it.",
      },
      tips: {
        name: `What this server is called in ${productName}.`,
        api: "The request format your server understands.",
        baseUrl: "The address requests go to, usually ending in /v1.",
        key: "The key your server asks for. Kept encrypted and never shown again.",
        modelId: "The exact model name your server expects.",
        modelName:
          "The name shown for the model. Leave it empty to show the model ID.",
        contextWindow: "How much text the model can read at once.",
        maxOutputTokens:
          "The most text it writes in one reply. It must be less than the context window.",
      },
      about: (label: string) => `About ${label}`,
      models: "Models",
      modelCount: (count: number) =>
        forCount(count, "1 model", `${count} models`),
      duplicateIds: "Each model needs its own model ID.",
      modelId: "Model ID",
      /** One of a model's fields, named with the model: "gpt-5 Context window". */
      modelField: (model: string, field: string) => `${model} ${field}`,
      modelName: "Name",
      optional: "Optional",
      contextWindow: "Context window",
      maxOutputTokens: "Output cap",
      addModel: "Add model",
      removeModel: (id: string) => `Remove ${id}`,
      keyAgain: "A new API type or base URL needs its key again, or Keyless.",
      editTitle: (label: string) => `Edit ${label}`,
      editLead:
        "Change its name or connection. A new API type, base URL or key is tested before it is saved.",
      options: (label: string) => `Options for ${label}`,
      edit: "Edit",
      remove: "Remove…",
      confirmRemove: "Yes, remove it",
      back: "Back",
      save: "Save",
      saving: "Saving…",
      savedState: "Saved",
      failedState: "Not saved",
      saved: (label: string) => `${label} saved`,
      removed: (label: string) => `${label} removed`,
    },
    test: "Test connection",
    testing: "Testing…",
    saved: (label: string) => `${label} connected`,
    status: {
      connected: "Connected",
      refused: "Key refused",
      unavailable: "Not reachable",
      unconfigured: "No key",
    },
    failed: {
      refused: "The provider refused this key. Check it and try again.",
      unavailable:
        "The provider did not answer with a model list. Check the URL and try again.",
      unconfigured: "The provider did not accept this key.",
    },
  },
  profiles: {
    section: "Profiles",
    lead: "A profile sets the model and effort of four tiers, and each role runs on one of them. Each project keeps the profile it started with.",
    newProfile: "New profile",
    editProfile: "Edit profile",
    editorLead: "Pick the provider, model and effort for each tier.",
    startFrom: "Start from",
    blank: "Blank",
    copyName: (label: string) => `${label} copy`,
    name: "Name",
    choose: "Pick…",
    save: "Save profile",
    yours: "Made by you.",
    active: "Active",
    use: "Use",
    edit: "Edit",
    delete: "Delete",
    detail: (label: string) => `What ${label} runs`,
    show: "Details",
    tier: (label: string) => `${label} tier`,
    usedBy: (roles: readonly string[]) => {
      if (roles.length === 0) return "No role uses this tier.";
      return `Used by ${roles.join(", ")}.`;
    },
    binding: (
      model: string,
      provider: string | null,
      effort: string | null,
    ) => {
      if (effort === null) {
        if (!provider) return model;
        return `${model} on ${provider}`;
      }
      if (!provider) return `${model}, ${effort.toLowerCase()} effort`;
      return `${model} on ${provider}, ${effort.toLowerCase()} effort`;
    },
    effortOption: (effort: string) => `${effort} effort`,
    unavailable:
      "Its provider is not connected, so a project cannot start on it.",
    unavailableOption: (label: string) => `${label} (not connected)`,
    provider: (tier: string) => `${tier} provider`,
    model: (tier: string) => `${tier} model`,
    effort: (tier: string) => `${tier} effort`,
    pick: "Model profile",
    replaceDefault: (name: string) =>
      `Do you want to make this your new default profile? It will replace ${name}.`,
    removedElsewhere:
      "This profile was deleted elsewhere. Close the editor or create a new profile.",
  },
  settings: {
    title: "Settings",
    /** The arrow beside the title, named for where it returns. */
    backTo: (place: string) => `Back to ${place}`,
    /** The key that goes back too, shown in the arrow's tooltip. */
    backKey: "Esc",
    sections: "Settings sections",
    tab: {
      providers: "Providers",
      profiles: "Profiles",
      preferences: "Preferences",
      plugins: "Plugins",
      collaborators: "Collaborators",
      secrets: "Secrets",
      about: "About",
    },
    about: {
      section: `About ${productName}`,
      lead: "One coordinator that brings in specialists to build, edit, improve or write anything.",
      openSource: "Open source",
      openSourceLead:
        "Work from others this product carries beyond its npm packages, whose licenses ship with them.",
      kind: {
        vendored: "Copied in",
        binary: "Binary",
        patched: "Patched",
      },
      unconfirmed: "License: see the original project",
    },
    preferences: {
      loading: "Reading your preferences…",
      lead: "New projects start with these. What you say in a project wins.",
      saving: "Saving…",
      saved: "Saved",
      failed: "Not saved",
      groups: {
        conversation: {
          title: "Conversation",
          lead: `How ${productName} talks with you`,
        },
        reviews: {
          title: "Reviews and approvals",
          lead: `When ${productName} waits for you`,
        },
        building: {
          title: "Building the app",
          lead: "Applies from the next build",
        },
      } satisfies Record<
        PreferenceGroup,
        { title: string; lead: string; tag?: string }
      >,
    },
    plugins: {
      loading: "Reading plugin settings…",
      readFailed: "Plugin settings could not be read. Try again.",
      enabled: "Enabled",
      switchName: (plugin: string, setting: string) => `${plugin}: ${setting}`,
      optional: (label: string) => `${label} (optional)`,
      add: "Add",
      addTo: (list: string) => `Add to ${list}`,
      remove: "Remove",
      removeRow: (row: string) => `Remove ${row}`,
      row: (position: number) => `Row ${String(position)}`,
      invalid: "No longer accepted. Change it.",
      invalidList: "An entry is no longer accepted",
      notAccepted: "Not accepted. Change it.",
      required: "Required",
      email: "Enter an email address",
      incomplete: "Not saved until each row is filled in",
    },
    appearance: {
      section: "Appearance",
      lead: "Saved in this browser",
      theme: "Theme",
      themeHint: `How ${productName} looks in this browser.`,
      themes: { light: "Light", system: "System", dark: "Dark" },
    },
    account: {
      section: "Account",
      email: "Email",
    },
    collaborators: {
      title: "Collaborators",
      lead: "Who works in this workspace, and what they may do.",
      /** The person's roles when they hold none by name. */
      member: "Member",
      roles: "Workspace roles",
      rolesHint: "What an invitation can grant.",
      noRoles: "None defined yet.",
      invite: "Invite a collaborator",
      inviteHint: "They appear here once they accept their link.",
      email: "Their email",
      emailPlaceholder: "name@example.com",
      role: "Role",
      chooseRole: "Choose a role…",
      inviteAction: "Invite",
      inviting: "Inviting…",
      nothingToInvite:
        "No roles are defined yet, so there is nothing to invite into.",
      open: "Open invitations",
      openHint: "Each is a link the invited person accepts from.",
      pending: "pending",
      /** How long an open invitation's link still works. */
      daysLeft: (days: number) =>
        `${String(days)} day${days === 1 ? "" : "s"} left`,
      expired: "expired",
      /** The invitation just made: who it is for, their link, and whether an email went out. */
      invited: (email: string, link: string, emailed: boolean) =>
        `Invitation created for ${email}. Their link: ${link}${emailed ? " — an email was sent." : " — email delivery is not configured; share the link yourself."}`,
      revoke: "Revoke",
      directoryNote:
        "A full member directory is not part of this workspace yet, so only you and open invitations are shown.",
      refused: INVITATION_REFUSALS,
      failed: "That did not go through. Try again.",
    },
  },
  /** The page an invitation link opens. */
  invitation: {
    title: "You're invited",
    opening: "Opening the invitation…",
    unreadable: "This invitation could not be read",
    askAgain: "Ask the person who invited you for a fresh link.",
    invitedBy: "Invited by",
    workspace: "Workspace",
    role: "Role",
    email: "Email",
    stateLabel: "State",
    /** Where the invitation stands. */
    state: {
      pending: "Pending",
      activated: "Accepted",
      expired: "Expired",
      revoked: "Revoked",
    },
    closed: (state: string) =>
      `This invitation is ${state}. Ask the person who invited you for a new one.`,
    signInFirst: "Sign in first",
    signInLead:
      "Accepting needs an account. Sign in or create one, then come back to this link.",
    accept: "Accept the invitation",
    accepting: "Accepting…",
    welcome: "Welcome in",
    member: (role: string | null) =>
      `You are now a member of this workspace${role === null ? "" : ` with the ${role} role`}.`,
    openProjects: "Go to your projects",
  },
  problemReport: {
    title: "Report a problem",
    about: "About problem reports",
    dismiss: "Dismiss",
    hint: "Copies a short summary or downloads a redacted JSON trace. Never includes secrets.",
    copySummary: "Copy summary",
    copied: "Summary copied.",
    copyFailed: "Could not copy the summary.",
    downloadTrace: "Download trace",
    downloading: "Preparing trace…",
    downloaded: "Trace downloaded.",
    downloadFailed: "Could not prepare the trace.",
  },
} as const;

export type SettingsTab = keyof typeof wording.settings.tab;
