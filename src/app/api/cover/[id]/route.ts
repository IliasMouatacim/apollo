import { videoCover } from '@/lib/video-cover-image';

export const maxDuration = 40;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const found = /^[\w-]{11}$/.test(id) ? await videoCover(id) : null;
  if (!found) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return new Response(new Uint8Array(found.image), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': found.best ? 'public, max-age=2592000, s-maxage=31536000' : 'public, max-age=300',
      'X-Cover': `${found.size} ${found.side}x${found.side}`,
    },
  });
}
