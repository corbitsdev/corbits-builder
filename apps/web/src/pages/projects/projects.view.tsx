import { useRef, type DragEvent, type ReactNode } from "react";
import {
  AttachmentDropZone,
  PromptInput,
  PromptInputModelSelect,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputToolbar,
} from "@corbits/react-ui";
import { wording } from "../../config.ts";
import { Button, EntryHeading } from "../../components/primitives.tsx";
import { pastedFiles } from "../../components/composer/pasted-files.ts";
import { Dictated } from "../../components/dictation/dictation.jsx";
import { FolderRow } from "../../components/composer/folder-row.tsx";
import { Composer } from "../../components/composer/composer.tsx";
import { useWordsRow } from "../../components/composer/composer-rows.ts";
import {
  ComposerAttachButton,
  ComposerAttachmentStrip,
} from "../../components/composer/composer-attachments.tsx";
import { ProjectCards } from "./project-library.view.tsx";
import { ExistingProjectDialog } from "./existing-project-dialog.view.tsx";
import { RefusedFolderDialog } from "./refused-folder-dialog.view.tsx";
import { ImportDialog } from "./import-dialog.view.tsx";
import { mayBeExport, soleDrop } from "./dropped.ts";
import type { ProjectsViewProps, StartingRoomProps } from "./projects.types.ts";
import styles from "./projects.module.css";

export type { StartingRoomProps };

function ImportActions({
  activity,
  busy,
  onImportFile,
  folderImport,
}: Pick<ProjectsViewProps, "activity" | "onImportFile" | "folderImport"> & {
  busy: boolean;
}) {
  const importInput = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        loading={activity === "importing"}
        disabled={busy}
        title={wording.importProject.source}
        onClick={() => importInput.current?.click()}
      >
        {wording.importProject.action}
      </Button>
      <input
        ref={importInput}
        type="file"
        accept=".zip,application/zip,.json,application/json"
        hidden
        aria-label={wording.importProject.source}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onImportFile(file);
        }}
      />
      {folderImport === null ? null : (
        <FolderImportAction {...folderImport} busy={busy} />
      )}
    </>
  );
}

function FolderImportAction({
  busy,
  onPick,
  onFiles,
}: NonNullable<ProjectsViewProps["folderImport"]> & { busy: boolean }) {
  const folderInput = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        title={wording.importProject.folderSource}
        onClick={onPick ?? (() => folderInput.current?.click())}
      >
        {wording.importProject.folderAction}
      </Button>
      <input
        ref={folderInput}
        type="file"
        {...{ webkitdirectory: "" }}
        multiple
        hidden
        aria-label={wording.importProject.folderSource}
        onChange={(event) => {
          if (event.target.files === null) return;
          const listed = [...event.target.files];
          event.target.value = "";
          onFiles(listed);
        }}
      />
    </>
  );
}

function RecentProjectsSection({
  recent,
  onOpenLibrary,
  onOpenProject,
  onCoverNear,
  menu,
  imports,
}: Pick<
  ProjectsViewProps,
  "recent" | "onOpenLibrary" | "onOpenProject" | "onCoverNear" | "menu"
> & {
  /** The ways to bring a project in, which sit with the way to the rest of them. */
  imports: ReactNode;
}) {
  // With no project yet there is no row to head, so the imports stand alone under the prompt.
  if (recent.length === 0)
    return <div className={styles.actions}>{imports}</div>;
  return (
    <section className={styles.recent} aria-labelledby="recent-title">
      <div className={styles.recentHead}>
        <h2 id="recent-title" className={styles.recentTitle}>
          {wording.shell.recentProjects}
        </h2>
        <div className={styles.recentActions}>
          {imports}
          <Button variant="outline" size="sm" onClick={onOpenLibrary}>
            {wording.shell.allProjects}
          </Button>
        </div>
      </div>
      <ProjectCards
        className={styles.recentCards}
        projects={recent}
        layout="grid"
        stages={false}
        onOpen={onOpenProject}
        onCoverNear={onCoverNear}
        menu={menu}
      />
    </section>
  );
}

/**
 * Takes a drop that means something other than files to attach, ahead of the drop zone inside: a
 * folder, which a refused one can be swapped for this way, and an export.
 */
function projectDrops({
  busy,
  onDropFolder,
  onDropExport,
  drafting,
}: Pick<ProjectsViewProps, "onDropFolder" | "onDropExport"> & {
  busy: boolean;
  /** Something is typed or attached, which opening an export would lose. */
  drafting: boolean;
}) {
  return {
    onDragOver: (event: DragEvent) => {
      if (busy || onDropFolder === null) return;
      if (event.dataTransfer.types.includes("Files")) event.preventDefault();
    },
    onDropCapture: (event: DragEvent) => {
      if (busy) return;
      const dropped = soleDrop(event.dataTransfer);
      if (dropped === null) return;
      const take = dropped.folder
        ? onDropFolder
        : mayBeExport(dropped.file) && !drafting
          ? onDropExport
          : null;
      if (take === null) return;
      event.preventDefault();
      take(dropped.file);
    },
  };
}

