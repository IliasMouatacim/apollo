'use client';

import { useEffect } from 'react';
import styles from './problem.module.css';

export default function Problem({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return <div className={styles.problem} role="alert">
    <h1>Apollo hit a problem</h1>
    <p>Your music is safe in your account. Try again, or reload Apollo if it happens twice.</p>
    <div>
      <button className="btn-neon" onClick={() => retry()}>Try again</button>
      <button className="btn-cyber-outline" onClick={() => location.reload()}>Reload Apollo</button>
    </div>
  </div>;
}
