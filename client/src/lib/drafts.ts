// Unsent text kept in sessionStorage, so a forced trip to /login (the session
// expired, or the user signed out in another tab) does not throw it away. Per
// tab: it survives the redirect, signing in again and a reload, and is gone
// when the tab closes, so customer-facing text is not left on a shared machine
// the way localStorage would leave it. Every call swallows storage errors
// (private mode, a full quota): a draft that cannot be kept must not break the
// form it belongs to.

/** Where one user's unsent reply to one ticket is kept. */
export function replyDraftKey(userId: string, ticketId: number): string {
  return `helpdesk:reply-draft:${userId}:${ticketId}`;
}

/** The saved draft, or "" when there is none or storage is unavailable. */
export function loadDraft(key: string): string {
  try {
    return sessionStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

/** Saves `text`; blank text removes the draft rather than keeping whitespace. */
export function saveDraft(key: string, text: string): void {
  try {
    if (text.trim() === "") sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, text);
  } catch {
    // Unsaved is the same as before drafts existed.
  }
}

export function clearDraft(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}
