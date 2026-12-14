export function downloadBlob(blob: Blob, filename: string): void {
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = filename;
  link.click();
  // Safari starts the download after click() returns, so an immediate revoke cancels it.
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}
