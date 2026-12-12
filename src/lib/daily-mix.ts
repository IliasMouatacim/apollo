// Stable for a local calendar day, including after a refresh or a play-count change.
export function dailyMix<T extends { id: string; url: string }>(tracks: T[], day: string) {
  function rank(id: string) {
    let n = 2166136261;
    for (const c of day + id) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
    n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
    return (n ^ (n >>> 15)) >>> 0;
  }
  return tracks.filter(track => track.url).map(track => ({ track, score: rank(track.id) }))
    .sort((a, b) => a.score - b.score || a.track.id.localeCompare(b.track.id))
    .slice(0, 25).map(({ track }) => track);
}
