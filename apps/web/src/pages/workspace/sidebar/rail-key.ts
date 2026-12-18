const STORAGE_PREFIX = "corbits-builder:rail:";

export function railStorageKey(projectId: string): string {
  return `${STORAGE_PREFIX}${projectId}`;
}
