import { getCompanionRelease } from "@platform/server/companion-releases";

export const runtime = "nodejs";

// Public: the newest Companion version, so a Companion can say an update is out.
export async function GET(request) {
  const release = await getCompanionRelease().catch(() => null);
  const origin = new URL(request.url).origin;
  return Response.json(
    { version: release?.version || "", downloadUrl: `${origin}/companion/download` },
    { headers: { "Cache-Control": "public, max-age=300" } },
  );
}
