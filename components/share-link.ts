/**
 * Shares text plus a link: the native share sheet where the browser has one, else an X post
 * intent in a new window. Cancelling the native sheet is not an error and must not open
 * another share surface.
 */
export async function shareTextAndUrl(text: string, url: string) {
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: "Train a Robot", text, url });
    } catch {
      // Cancelled; see above.
    }
    return;
  }
  const intent = new URL("https://x.com/intent/post");
  intent.search = new URLSearchParams({ text, url }).toString();
  const shareWindow = window.open(intent.toString(), "_blank", "noopener,noreferrer");
  if (shareWindow) shareWindow.opener = null;
}
