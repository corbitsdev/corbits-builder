import { useRef, type RefObject } from "react";
import { Plus } from "lucide-react";
import {
  Attachment,
  AttachmentDropZone,
  AttachmentInfo,
  AttachmentPreview,
  AttachmentRemove,
  Attachments,
  Checkbox,
  PromptInput,
  PromptInputButton,
  PromptInputModelSelect,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputToolbar,
  ShimmerText,
} from "@corbits/react-ui";
import { wording } from "../../config.ts";
import { Banner, Button } from "../../components/ui/components.jsx";
import { Dictated } from "../../components/dictation/dictation.jsx";
import { Composer } from "../../components/composer/composer.tsx";
import { ProjectCards } from "./project-library.view.tsx";
import type { ProjectsViewProps, StartingRoomProps } from "./projects.types.ts";
import styles from "./projects.module.css";

export type { StartingRoomProps };

function ImportActions({
  activity,
  busy,
  onImportFile,
  onPickFolder,
  onImportFolderFiles,
}: Pick<
  ProjectsViewProps,
  "activity" | "onImportFile" | "onPickFolder" | "onImportFolderFiles"
> & { busy: boolean }) {
  const importInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  return (
    <div className={styles.actions}>
      {activity === "starting" ? (
        <ShimmerText role="status">{wording.newProject.starting}</ShimmerText>
      ) : null}
      <Button
        variant="link"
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
      <Button
        variant="link"
        disabled={busy}
        title={wording.importProject.folderSource}
        onClick={onPickFolder ?? (() => folderInput.current?.click())}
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
          onImportFolderFiles(listed);
        }}
      />
    </div>
  );
}

function ApprovalsBanner({
  approvals,
}: {
  approvals: NonNullable<ProjectsViewProps["approvals"]>;
}) {
  return (
    <Banner
      tone="warning"
      title={wording.importProject.marksApproved(
        approvals.fileName,
        approvals.documents,
      )}
    >
      <p>{wording.importProject.approvalsLead}</p>
      <div className={styles.importActions}>
        <Button variant="primary" onClick={() => approvals.onImport(true)}>
          {wording.importProject.withApprovals}
        </Button>
        <Button onClick={() => approvals.onImport(false)}>
          {wording.importProject.withoutApprovals}
        </Button>
        <Button variant="ghost" onClick={approvals.onCancel}>
          {wording.action.cancel}
        </Button>
      </div>
    </Banner>
  );
}

function RecentProjectsSection({
  recent,
  onOpenLibrary,
  onOpenProject,
  onCoverNear,
  menu,
}: Pick<
  ProjectsViewProps,
  "recent" | "onOpenLibrary" | "onOpenProject" | "onCoverNear" | "menu"
>) {
  if (recent.length === 0) return null;
  return (
    <section className={styles.recent} aria-labelledby="recent-title">
      <div className={styles.recentHead}>
        <h2 id="recent-title" className={styles.recentTitle}>
          {wording.shell.recentProjects}
        </h2>
        {onOpenLibrary === undefined ? null : (
          <Button variant="outline" size="sm" onClick={onOpenLibrary}>
            {wording.shell.allProjects}
          </Button>
        )}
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

function StagedAttachments({
  files,
  inputRef,
  onRemove,
}: {
  files: ProjectsViewProps["attachments"]["files"];
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onRemove: (id: string) => void;
}) {
  if (files.length === 0) return null;
  return (
    <div className={styles.attachments} data-slot="composer-attachments">
      <Attachments
        variant="stack"
        expanded
        total={files.length}
        returnFocusTo={inputRef}
      >
        {files.map((item) => (
          <Attachment key={item.id} data={item}>
            <AttachmentPreview />
            <AttachmentInfo />
            <AttachmentRemove onClick={() => onRemove(item.id)} />
          </Attachment>
        ))}
      </Attachments>
    </div>
  );
}

function AttachButton({ onAdd }: { onAdd: (files: ArrayLike<File>) => void }) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          if (event.target.files !== null) onAdd(event.target.files);
          event.target.value = "";
        }}
      />
      <PromptInputButton
        data-attach=""
        aria-label={wording.attach.add}
        title={wording.attach.add}
        onClick={() => fileInputRef.current?.click()}
      >
        <Plus size={16} aria-hidden="true" />
      </PromptInputButton>
    </>
  );
}

