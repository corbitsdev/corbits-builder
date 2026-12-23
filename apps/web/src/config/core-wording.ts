import {
  DOCUMENTS_DIRECTORY,
  type AppFolderAdmissionRefusal,
  type FolderImportRefusal,
} from "@corbits-builder/schemas/app-files";
import type { AppFolderHolder } from "@corbits-builder/schemas/project";
import { productName, sandboxModes, withSubject } from "./shared.ts";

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

const AS_PROJECT = `Import as ${productName} project`;

// Why a folder can't become a project's place of work or be imported as a project, one sentence per
// refusal code, each naming the next move where there is one.
const FOLDER_REFUSALS: Record<
  AppFolderAdmissionRefusal | FolderImportRefusal,
  string | ((found: string) => string)
> = {
  unsupported_server: `Working in a folder needs the ${productName} desktop app on a Mac.`,
  missing: "Can't find that folder. Pick it again.",
  not_directory: "That's a file, not a folder. Pick a folder.",
  home_or_ancestor: `${productName} can't work on your home folder or a folder that contains it. Pick a project folder inside your home folder or one that doesn't contain it.`,
  outside_home: "The projects folder must be inside your home folder.",
  overlaps_data: `This folder holds, or is inside, ${productName}'s own data. Pick another folder.`,
  overlaps_project: `This folder, or one inside or around it, already has a ${productName} project. Pick another folder.`,
  not_writable: `${productName} cannot write to this folder. Change its permissions or pick another folder.`,
  not_builders: (found) =>
    `This folder has a ${found} folder that ${productName} didn't make. Rename or move it, then try again.`,
  project_file_missing: `This folder holds no ${productName} project file. Untick "${AS_PROJECT}" to start a new project in it.`,
  duplicate_document_kind:
    "The project file has two documents of one kind, so it can't be imported.",
};
// How the picked folder relates to a project that already exists, given its name and what it is.
const EXISTING_PROJECT: Record<
  AppFolderHolder["relation"],
  (title: string, kind: string) => string
> = {
  same: (title, kind) => `“${title}” is ${kind}.`,
  inside: (title, kind) => `This folder contains “${title}”, ${kind}.`,
  contains: (title, kind) => `This folder is inside “${title}”, ${kind}.`,
};

