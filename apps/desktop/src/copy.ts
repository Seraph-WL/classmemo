export function copyFromClick(text: string) {
  let written = false;
  function write(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", text);
    written = true;
  }
  document.addEventListener("copy", write, { once: true });
  try {
    // Electron permits a user-initiated copy even with async clipboard access restricted.
    return document.execCommand?.("copy") && written;
  } finally {
    document.removeEventListener("copy", write);
  }
}
