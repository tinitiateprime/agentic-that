import fs from "node:fs";

// Images and videos made with AI tools (Gemini, ChatGPT, Firefly, Veo…) carry
// a Content Credentials (C2PA) or IPTC note that says so. Facebook reads it
// and won't post the file until the post's "AI label" is on.
const AI_SOURCE = /(?:compositeWithT|t)rainedAlgorithmicMedia/;
const WINDOW = 8 * 1024 * 1024;

/** Whether this text (part of a file) says the media was made with AI. */
export function saysMadeWithAi(text: string) {
  return AI_SOURCE.test(text);
}

/** Reads the start and end of the file, where these notes are kept. */
export function mediaIsMarkedAsAi(filePath: string) {
  let handle: number | undefined;
  try {
    handle = fs.openSync(filePath, "r");
    const size = fs.fstatSync(handle).size;
    const read = (start: number, length: number) => {
      const buffer = Buffer.alloc(Math.max(0, length));
      fs.readSync(handle!, buffer, 0, buffer.length, start);
      return buffer.toString("latin1");
    };
    if (saysMadeWithAi(read(0, Math.min(size, WINDOW)))) return true;
    return size > WINDOW && saysMadeWithAi(read(Math.max(WINDOW, size - WINDOW), Math.min(WINDOW, size - WINDOW)));
  } catch {
    return false;
  } finally {
    if (handle !== undefined) fs.closeSync(handle);
  }
}
