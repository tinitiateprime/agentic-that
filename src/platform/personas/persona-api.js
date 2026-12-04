// The business personas API (/api/businesses), and remembering which persona
// someone was last working on, so Personas opens straight to it.

export async function businessApi(path = "", { method = "GET", body } = {}) {
  const response = await fetch(`/api/businesses${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message || "Something went wrong. Try again.");
  return payload;
}

const LAST_KEY = "agenticthat.persona.last";

export function rememberPersona(id) {
  try {
    window.localStorage.setItem(LAST_KEY, id);
  } catch {
    // Private mode: Personas then opens the first persona.
  }
}

export function lastPersona() {
  try {
    return window.localStorage.getItem(LAST_KEY) || "";
  } catch {
    return "";
  }
}

export const personaHref = (id, tab = "") => `/personas/${encodeURIComponent(id)}${tab && tab !== "home" ? `?tab=${tab}` : ""}`;

export function browserTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
