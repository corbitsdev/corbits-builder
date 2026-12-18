// The file types a person may attach as materials, and what a model reads each as: an image or a
// document turn block. A type is accepted for a project only when its coordinator's model reads that
// input.
export const MATERIAL_TYPES = {
  "image/png": "image",
  "image/jpeg": "image",
  "image/gif": "image",
  "image/webp": "image",
  "image/heic": "image",
  "image/heif": "image",
  "application/pdf": "document",
  "application/json": "document",
  "text/plain": "document",
  "text/csv": "document",
  "text/markdown": "document",
} as const satisfies Record<string, "image" | "document">;

// What one message may carry, on the files' own bytes.
export const MATERIAL_LIMITS = {
  maxFiles: 20,
  maxFileBytes: 10 * 1024 * 1024,
  maxTotalBytes: 30 * 1024 * 1024,
};

// The person's message when they attach files without typing one. It reaches the coordinator with
// the files attached; each is also filed as a material.
export function materialsNote(names: readonly string[]): string {
  return `I attached ${names.join(", ")}. Each is filed as a material.`;
}

// The person's message when they take an attached file back; the material is archived with it.
export function materialRemovedNote(name: string): string {
  return `I removed the attached file ${name}. It is no longer among the materials, so leave it out from here on.`;
}
