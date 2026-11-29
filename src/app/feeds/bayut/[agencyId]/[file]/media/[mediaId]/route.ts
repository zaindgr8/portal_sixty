import { feedMedia, feedOwner } from "@/lib/proptech/adapters/bayut";
import { signUrl } from "@/lib/proptech/storage";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ agencyId: string; file: string; mediaId: string }> };

// Photos referenced by the feed. Only photos of listings currently in that agency's feed, behind the same token.
export async function GET(_req: Request, { params }: P) {
  const { agencyId, file: token, mediaId } = await params;
  const conn = await feedOwner(agencyId, token).catch(() => null);
  if (!conn) return new Response("Not found", { status: 404 });
  const m = await feedMedia(agencyId, mediaId).catch(() => null);
  if (!m) return new Response("Not found", { status: 404 });
  // Send Bayut straight to storage (a signed link for a day) so photos don't pass through Vercel.
  const url = await signUrl(agencyId, m.path, 86_400);
  if (!url) return new Response("Not found", { status: 404 });
  return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "public, max-age=3600" } });
}
