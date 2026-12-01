/** Saves a file the hub answered with under the name it gave, as a browser download. */
export function saveFile(filename: string, file: Blob): void {
  const href = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = href;
  link.download = filename;
  link.click();
  // Safari starts the download after click() returns, so an immediate revoke cancels it.
  setTimeout(() => URL.revokeObjectURL(href));
}
