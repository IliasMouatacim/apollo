import manifest from '../../../../public/manifest.json';
import { designs, savedDesign } from '@/lib/appearance';

export function generateStaticParams() {
  return Object.keys(designs).map(design => ({ design }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ design: string }> }) {
  const key = savedDesign((await params).design);
  if (!key) return new Response(null, { status: 404 });
  return Response.json({
    ...manifest,
    background_color: designs[key].background,
    theme_color: designs[key].header,
    icons: [{ ...manifest.icons[0], src: '/brands/' + key + '.png' }],
  }, { headers: { 'Content-Type': 'application/manifest+json' } });
}
