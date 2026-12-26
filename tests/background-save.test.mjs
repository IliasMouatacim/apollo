import test from 'node:test';
import assert from 'node:assert/strict';
import { startSave, saveProgress, parseRecording, recordingCover } from '../src/lib/background-save.ts';
import { Query } from '../src/lib/query.ts';
import { finishApify } from '../src/lib/hosted-mp3.ts';

const user = { id: 'alice', email: 'alice@example.invalid' };
const track = { id: 'abcDEF123_-', title: 'Sample', artist: 'Apollo', seconds: 60 };
const audio = () => Promise.resolve(new Response(new Uint8Array(512), { headers: { 'Content-Type': 'audio/mpeg' } }));

function fakeDb(insertStatus = 200) {
  const files = new Map(), tables = { songs: [], imports: [] }, work = [];
  const dbFor = owner => ({ from: name => new Query(name, async spec => {
    const rows = tables[name];
    const matches = row => row.user_id === owner && spec.filters.every(({ column, value }) => row[column] === value);
    const result = (data, status = 200) => ({ data, error: status < 300 ? null : { message: 'no', status }, status });
    if (spec.action === 'select') return result(rows.filter(matches));
    if (spec.action === 'update') { rows.filter(matches).forEach(row => Object.assign(row, spec.values[0])); return result([]); }
    if (spec.action === 'delete') { tables[name] = rows.filter(row => !matches(row)); return result([]); }
    const [row] = spec.values;
    if (name === 'songs' && insertStatus !== 200) return result(null, insertStatus);
    if (name === 'imports' && rows.some(item => item.user_id === owner && item.video_id === row.video_id)) return result(null, 409);
    rows.push({ ...row, user_id: owner });
    return result([]);
  }) });
  const media = { async store(path, file) { files.set(path, file); }, async remove(path) { files.delete(path); } };
  const start = (convert = audio, owner = user) => startSave(dbFor(owner.id), media, owner, track, convert, task => work.push(task));
  return { db: dbFor('alice'), files, get songs() { return tables.songs; }, get imports() { return tables.imports; }, work, start };
}

test('reject invalid save input and ignore caller-supplied owner or media paths', () => {
  for (const bad of [null, {}, { ...track, id: '../bad-path' }, { ...track, seconds: 601 }, { ...track, artist: '' }])
    assert.equal(parseRecording(bad), null);
  assert.deepEqual(parseRecording({ ...track, user_id: 'bob', url: 'https://example.invalid' }), track);
});

test('one independent worker per account and video, even with simultaneous submissions', async () => {
  const fake = fakeDb(), { db, files, songs, work, start } = fake;
  const request = new AbortController();
  const first = await Promise.all([start(signal => {
    assert.notEqual(signal, request.signal);
    assert.equal(signal.aborted, false);
    return audio();
  }), start()]);
  assert.deepEqual(first, ['saving', 'saving']);
  assert.equal(work.length, 1);
  assert.equal(songs.length, 0);
  assert.ok((await saveProgress(db, track.id)).started);
  request.abort();
  await work.shift()();
  assert.equal(files.size, 1);
  assert.equal(fake.imports.length, 0);
  assert.match(songs[0].url, /^alice\/music\/[\w-]+\.mp3$/);
  assert.equal(songs[0].user_email, user.email);
  assert.equal(songs[0].cover_url, recordingCover(track.id));
  assert.equal(files.get(songs[0].url).size, 512);
  assert.equal(await start(), 'saved');
  assert.equal(work.length, 0);
  assert.equal(await start(audio, { id: 'bob' }), 'saving');
  await work.shift()();
  assert.equal(songs[1].user_id, 'bob');
});

test('provider failures persist until an explicit retry and never insert a song', async () => {
  const { db, work, start, songs } = fakeDb();
  await start(async () => Response.json({ error: 'Conversion failed' }, { status: 422 }));
  await work.shift()();
  assert.equal((await saveProgress(db, track.id)).error, 'Conversion failed');
  assert.equal(songs.length, 0);
  await start();
  await work.shift()();
  assert.equal(songs.length, 1);
});

test('clean up rejected uploads without deleting audio after ambiguous insert failure', async () => {
  for (const status of [403, 502]) {
    const { files, start, songs, work } = fakeDb(status);
    await start();
    await work.shift()();
    assert.equal(songs.length, 0);
    assert.equal([...files.keys()].some(path => path.endsWith('.mp3')), status === 502);
  }
});

test('Apify polls one paid run to completion, including an already prepared recording', async t => {
  let starts = 0, polls = 0;
  const runId = 'exampleRun1234';
  t.mock.method(globalThis, 'fetch', async url => {
    const { pathname } = new URL(url);
    if (pathname.startsWith('/v2/acts/')) {
      starts++;
      return Response.json({ data: { id: runId, status: 'READY' } });
    }
    if (pathname === '/v2/actor-runs/' + runId) {
      polls++;
      return Response.json({ data: { status: polls === 1 ? 'RUNNING' : 'SUCCEEDED', defaultDatasetId: 'dataset1234' } });
    }
    if (pathname.endsWith('/items')) return Response.json([{ downloadedFileUrl: 'https://api.apify.com/v2/key-value-stores/a/records/song.mp3' }]);
    const file = new Uint8Array(512);
    file.set([255, 251, 144, 0]);
    return new Response(file);
  });
  for (const existing of [undefined, runId]) {
    const response = await finishApify('https://www.youtube.com/watch?v=abcDEF123_-', 'apify_api_testToken12345',
      'Sample', AbortSignal.timeout(3000), existing, 1);
    assert.equal(response.status, 200);
  }
  assert.equal(starts, 1);
  assert.equal(polls, 3);
});
