export const dynamic = 'force-dynamic';

/** The shared clock for Apollo Connect. Devices measure how far their own clock is off. */
export function GET() {
  return Response.json({ now: Date.now() }, { headers: { 'Cache-Control': 'private, no-store' } });
}
