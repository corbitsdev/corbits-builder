import { base64Decode } from "@corbits-builder/schemas/app-files";
import { downloadName } from "@corbits-builder/schemas/download-name";
import { zip, type ZipEntry } from "@corbits/zip";
import { createElement, useEffect, useRef } from "react";
import { Download, Share2 } from "lucide-react";
import { toast } from "sonner";
import { wording } from "../../../config.ts";
import { downloadBlob } from "../../../lib/download.ts";
import type { PaneBarGroup } from "../pane-bar.tsx";

type Built = { file: File; note: string; stale?: boolean };

type Prepared = {
  key: string;
  at: number;
  built: Promise<Built>;
  ready?: Built;
};

type ArchivePicture = {
  path: string;
  dataUrl: string;
  comma: number;
};

type DownloadTitle = {
  name: string;
  version?: number;
};

export type PaneFile = {
  type: string;
  download: string;
  share: string;
  /** Names the file's content; a new key builds it again. */
  key: string;
  /**
   * When the file is built: as soon as the bar shows it, or, for a file that costs requests, once
   * a pointer or focus reaches Share.
   */
  prepare: "shown" | "intent";
  /** The file and what the download toast says about it; stale warns that it is an older version. */
  build: () => Promise<Built>;
};

const MARKDOWN_TYPE = "text/markdown";
export const ZIP_TYPE = "application/zip";
const CSV_TYPE = "text/csv";

const EXTENSION: Record<string, string> = {
  [MARKDOWN_TYPE]: "md",
  [ZIP_TYPE]: "zip",
  [CSV_TYPE]: "csv",
};

// A file built on intent is reused only this long, so what a press gives away is never older.
const INTENT_FRESH_MS = 30_000;
const BASE64_HEADER = /^data:[^;,]+;base64$/i;

/**
 * A file name a person's system keeps as one name, by the rule the server names the app's zip with:
 * the project's title shrinks to fit, and the parts after it (the document, its version) stay.
 */
export const fileStem = (project: string, ...kept: readonly string[]) =>
  downloadName(project, kept, "");

export const markdownFile = (stem: string, markdown: string) =>
  new File([markdown], `${stem}.md`, { type: MARKDOWN_TYPE });

export const csvFile = (stem: string, csv: string) =>
  new File([csv], `${stem}.csv`, { type: CSV_TYPE });

function downloadNote(title: DownloadTitle): string {
  return title.version === undefined
    ? wording.paneFile.downloadedManual(title.name)
    : wording.paneFile.downloaded(title.name, title.version);
}

function base64Comma(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  if (comma === -1 || comma === dataUrl.length - 1) return -1;
  return BASE64_HEADER.test(dataUrl.slice(0, comma)) ? comma : -1;
}

function archivePictures(
  pictures: Readonly<Record<string, string>> | undefined,
  markdownName: string,
): ArchivePicture[] {
  if (pictures === undefined) return [];
  const valid: ArchivePicture[] = [];
  for (const [path, dataUrl] of Object.entries(pictures)) {
    const comma = base64Comma(dataUrl);
    if (path === markdownName || comma === -1) continue;
    valid.push({ path, dataUrl, comma });
  }
  valid.sort((left, right) => left.path.localeCompare(right.path));
  return valid;
}

function hashPart(hash: number, value: string): number {
  let next = hash;
  for (let index = 0; index < value.length; index += 1) {
    next ^= value.charCodeAt(index);
    next = Math.imul(next, 0x01000193);
  }
  return next >>> 0;
}

function contentFingerprint(
  stem: string,
  markdown: string,
  entries: readonly ArchivePicture[],
): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  const feed = (value: string) => {
    h1 = hashPart(h1, value);
    h2 = hashPart(hashPart(h2, `${String(value.length)}:`), value);
  };
  feed(stem);
  feed(markdown);
  for (const { path, dataUrl } of entries) {
    feed(path);
    feed(dataUrl);
  }
  return `${stem}.zip:${String(markdown.length)}:${String(entries.length)}:${h1.toString(16)}:${h2.toString(16)}`;
}