function IdeaComposer({
  idea,
  onIdeaChange,
  attachments,
  onStart,
  canStart,
  projectFolder,
  closed,
  profiles,
  profile,
  onProfileChange,
}: Pick<
  ProjectsViewProps,
  | "idea"
  | "onIdeaChange"
  | "attachments"
  | "onStart"
  | "canStart"
  | "projectFolder"
  | "profiles"
  | "profile"
  | "onProfileChange"
> & { closed: boolean }) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const wordsRow = useWordsRow(textareaRef, idea);
  const ready = canStart && idea.trim() !== "";
  return (
    <Composer
      variant="page"
      foot={projectFolder === null ? null : <FolderRow {...projectFolder} />}
    >
      <ComposerAttachmentStrip
        files={attachments.files}
        inputRef={textareaRef}
        onRemove={attachments.onRemove}
      />
      <Dictated
        onValueChange={onIdeaChange}
        onSubmit={() => {
          if (ready) onStart();
        }}
        disabled={closed}
      >
        {({ mic, stop, submit, active, submitting }) => (
          <PromptInput
            value={idea}
            onValueChange={(next) => {
              stop();
              onIdeaChange(next);
            }}
            onSubmit={submit}
            canSubmit={ready || active}
            status="ready"
            disabled={closed}
            data-words={wordsRow}
          >
            <ComposerAttachButton onAdd={attachments.onAdd} />
            <PromptInputTextarea
              ref={textareaRef}
              onPaste={(event) => {
                const pasted = pastedFiles(event.clipboardData);
                if (closed || pasted.length === 0) return;
                event.preventDefault();
                attachments.onAdd(pasted);
              }}
              placeholder={wording.newProject.placeholder}
            />
            <PromptInputToolbar>
              {profile === undefined ? null : (
                <PromptInputModelSelect
                  label={wording.profiles.pick}
                  models={[...profiles]}
                  value={profile}
                  onValueChange={onProfileChange}
                />
              )}
              {mic}
              <PromptInputSubmit
                className="ms-auto"
                aria-busy={submitting || undefined}
              />
            </PromptInputToolbar>
          </PromptInput>
        )}
      </Dictated>
    </Composer>
  );
}

export function ProjectsView(props: ProjectsViewProps) {
  const {
    activity,
    sidebar,
    idea,
    onIdeaChange,
    followUp,
    onFollowUpChange,
    onStart,
    profiles,
    profile,
    onProfileChange,
    importReview,
  } = props;
  const busy = activity !== "idle";
  // Nothing can start in a refused folder, so the box closes with the words kept in it.
  const closed =
    busy ||
    (props.projectFolder !== null && props.projectFolder.refusal !== null);

  if (activity === "starting")
    return (
      <div className={styles.starting} data-slot="starting-room">
        {props.renderStarting({
          title: idea.trim(),
          opening: idea.trim(),
          status: wording.newProject.starting,
          draft: { value: followUp, onValueChange: onFollowUpChange },
          sidebar,
        })}
      </div>
    );

  return (
    <>
      <div
        className={styles.homePage}
        data-slot="home-page"
        {...projectDrops({
          busy,
          onDropFolder: props.onDropFolder,
          onDropExport: props.onDropExport,
          drafting: idea.trim() !== "" || props.attachments.files.length > 0,
        })}
      >
        <AttachmentDropZone
          className={styles.dropArea}
          onFiles={props.attachments.onAdd}
          disabled={closed}
          label={wording.conversation.dropFiles}
        >
          <section
            className={styles.newProject}
            aria-labelledby="new-project-title"
          >
            <EntryHeading
              id="new-project-title"
              title={wording.newProject.title}
              lead={wording.newProject.lead}
              centered
            />
            <IdeaComposer
              idea={idea}
              onIdeaChange={onIdeaChange}
              attachments={props.attachments}
              onStart={onStart}
              canStart={props.canStart}
              projectFolder={props.projectFolder}
              closed={closed}
              profiles={profiles}
              profile={profile}
              onProfileChange={onProfileChange}
            />
            <RecentProjectsSection
              recent={props.recent}
              onOpenLibrary={props.onOpenLibrary}
              onOpenProject={props.onOpenProject}
              onCoverNear={props.onCoverNear}
              menu={props.menu}
              imports={
                <ImportActions
                  activity={activity}
                  busy={busy}
                  onImportFile={props.onImportFile}
                  folderImport={props.folderImport}
                />
              }
            />
          </section>
        </AttachmentDropZone>
      </div>
      {/* Outside the page's drop area: a drop on a dialog would reach it through the React tree. */}
      {importReview === null ? null : (
        <ImportDialog review={importReview} busy={busy} />
      )}
      {props.existingProject === null ? null : (
        <ExistingProjectDialog {...props.existingProject} />
      )}
      {props.refusedFolder === null ? null : (
        <RefusedFolderDialog {...props.refusedFolder} />
      )}
    </>
  );
}
