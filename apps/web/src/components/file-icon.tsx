import {
  File,
  FileArchive,
  FileCode,
  FileJson,
  FileMusic,
  FileSpreadsheet,
  FileText,
  FileType,
  FileVideoCamera,
  FileImage,
  Presentation,
  type LucideIcon,
  type LucideProps,
} from "lucide-react";
import { createElement } from "react";

/** The kinds of file the interface tells apart at a glance, each with its own mark. */
export type FileKind =
  | "spreadsheet"
  | "image"
  | "video"
  | "audio"
  | "archive"
  | "code"
  | "data"
  | "document"
  | "presentation"
  | "font"
  | "other";

const ICONS: Record<FileKind, LucideIcon> = {
  spreadsheet: FileSpreadsheet,
  image: FileImage,
  video: FileVideoCamera,
  audio: FileMusic,
  archive: FileArchive,
  code: FileCode,
  data: FileJson,
  document: FileText,
  presentation: Presentation,
  font: FileType,
  other: File,
};

// The extension decides first, as a file's media type is often missing or generic
// (application/octet-stream) by the time it reaches the interface.
const BY_EXTENSION: Record<string, FileKind> = {
  ...kinds("spreadsheet", "xls xlsx xlsm ods numbers csv tsv"),
  ...kinds("image", "png jpg jpeg gif webp avif svg bmp tif tiff heic ico"),
  ...kinds("video", "mp4 mov m4v webm mkv avi"),
  ...kinds("audio", "mp3 wav m4a aac flac ogg opus aiff"),
  ...kinds("archive", "zip tar gz tgz bz2 xz 7z rar"),
  ...kinds(
    "code",
    "js jsx ts tsx mjs cjs py rb go rs java kt swift c h cpp hpp cs php sh css scss html vue",
  ),
  ...kinds("data", "json jsonl yaml yml toml xml sql"),
  ...kinds("document", "txt md mdx rtf doc docx odt pdf pages"),
  ...kinds("presentation", "ppt pptx odp key"),
  ...kinds("font", "ttf otf woff woff2"),
};

function kinds(kind: FileKind, extensions: string): Record<string, FileKind> {
  return Object.fromEntries(extensions.split(" ").map((ext) => [ext, kind]));
}

function kindOfMediaType(mediaType: string): FileKind {
  const [type = "", subtype = ""] = mediaType.toLowerCase().split("/");
  if (type === "image") return "image";
  if (type === "video") return "video";
  if (type === "audio") return "audio";
  if (type === "font") return "font";
  if (/spreadsheet|excel|csv/.test(subtype)) return "spreadsheet";
  if (/presentation|powerpoint/.test(subtype)) return "presentation";
  if (/zip|tar|gzip|compressed|archive/.test(subtype)) return "archive";
  if (/json|yaml|xml/.test(subtype)) return "data";
  if (/javascript|typescript/.test(subtype)) return "code";
  if (type === "text" || /pdf|word|document|rtf/.test(subtype)) {
    return "document";
  }
  return "other";
}

/** What kind of file a name and, when known, its media type describe. */
export function fileKind(name: string, mediaType = ""): FileKind {
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return BY_EXTENSION[extension] ?? kindOfMediaType(mediaType);
}

/** The lucide mark for a file, by its name and, when known, its media type. */
export function fileIcon(name: string, mediaType = ""): LucideIcon {
  return ICONS[fileKind(name, mediaType)];
}

/** The mark for a file, drawn: a file's name and, when known, its media type pick the icon. */
export function FileIcon({
  name,
  mediaType,
  ...props
}: LucideProps & { name: string; mediaType?: string }) {
  return createElement(fileIcon(name, mediaType), props);
}
