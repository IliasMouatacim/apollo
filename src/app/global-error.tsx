'use client';

// Replaces the whole page when even the layout fails, so it brings its own styles.
export default function GlobalProblem({ retry }: { error: unknown; retry: () => void }) {
  return <html lang="en">
    <body style={{ margin: 0, minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24, boxSizing: 'border-box', background: '#121311', color: '#f1efe8', font: '16px/1.5 system-ui, sans-serif', textAlign: 'center' }}>
      <title>Apollo</title>
      <div role="alert">
        <h1 style={{ margin: 0, fontSize: 30, lineHeight: 1.15 }}>Apollo hit a problem</h1>
        <p>Your music is safe in your account.</p>
        <button onClick={() => retry()} style={{ minHeight: 46, padding: '0 22px', border: 0, borderRadius: 999, background: '#f1efe8', color: '#121311', font: 'inherit', fontWeight: 600, cursor: 'pointer' }}>Try again</button>
      </div>
    </body>
  </html>;
}
