// A persona's post that comes due while the computer was off goes out if the
// Companion starts within 2 hours; later than that it's marked Missed, so it
// never appears at a random hour. Other posts keep their usual behaviour.

import { MISSED_AFTER_MS } from "../../../shared/personas.js";

type MaybePersonaUpload = { persona?: { id?: string } | null; scheduledAt?: string | null };

/** The reason to give when a persona's post is too late to send, or null when it can still go. */
export function personaPostMissed(upload: MaybePersonaUpload, now = Date.now()) {
  if (!upload?.persona?.id || !upload.scheduledAt) return null;
  const due = Date.parse(upload.scheduledAt);
  if (!Number.isFinite(due) || now - due <= MISSED_AFTER_MS) return null;
  const hours = Math.floor((now - due) / 3_600_000);
  return `Missed: the computer was off at the planned time (${hours} hours ago), so this post wasn't sent late. Give it a new time in the persona's sheet.`;
}

type MaybePersonaMediaUpload = MaybePersonaUpload & { fileName?: string; originalName?: string; artifact?: unknown };

/**
 * A persona's photo or video is published from this computer's copy (it's
 * never uploaded). When the copy isn't here (the post is on another
 * Companion, or the file was removed), say so plainly instead of failing a download.
 */
export function personaMediaMissing(upload: MaybePersonaMediaUpload, exists: (fileName: string) => boolean) {
  if (!upload?.persona?.id || !upload.fileName || upload.artifact) return null;
  if (exists(upload.fileName)) return null;
  return `The photo or video for this post (${upload.originalName || upload.fileName}) isn't on this computer. Put it back in the persona's media folder on the computer that has the persona's folder.`;
}
