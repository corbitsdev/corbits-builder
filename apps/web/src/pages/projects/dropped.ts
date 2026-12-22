/** The one folder or file a drop holds; null for several, which are files to attach. */
export function soleDrop(
  drop: Pick<DataTransfer, "items">,
): { file: File; folder: boolean } | null {
  const [only, ...others] = Array.from(drop.items).filter(
    (item) => item.kind === "file",
  );
  if (only === undefined || others.length > 0) return null;
  const file = only.getAsFile();
  if (file === null) return null;
  return { file, folder: only.webkitGetAsEntry()?.isDirectory === true };
}

const EXPORT_NAME = /\.(zip|json)$/i;

/** Whether a file may be a project's export; only reading it says whether it is. */
export const mayBeExport = (file: File) => EXPORT_NAME.test(file.name);
