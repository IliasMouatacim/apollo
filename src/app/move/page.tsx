import type { Metadata } from 'next';
import MoveMusic from './MoveMusic';

export const metadata: Metadata = { title: 'Restore your music · Apollo' };

export default function Page() {
  return <MoveMusic/>;
}
