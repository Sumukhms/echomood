// Tiny app-wide notifications. Call toast("Saved") or toast.error("Couldn't save").
// <Toaster /> (mounted once in App) listens and shows them above the player.
export const TOAST_EVENT = "echomood:toast";

// `action` adds a button to the message: { label: "Undo", run: () => {} }
export function toast(message, kind = "info", action) {
  window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail: { message, kind, action } }));
}
toast.success = (message, action) => toast(message, "success", action);
toast.error = (message) => toast(message, "error");

// Copy text and confirm with a toast (replaces blocking alert() popups)
export async function copyWithToast(text, message = "Link copied") {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(message);
  } catch {
    toast.error("Couldn't copy. Your browser blocked clipboard access.");
  }
}

// Share via the OS share sheet when available, otherwise copy the link
export async function shareOrCopy({ title, text, url }) {
  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
    } catch { /* share sheet dismissed */ }
    return;
  }
  await copyWithToast(url);
}
