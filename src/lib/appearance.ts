export const designs = {
  'signal-cut': { name: 'Signal Cut', background: '#121311', header: '#121311' },
  soundprint: { name: 'Soundprint', background: '#F8D9BD', header: '#F8D9BD' },
  'solar-lyre': { name: 'Solar Lyre', background: '#24258E', header: '#FFF6DD' },
} as const;

export type Design = keyof typeof designs;
export const defaultDesign: Design = 'signal-cut';

export function savedDesign(value: unknown): Design | undefined {
  return typeof value === 'string' && Object.hasOwn(designs, value) ? value as Design : undefined;
}
