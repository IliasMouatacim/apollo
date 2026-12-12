export type Recording = { id: string; title: string; artist: string; seconds: number };

export function recordings(output: string): Recording[] {
  const found = new Map<string, Recording>();
  for (const line of output.trim().split('\n')) {
    if (!line) continue;
    const item = JSON.parse(line);
    if (typeof item.id !== 'string' || !/^[\w-]{11}$/.test(item.id) ||
        typeof item.title !== 'string' || !item.title.trim() ||
        !Number.isFinite(item.duration) || item.duration <= 0 || item.duration > 600 ||
        item.is_live || ['is_live', 'is_upcoming'].includes(item.live_status)) continue;
    found.set(item.id, {
      id: item.id, title: item.title, artist: item.channel || item.uploader || 'YouTube',
      seconds: Math.round(item.duration),
    });
    if (found.size === 5) break;
  }
  return [...found.values()];
}

export function matchesSong(song: { title: string; artist: string; album?: string | null }, query: string) {
  const fields = [song.title, song.artist, song.album].join(' ').toLowerCase();
  return query.toLowerCase().trim().split(/\s+/).every(word => fields.includes(word));
}
