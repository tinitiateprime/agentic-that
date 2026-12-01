import { getCompanionRelease } from "@platform/server/companion-releases";

export const runtime = "nodejs";

// Public: the newest Companion version, so a Companion can say an update is out.
export async function GET() {
  const release = await getCompanionRelease().catch(() => null);
  return Response.json(
    // A path: behind the host's proxy the request's own origin is internal (localhost).
    { version: release?.version || "", downloadUrl: "/companion/download" },
    { headers: { "Cache-Control": "public, max-age=300" } },
  );
}
