export const designs = {
  'signal-cut': { name: 'Signal Cut', background: '#121311', header: '#121311' },
  soundprint: { name: 'Soundprint', background: '#F8D9BD', header: '#F8D9BD' },
  'solar-lyre': { name: 'Solar Lyre', background: '#24258E', header: '#FFF6DD' },
  roomtone: { name: 'Roomtone', background: '#F4E6D9', header: '#EBD4C6' },
  'tape-tail': { name: 'Tape Tail', background: '#27102D', header: '#3D1B47' },
  'sound-creature': { name: 'Sound Creature', background: '#BBE6D5', header: '#DCF4E8' },
  'miami-vibe': { name: 'Miami Vibe', background: '#130D28', header: '#130D28' },
} as const;

export type Design = keyof typeof designs;
export const defaultDesign: Design = 'signal-cut';
/** Where this browser remembers the design to paint before the account loads. */
export const designCache = 'apollo_design';

export function savedDesign(value: unknown): Design | undefined {
  return typeof value === 'string' && Object.hasOwn(designs, value) ? value as Design : undefined;
}