/** A manual with resolved pictures, zipped so its relative image paths stay intact on extract. */
export function manualArchiveFile(
  stem: string,
  markdown: string,
  pictures: Readonly<Record<string, string>> | undefined,
  title: DownloadTitle,
): PaneFile | null {
  const markdownName = `${stem}.md`;
  const entries = archivePictures(pictures, markdownName);
  if (entries.length === 0) return null;
  return {
    type: ZIP_TYPE,
    download: wording.paneFile.downloadFolder,
    share: wording.paneFile.shareFolder,
    key: contentFingerprint(stem, markdown, entries),
    prepare: "intent",
    build: async () => {
      const files: ZipEntry[] = [
        { path: `${stem}/${markdownName}`, data: markdown },
      ];
      for (const { path, dataUrl, comma } of entries) {
        files.push({
          path: `${stem}/${path}`,
          data: base64Decode(dataUrl.slice(comma + 1)),
        });
      }
      const archive = await zip(files);
      return {
        file: new File([archive], `${stem}.zip`, { type: ZIP_TYPE }),
        note: downloadNote(title),
      };
    },
  };
}

const failed = (cause: unknown) =>
  toast.error(cause instanceof Error ? cause.message : String(cause));

// Support is asked of an empty file of the same kind, so Share shows before the file is built.
const canShare = (type: string) =>
  navigator.canShare?.({
    files: [new File([], `file.${EXTENSION[type] ?? "bin"}`, { type })],
  }) === true;

async function share(file: File) {
  try {
    await navigator.share({ files: [file] });
  } catch (cause) {
    if (!(cause instanceof DOMException && cause.name === "AbortError"))
      failed(cause);
  }
}

// Only the build is caught: a failure in what the press then does with the file is not a failed build.
async function builtOrReported(prepared: Prepared): Promise<Built | null> {
  try {
    return await prepared.built;
  } catch (cause) {
    failed(cause);
    return null;
  }
}

/**
 * A file the pane already holds, given away as it is shown. Its toast names it by `title`, as the
 * person knows it: the file's own name carries the whole project name and can run for lines.
 */
export const shownFile = (
  file: File,
  title: DownloadTitle,
  download: string,
  share: string,
): PaneFile => ({
  type: file.type,
  download,
  share,
  key: file.name,
  prepare: "shown",
  build: () =>
    Promise.resolve({
      file,
      note: downloadNote(title),
    }),
});

/** A written document as the Markdown file the bar downloads and shares. */
export const documentFile = (file: File, title: DownloadTitle) =>
  shownFile(
    file,
    title,
    wording.paneFile.downloadDocument,
    wording.paneFile.shareDocument,
  );

function prepareFile(
  prepared: { current: Prepared | null },
  file: PaneFile,
): Prepared {
  const held = prepared.current;
  if (
    held !== null &&
    held.key === file.key &&
    (file.prepare === "shown" || Date.now() - held.at < INTENT_FRESH_MS)
  )
    return held;
  const next: Prepared = {
    key: file.key,
    at: Date.now(),
    built: file.build(),
  };
  // A failed build is reported by the press that waits on it; this only lets the next press build again.
  const keepOrForget = async () => {
    const [outcome] = await Promise.allSettled([next.built]);
    if (outcome.status === "fulfilled") next.ready = outcome.value;
    else if (prepared.current === next) prepared.current = null;
  };
  void keepOrForget();
  prepared.current = next;
  return next;
}

/** `named` gives each action its short word too, for a place that shows it beside the icon. */
export function useFileGroup(
  source: PaneFile | null,
  named = false,
): PaneBarGroup {
  const prepared = useRef<Prepared | null>(null);
  const download = async (file: PaneFile) => {
    const built = await builtOrReported(prepareFile(prepared, file));
    if (built === null) return;
    downloadBlob(built.file, built.file.name);
    (built.stale === true ? toast.warning : toast.success)(built.note);
  };
  // The build outlived the press, so sharing needs a press of its own.
  const offerShare = async (held: Prepared) => {
    const built = await builtOrReported(held);
    if (built === null) return;
    toast(wording.paneFile.shareReady(built.file.name), {
      action: {
        label: wording.paneFile.shareNow,
        onClick: () => void share(built.file),
      },
    });
  };
  useEffect(() => {
    if (source?.prepare === "shown") prepareFile(prepared, source);
  });
  if (source === null) return [];
  return [
    {
      id: "download",
      label: source.download,
      ...(named ? { text: wording.paneFile.download } : {}),
      icon: createElement(Download, { size: 16, "aria-hidden": "true" }),
      onSelect: () => void download(source),
    },
    ...(canShare(source.type)
      ? [
          {
            id: "share",
            label: source.share,
            ...(named ? { text: wording.paneFile.share } : {}),
            icon: createElement(Share2, { size: 16, "aria-hidden": "true" }),
            onPrepare: () => {
              prepareFile(prepared, source);
            },
            onSelect: () => {
              const held = prepareFile(prepared, source);
              if (held.ready === undefined) void offerShare(held);
              else void share(held.ready.file);
            },
          },
        ]
      : []),
  ];
}
