import type { AcceptedMaterials } from "@corbits-builder/schemas/artifact";
import { MATERIAL_LIMITS, MATERIAL_TYPES } from "../config/materials.ts";

// A model reads an attachment only when its model declares that input.
const READS: Readonly<Record<string, string>> = {
  "vision-input": "image",
  "document-input": "document",
};

/** The type/subtype of a Content-Type, without parameters and in lower case. */
export const mimeTypeAndSubtype = (contentType: string) =>
  (contentType.split(";")[0] ?? "").trim().toLowerCase();

/** Whether a Content-Type names readable text: text/*, JSON and the +json suffix. */
export function isTextLikeMimeType(contentType: string): boolean {
  const mime = mimeTypeAndSubtype(contentType);
  return (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime.endsWith("+json")
  );
}

export function acceptedMaterials(
  capabilities: readonly string[],
): AcceptedMaterials {
  const categories = new Set(
    capabilities.map((capability) => READS[capability]),
  );
  return {
    mimeTypes: Object.entries(MATERIAL_TYPES)
      .filter(([, category]) => categories.has(category))
      .map(([mimeType]) => mimeType),
    ...MATERIAL_LIMITS,
  };
}

// The MIME types a message may carry to a model: those an inference adapter turns into an image,
// video, audio or document block.
const ATTACHMENT_MIME_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/heic",
  "image/heif",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "audio/mpeg",
  "audio/wav",
  "audio/ogg",
  "audio/webm",
  "application/pdf",
  "application/json",
  "text/plain",
  "text/csv",
  "text/markdown",
]);

// The type a document's extension names, for a browser that sent the file without one.
const DOCUMENT_EXTENSIONS: ReadonlyMap<string, string> = new Map([
  [".txt", "text/plain"],
  [".md", "text/markdown"],
  [".csv", "text/csv"],
  [".html", "text/html"],
  [".pdf", "application/pdf"],
  [".json", "application/json"],
  [
    ".xlsx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ],
  [
    ".docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ],
  [
    ".pptx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ],
  [".doc", "application/msword"],
  [".xls", "application/vnd.ms-excel"],
  [".ppt", "application/vnd.ms-powerpoint"],
]);

// The declared type when a message may carry it to a model, else the one the filename's extension
// names.
export function materialMimeType(file: { name: string; type: string }): string {
  const declared = mimeTypeAndSubtype(file.type);
  if (ATTACHMENT_MIME_TYPES.has(declared)) return declared;
  const name = file.name.toLowerCase();
  for (const [extension, mimeType] of DOCUMENT_EXTENSIONS)
    if (name.endsWith(extension)) return mimeType;
  return declared;
}

export type MaterialInput = {
  readonly name: string;
  readonly mimeType: string;
  readonly data: Uint8Array;
};

/** Why one message may not carry these files, with the details the code names; undefined when it may. */
export function materialsRefusal(
  inputs: readonly MaterialInput[],
): { code: string; [detail: string]: unknown } | undefined {
  if (inputs.length > MATERIAL_LIMITS.maxFiles)
    return {
      code: "too_many_attachments",
      count: inputs.length,
      limit: MATERIAL_LIMITS.maxFiles,
    };
  for (const [index, input] of inputs.entries()) {
    if (input.data.length > MATERIAL_LIMITS.maxFileBytes)
      return {
        code: "oversize_attachment",
        attachmentIndex: index,
        byteLength: input.data.length,
        limitBytes: MATERIAL_LIMITS.maxFileBytes,
      };
    if (!Object.hasOwn(MATERIAL_TYPES, input.mimeType))
      return {
        code: "disallowed_mime_type",
        attachmentIndex: index,
        mimeType: input.mimeType,
      };
    if (input.name.trim() === "")
      return { code: "invalid_attachment_name", attachmentIndex: index };
  }
  const totalBytes = inputs.reduce((sum, input) => sum + input.data.length, 0);
  if (totalBytes > MATERIAL_LIMITS.maxTotalBytes)
    return {
      code: "oversize_total",
      totalBytes,
      limitBytes: MATERIAL_LIMITS.maxTotalBytes,
    };
  return undefined;
}

function utf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}

export function materialContent(mimeType: string, bytes: Uint8Array): string {
  const text = isTextLikeMimeType(mimeType) ? utf8(bytes) : undefined;
  return (
    text ?? `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`
  );
}
