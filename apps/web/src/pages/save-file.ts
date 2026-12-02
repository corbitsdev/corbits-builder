/** Hands a file to the browser to save under `name`. */
export function saveFile(file: Blob, name: string) {
  const href = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  link.click();
  // The browser reads the address after the click returns, so it is released on the next task.
  setTimeout(() => URL.revokeObjectURL(href));
}
