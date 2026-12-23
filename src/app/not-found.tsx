import type { Metadata } from 'next';
import Link from 'next/link';
import styles from './problem.module.css';

export const metadata: Metadata = { title: 'Page not found · Apollo' };

export default function NotFound() {
  return <div className={styles.problem}>
    <h1>Nothing plays here</h1>
    <p>This page doesn’t exist.</p>
    <div><Link className="btn-neon" href="/">Open Apollo</Link></div>
  </div>;
}
