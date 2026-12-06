// Reads the interview's question kits from interview-questions.md. The file is
// read again whenever it changes, so an edit shows in the next interview
// without a restart. If it's missing or empty, the interview falls back to
// its built-in plain questions (see businesses-store.js).

import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { parseKits } from "../personas/interview-kits.js";

let cache = { file: "", changed: 0, kits: [] };

export function interviewKitsFile() {
  return process.env.INTERVIEW_QUESTIONS_FILE?.trim() || path.join(process.cwd(), "src", "platform", "personas", "interview-questions.md");
}

/** The kits, in the file's order; [] when the file can't be read. */
export function loadInterviewKits() {
  const file = interviewKitsFile();
  try {
    const changed = statSync(file).mtimeMs;
    if (cache.file !== file || cache.changed !== changed) cache = { file, changed, kits: parseKits(readFileSync(file, "utf8")) };
  } catch (reason) {
    if (cache.file !== file || cache.kits.length) console.error(`Interview questions could not be read from ${file}:`, reason?.message || reason);
    cache = { file, changed: 0, kits: [] };
  }
  return cache.kits;
}