/** The sentence for a refusal; `found` is the folder it names, when it names one. */
const folderRefusal = (
  code: AppFolderAdmissionRefusal | FolderImportRefusal,
  found = "working",
): string => {
  const sentence = FOLDER_REFUSALS[code];
  return typeof sentence === "string" ? sentence : sentence(found);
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

export const coreWording = {
  builtBy: { label: "Built by Corbits.dev", href: "https://corbits.dev" },
  auth: {
    signUpHeading: "Create your account",
    signInHeading: "Welcome back",
    haveAccount: "Already have an account?",
    noAccount: "No account yet?",
    createAccount: "Create account",
    nameLabel: "Name",
    namePlaceholder: "Ada Lovelace",
    emailLabel: "Email",
    emailPlaceholder: "you@example.com",
    passwordLabel: "Password",
    passwordHint: (min: number) => `At least ${String(min)} characters.`,
    signInAction: "Sign in",
    signingIn: "Signing in…",
    signUpAction: "Create account",
    signingUp: "Creating account…",
    passwordTooShort: (min: number) =>
      `Use at least ${String(min)} characters for the password.`,
    unreachable: "Connection failed. Try again.",
    signIn: {
      failed:
        "We could not sign you in just now—double-check your details and try again, or report this issue.",
      noUser:
        "We could not sign you in just now—double-check your details and try again, or report this issue.",
    },
    signUp: {
      failed: "Could not create the account.",
      noUser: "Could not create the account. Try again.",
    },
    signOutFailed: "Could not sign out.",
    noWorkspace: "You are not a member of any workspace yet.",
    accountUnreadable:
      "We could not load your account right now. Try again, or report this issue.",
  },
  server: {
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
        "Could not read that request—ask for a fresh one in chat.",
      artifact_ask_coordinator_unavailable:
        "Still starting up—wait a moment and submit your decision again.",
      artifact_ask_bytes_unavailable:
        "That document is not available to review yet.",
      artifact_decision_invalid: "That decision could not be read.",
      artifact_decision_native_proof_unavailable:
        "That decision cannot be confirmed right now.",
      project_archived: "This project is archived. Restore it to make changes.",
      stale_revision:
        "The project changed while you were working. Reopen it and try again.",
      artifact_ref_stale:
        "A newer version of this document is ready. Read that one, then approve it.",
      documents_not_written: `Nothing was deleted, because ${productName} couldn't save the documents to the project's folder. Check the folder's permissions, or move it away to delete the project without saving them.`,
      removal_changed:
        "What must be done before deleting this project has changed, so nothing was deleted.",
      removal_started: "A removal of this project is under way.",
      work_running: "An agent is working. Stop it, or wait for it to finish.",
      project_busy: "The project is busy right now. Try again in a moment.",
      coordinator_capacity_full:
        "This machine has reached its active project limit. Archive an older project to free up space, then try again.",
    } as Record<string, string>,
    /** A failure recorded by Core, by its `Failure.code`. */
    core: {
      unauthorized:
        "Your model provider rejected the API key or permission. Check your provider in Settings, then try again.",
      "rate-limited":
        "Your model provider hit its rate limit or quota. Wait a moment or check your billing, then try again.",
      "provider-error":
        "The model provider had a service error. Try again in a moment.",
      "context-overflow":
        "This conversation is too long for the model. Shorten your message or choose another model in Settings.",
      "invalid-request":
        "The model provider rejected the request. Check your model settings, then try again.",
      "not-found":
        "The server could not find a required credential or resource. Check your Settings, then try again.",
      denied:
        "That action did not have permission. Check your permissions and try again.",
      interrupted: "The reply stopped because the server restarted. Try again.",
      "max-turns":
        "Builder reached its step limit before finishing. Send a follow-up message to continue.",
      "director-error":
        "Something went wrong while preparing the reply. Try again in a moment.",
      "too-large":
        "The message or attached files are too large. Shorten your message or remove large files, then try again.",
    } as Record<string, string>,
    /** A failure by its HTTP status, where no code says more. */
    status: {
      signIn: "You need to sign in again.",
      notFound: "That is not available.",
      slow: "That is taking too long. Try again.",
      busy: "That is still being updated. Try again.",
      serverError: "The server hit an error. Try again in a moment.",
      unreachable: "The server could not be reached. Try again.",
    },
  },
  boot: {
    starting: "Starting…",
    slow: "Still starting. This takes longer the first time.",
  },
  /** While the server cannot be reached: the app waits on its loading screen and retries. */
  loading: `${productName} is loading…`,
  /** The tick on the menu item already on show, as a screen reader names it. */
  shownMark: "Shown",
  /** Between keys a tooltip offers, any one of which does it: "Enter or →". */
  keyHint: { or: "or" },
  action: {
    archive: "Archive",
    confirmArchive: "Yes, archive it",
    cancel: "Cancel",
    close: "Close",
    closeHint: "Close (Esc)",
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
    delete: "Delete",
    reopen: "Reopen",
  },
  documentTab: DOCUMENT_TABS,
  /** Clean sidebar labels for standard deliverable kinds. */
  deliverableFileLabels: {
    problem_brief: "Problem brief",
    product_requirements: "Product requirements",
    build_plan: "Build plan",
    user_manual: "User manual",
  } as Record<string, string>,
  documentRetryFailed: "The project could not be read. Try again.",
  liveApp: {
    frameTitle: "The running preview",
    loading: "Loading preview…",
    readFailed: "Could not load the preview. Try again.",
    notBuilt:
      "Your app preview will appear here as soon as the first build is ready.",
    phase: {
      installing: "Installing the packages it needs",
      starting: "Starting it",
    },
    filedVersion: (version: number) => `App v${String(version)}`,
    savedWork: (commit: string) => `Latest saved work (${commit.slice(0, 7)})`,
    stopped: "It is stopped.",
    stoppedNote: "Nothing is running it right now.",
    failed:
      "Your app could not start right now. Check the output below, ask in chat to fix it, or report this issue.",
    restarts: "It starts again when its files next change.",
    lastOutput: "Its last output",
    unavailable: "Preview of your app is not available right now.",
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
    /** A filed folder, such as a design or a deck, as a zip of its files. */
    downloadFolder: "Download as a zip",
    shareFolder: "Share as a zip",
    downloadSheet: "Download as CSV",
    shareSheet: "Share as CSV",
    downloaded: (name: string, version: number) =>
      `Downloaded ${name}, version ${String(version)}.`,
    downloadedManual: (name: string) => `Downloaded ${name}.`,
    shareReady: (name: string) => `${name} is ready to share.`,
    shareNow: "Share now",
  },
  /** The pane beside the conversation where documents open. */
  documentPane: {
    label: "Documents",
    /** The pane before anything is filed in it. */
    empty:
      "Your documents, designs and previews appear here as they are ready.",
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
    approving: (version: number) => `Approving v${String(version)}…`,
    approvingLabel: (version: number) => `Approving version ${String(version)}`,
    approved: (version: number) => `Approved v${String(version)}`,
    approvedLabel: (version: number, at: string | undefined) =>
      withSubject(
        at,
        `Version ${String(version)} is approved`,
        (approvedAt) =>
          `Version ${String(version)} was approved on ${new Date(approvedAt).toLocaleString()}`,
      ),
    cardApprove: "Approve",
    cardLooksGood: "Looks good",
    cardApproveLabel: (document: string) => `Approve ${document}`,
    cardLooksGoodLabel: (document: string) => `Looks good: ${document}`,
    /** The version, as a tag beside the document's name. */
    cardVersion: (version: number) => `v${String(version)}`,
    /** Beside the heading when the card shows the document's shorthand. */
    cardSummary: "summary",
    cardRead: "Read full document",
    failed:
      "Could not save your changes just now—your draft is still intact. Try again, or report this issue if it keeps happening.",
  },
  newProject: {
    title: "What do you want to make today?",
    lead: "Plan, design, build, and publish software from one conversation.",
    placeholder: "Describe your idea, or attach a file…",
    starting: "Starting your project…",
    createFailed: "The project could not be created.",
  },
  appVersion: {
    current: (version: number) => `Downloaded version ${String(version)}.`,
    saved: "Downloaded the saved code.",
    forbidden:
      "Downloaded the saved code. You can view this project but not save a new version of its code.",
    elsewhere:
      "Downloaded the saved code. The working copy cannot be read from here, so its current code is not in it.",
    failed:
      "Downloaded the saved code. The latest changes could not be included.",
    held: `Downloaded the saved code. The coder's work in this folder is unfinished, so changes since the last save aren't in it. Ask ${productName} to finish or save that work, then download again.`,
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
  /** The row under the prompt box: which folder a project works in, and how its coder runs. */
  projectFolder: {
    newFolder: "New folder",
    newFolderIn: (path: string) => `New folder in ${path}`,
    chooseFolder: "Choose folder…",
    folderMenu: (label: string) => `Folder: ${label}`,
    asProject: AS_PROJECT,
    /** Said while the offer is unticked. */
    asProjectHint: `The documents in \`${DOCUMENTS_DIRECTORY}/\` will be replaced.`,
    noGit: `This folder is not a git repository. ${productName} cannot revert the coder's changes. Run \`git init\` and commit first.`,
    folderRefusal,
    /** Titles the reason a picked folder was not switched to. */
    cannotUse: "This folder can't be used",
    /** The offer for a folder that holds files and no project file, and what its info mark says. */
    analyze: `Convert to a ${productName} project`,
    analyzeInfo: `${productName} will inspect this project and create a problem brief and product requirements`,
    aboutAnalyze: "About converting this folder",
    /** Another project already has the picked folder, so the page offers to go to that one. */
    existing: {
      title: (action: string, title: string) => `${action} “${title}”?`,
      said: (
        title: string,
        relation: AppFolderHolder["relation"],
        archived: boolean,
      ) =>
        EXISTING_PROJECT[relation](
          title,
          `an ${archived ? "archived" : "existing"} ${productName} project`,
        ),
      open: "Open",
      restoring: "Restoring…",
      restoreFailed: (title: string, reason: string) =>
        `“${title}” could not be restored. ${reason}`,
    },
    notInspected: `${productName} could not inspect this folder. Pick it again.`,
    sandbox: {
      ...sandboxModes,
      menu: (mode: string) => `Sandbox: ${mode}`,
      stopsCoder: "Switching to Sandboxed stops a coder that is running.",
      changeFailed: "The sandbox mode could not be changed. Try again.",
    },
  },
  deleteProject: {
    title: (title: string) => `Delete “${title}”?`,
    reading: "Reading the project…",
    readFailed: "The project could not be read, so it can't be deleted.",
    /** What goes with a project that works in a folder of the person's. */
    folderGoes:
      "This permanently deletes the conversation, approvals and saved versions.",
    folderStays: (path: string) =>
      `The code and documents stay in ${path}. You can import that folder later as a new project.`,
    folderMissing: (path: string) =>
      `${path} can't be found, so the latest documents can't be saved there and will be lost.`,
    /** What goes with a project whose files the server keeps. */
    allGoes:
      "This permanently deletes the conversation, documents, approvals and code. To keep a copy, export the project first.",
    /** What must be dealt with first: what an action of Builder's clears, then what none can. */
    before: `Before this project is deleted, ${productName} will perform the following actions:`,
    cannotDo: `Things that ${productName} cannot do:`,
    confirm: "Delete project",
    /** Deletes the project with everything listed left as it is. */
    confirmAnyway: "Delete anyway",
    /** What deleting with something listed leaves to the person. */
    anywayLeaves:
      "“Delete anyway” only deletes the project and leaves everything listed as it is. An app that is online stays online and keeps its costs, and you have to take it down yourself.",
    deleting: "Deleting…",
    failed: "The project could not be deleted. Try again.",
    /** What starting does, under what is listed. */
    startLead: "You will be taken to the project to proceed with the removal.",
    startRestores: "Starting restores the project.",
    start: "Start removal",
    starting: "Starting…",
    startFailed: "The removal could not be started. Try again.",
  },
  /** A removal under way, from its start until the project is deleted or the removal cancelled. */
  removal: {
    badge: {
      removing: "Removing",
      blocked: "Removal not finished",
      ready: "Ready to delete",
    },
    progress: (done: number, all: number) =>
      `Removing: ${String(done)} of ${String(all)} done.`,
    signIn: "Removing: waiting for your sign-in.",
    blocked: (left: number) => `Removal not finished: ${String(left)} left.`,
    ready: "Ready to delete.",
    showLeft: "Show what is left",
    cancel: "Cancel removal",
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
      `Code: ${files} files, ${size}. It is filed as the project's code, and work on the project starts from it.`,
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
    sidebar: "Workspace",
    connectModel: "Connect a model",
    recent: "Recent",
    recentProjects: "Recent projects",
    allProjects: "All projects",
    home: "Home",
    showSidebar: "Show sidebar",
    hideSidebar: "Hide sidebar",
    sidebarShortcut: { mac: "⌘\\", other: "Ctrl+\\" },
    openProjects: "Open projects",
    closeTab: (title: string) => `Close ${title}`,
    projectActions: "Project actions",
    tabState: {
      question: (title: string) => `${title}, has a question for you`,
      approval: (title: string) => `${title}, has a document to approve`,
      error: (title: string) => `${title}, stopped and needs you`,
      working: (title: string) => `${title}, working`,
      done: (title: string) => `${title}, done`,
    },
  },
  projectShell: {
    sidebar: "Project",
    stepState: {
      to_do: "to do",
      running: "running",
      needs_you: "needs you",
      done: "done",
      failed: "stopped",
      declined: "declined",
    },
    plan: "Plan",
    stepNow: {
      working: "Working",
      needsYou: "Waiting on you",
      stoppedNeedsReview: "Stopped · Review needed",
      stopped: "Stopped",
      skipped: "Skipped",
    },
    pausesFirst: "pauses for you before it starts",
    skipped: "skipped",
    preview: "Preview",
    userManual: "User manual",
    files: "Files",
    settings: "Settings",
  },
  projectLoadFailure: {
    title: "This project could not be opened",
    lead: "We could not open this project right now. Try again, head back to your projects, or report this issue so we can take a look.",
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
      "All projects in this workspace. Archived projects stay under Archived until you restore them.",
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
    emptyLead: "Describe what you want to build to start your first project.",
    allArchivedTitle: "Every project is archived",
    allArchivedLead: "Restore one from Archived, or start a new project.",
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
  room: {
    modalFallbackTitle: "Dialog",
  },
  feedback: {
    open: "Share technical feedback",
    button: "Feedback",
    lead: "Download a bundle that helps the Corbits team investigate an issue.",
    expected: "What was the desired outcome?",
    expectedPlaceholder:
      "Describe what you were doing and what was the desired or expected outcome",
    happened: "What actually happened?",
    happenedPlaceholder:
      "Describe the problem, bug or incorrect behavior you've encountered instead",
    details: "Details",
    detailsTip:
      "Details contain versions, ids, run states and recent errors. No secrets or transcripts are included, and they're safe to paste anywhere.",
    openedAt: (time: string) => `Form opened ${time}`,
    reading: "Reading the server's state…",
    readFailed:
      "The server state could not be read. Debug bundle is unavailable.",
    recentErrors: (count: number) =>
      count === 1
        ? "Includes 1 recent error."
        : `Includes ${String(count)} recent errors.`,
    copy: "Copy details",
    copied: "Copied",
    copyFailed: "Could not copy. Select the details above and copy them.",
    copyEnvironment: "Copy the environment details",
    copyVersion: "Copy the version",
    version: (version: string) => `Builder v${version}`,
    bundle: "Download debug bundle",
    bundleNote: "Secret values are removed from the bundle.",
    bundleFailed: "The debug bundle could not be made.",
    bundleDenied: "Only workspace owners and admins can download the bundle.",
  },
  tray: {
    label: `${productName} projects`,
    unsent: `That answer was not sent. Try again, or open ${productName}.`,
    stopped: "Stopped",
    empty: "Nothing needs you",
    signedOut: `Open ${productName} to sign in.`,
    openBuilder: `Open ${productName}`,
    quit: `Quit ${productName}`,
  },
} as const;
