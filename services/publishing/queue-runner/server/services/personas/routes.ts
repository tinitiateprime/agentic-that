// Companion endpoints the Personas page calls on 127.0.0.1, signed with the
// website's short-lived "social-seo" token: open a persona's sheet, skill file
// or folder on this computer, and sync now instead of within the minute.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import { verifyServiceAccessToken } from "../../../../../../lib/service-access-token.js";
import { personaFileNames } from "../../../shared/personas.js";
import type { PersonaSync } from "./persona-sync.js";

function requireToken(req: express.Request, res: express.Response, next: express.NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token || !verifyServiceAccessToken(token, "social-seo")) {
    res.status(401).json({ message: "Sign in to AgenticThat to open persona files." });
    return;
  }
  next();
}

/** Opens a file or folder with the computer's default app (Excel for .xlsx). */
export function openOnComputer(target: string) {
  const [command, args] = process.platform === "win32"
    ? ["explorer.exe", [target]]
    : process.platform === "darwin"
      ? ["open", [target]]
      : ["xdg-open", [target]];
  const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: false });
  child.on("error", () => undefined);
  child.unref();
}

export function registerPersonaRoutes(app: express.Express, sync: () => PersonaSync | null) {
  const router = express.Router();
  router.use(express.json({ limit: "64kb" }));

  router.post("/open", requireToken, async (req, res) => {
    const instance = sync();
    const personaId = String(req.body?.personaId || "");
    const what = ["sheet", "skill", "folder"].includes(req.body?.what) ? req.body.what as "sheet" | "skill" | "folder" : "sheet";
    if (!instance) {
      res.status(503).json({ message: "Pair the Companion with your workspace first." });
      return;
    }
    let folder = await instance.folderOf(personaId);
    if (!folder || !fs.existsSync(folder)) {
      await instance.syncNow();
      folder = await instance.folderOf(personaId);
    }
    if (!folder || !fs.existsSync(folder)) {
      res.status(404).json({ message: "This persona's folder isn't on this computer yet. Give it a minute and try again." });
      return;
    }
    const files = personaFileNames(path.basename(folder));
    const target = what === "folder" ? folder : path.join(folder, what === "sheet" ? files.sheet : files.skill);
    if (!fs.existsSync(target)) {
      res.status(404).json({ message: "The file isn't there yet. Give it a minute and try again." });
      return;
    }
    openOnComputer(target);
    res.json({ ok: true, path: target });
  });

  router.post("/sync", requireToken, (_req, res) => {
    const instance = sync();
    instance?.trigger();
    res.json({ ok: Boolean(instance) });
  });

  // Where persona folders are: shown on the Personas page.
  router.get("/where", (_req, res) => {
    const instance = sync();
    res.json({ ok: Boolean(instance), root: instance?.root || null });
  });

  app.use("/api/social-seo/ai/personas", router);
}