function IdeaComposer({
  idea,
  onIdeaChange,
  attachments,
  onStart,
  busy,
  profiles,
  profile,
  onProfileChange,
}: Pick<
  ProjectsViewProps,
  | "idea"
  | "onIdeaChange"
  | "attachments"
  | "onStart"
  | "profiles"
  | "profile"
  | "onProfileChange"
> & { busy: boolean }) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  return (
    <Composer variant="page">
      <AttachmentDropZone
        onFiles={attachments.onAdd}
        disabled={busy}
        label={wording.conversation.dropFiles}
      >
        <StagedAttachments
          files={attachments.files}
          inputRef={textareaRef}
          onRemove={attachments.onRemove}
        />
        <Dictated onValueChange={onIdeaChange} disabled={busy}>
          {(mic, stopDictation) => (
            <PromptInput
              value={idea}
              onValueChange={(next) => { stopDictation(); onIdeaChange(next); }}
              onSubmit={() => { stopDictation(); onStart(); }}
              status="ready"
              disabled={busy}
            >
              <AttachButton onAdd={attachments.onAdd} />
              <PromptInputTextarea
                ref={textareaRef}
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
                <PromptInputSubmit className="ms-auto" />
              </PromptInputToolbar>
            </PromptInput>
          )}
        </Dictated>
      </AttachmentDropZone>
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
    approvals,
    folder,
  } = props;
  const busy = activity !== "idle";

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
    <div className={styles.homePage} data-slot="home-page">
      <section
        className={styles.newProject}
        aria-labelledby="new-project-title"
      >
        <hgroup className={styles.head}>
          <h1 id="new-project-title">{wording.newProject.title}</h1>
          <p>{wording.newProject.lead}</p>
        </hgroup>
        <IdeaComposer
          idea={idea}
          onIdeaChange={onIdeaChange}
          attachments={props.attachments}
          onStart={onStart}
          busy={busy}
          profiles={profiles}
          profile={profile}
          onProfileChange={onProfileChange}
        />
        <ImportActions
          activity={activity}
          busy={busy}
          onImportFile={props.onImportFile}
          onPickFolder={props.onPickFolder}
          onImportFolderFiles={props.onImportFolderFiles}
        />
        {approvals === null ? null : <ApprovalsBanner approvals={approvals} />}
        {folder === null ? null : <FolderBanner {...folder} busy={busy} />}
        <RecentProjectsSection
          recent={props.recent}
          onOpenLibrary={props.onOpenLibrary}
          onOpenProject={props.onOpenProject}
          onCoverNear={props.onCoverNear}
          menu={props.menu}
        />
      </section>
    </div>
  );
}

function FolderBanner({
  reading: {
    title,
    folderName,
    code,
    found,
    toWrite,
    empty,
    warnings,
    leaveOut,
  },
  busy,
  onLeaveOut,
  onImport,
  onCancel,
}: NonNullable<ProjectsViewProps["folder"]> & { busy: boolean }) {
  const text = wording.importProject;
  const codeLine =
    code === null ? text.folderNoCode : text.folderCode(code.files, code.size);
  return (
    <Banner
      tone={empty ? "warning" : "okay"}
      title={text.folderTitle(title, folderName)}
    >
      <p>{empty ? text.folderNothing : codeLine}</p>
      {found.length > 0 ? <p>{text.folderFound(found.join(", "))}</p> : null}
      {toWrite.length > 0 && !empty ? (
        <p>{text.folderToWrite(toWrite.join(", "))}</p>
      ) : null}
      {warnings.length > 0 ? (
        <ul className={styles.folderNotes}>
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}
      {leaveOut.length > 0 ? (
        <div className={styles.folderFiles}>
          <p>{text.folderLeaveOut}</p>
          {leaveOut.map(({ path, reason, leftOut }) => (
            <Checkbox
              key={path}
              label={`${path}, ${reason}`}
              checked={leftOut}
              disabled={busy}
              onCheckedChange={(checked) => onLeaveOut(path, checked === true)}
            />
          ))}
        </div>
      ) : null}
      <div className={styles.importActions}>
        <Button variant="primary" disabled={busy || empty} onClick={onImport}>
          {text.folderImport}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>
          {wording.action.cancel}
        </Button>
      </div>
    </Banner>
  );
}
