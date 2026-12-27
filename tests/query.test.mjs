import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Query } from '../src/lib/query.ts';
import { compile } from '../src/lib/server/query.ts';
import { ownsPath } from '../src/lib/server/media-path.ts';
import { signedLink, storageConfig } from '../src/lib/server/storage.ts';
import { storagePathFromSignedUrl } from '../src/lib/playback-recovery.ts';

const alice = '11111111-1111-4111-8111-111111111111', bob = '22222222-2222-4222-8222-222222222222';
/** The SQL a query turns into. */
async function sql(build, trusted) {
  let made;
  await build({ from: table => new Query(table, async spec => {
    made = compile(alice, JSON.parse(JSON.stringify(spec)), trusted);
    return { data: [], error: null, status: 200 };
  }) });
  return made;
}

test('every query is limited to the signed-in account', async () => {
  assert.deepEqual(await sql(db => db.from('songs').select('id, title').eq('user_id', bob).order('created_at', { ascending: false }).order('id').range(0, 999)), {
    text: 'select id, title from songs where user_id = $1 and user_id = $2 order by created_at desc, id limit 1000', params: [alice, bob],
  });
  for (const build of [
    db => db.from('songs').update({ is_liked: true }).eq('id', 'x'), db => db.from('songs').delete().eq('id', 'x'),
  ]) {
    const made = await sql(build);
    assert.match(made.text, / where user_id = \$\d and id = \$\d$/);
    assert.ok(made.params.includes(alice));
  }
  const added = await sql(db => db.from('playlists').upsert({ id: 'x', name: 'Mix', user_id: alice }));
  assert.match(added.text, /on conflict \(id\) do update set name = excluded.name where playlists.user_id = excluded.user_id$/);
  assert.equal(added.params[0], alice);
});

test('requests cannot reach other accounts, tables, columns or files', async () => {
  const refused = [
    db => db.from('accounts').select('password_hash'), db => db.from('constructor').select('id'),
    db => db.from('songs').select('id; drop table songs'), db => db.from('songs').select('id').eq('1=1 or id', 'x'),
    db => db.from('songs').select('id').order('id desc; --'), db => db.from('songs').select('id').limit('1; drop table songs'),
    db => db.from('songs').insert({ title: 'a', artist: 'b', url: alice + '/music/a.mp3', user_id: bob }),
    db => db.from('songs').insert({ title: 'a', artist: 'b', url: bob + '/music/a.mp3' }),
    db => db.from('songs').update({ cover_url: alice + '/../' + bob + '/covers/a.jpg' }).eq('id', 'x'),
    db => db.from('songs').update({ id: 'y' }).eq('id', 'x'), db => db.from('songs').delete(), db => db.from('songs').update({ plays: 1 }),
    db => db.from('imports').insert({ video_id: 'x', started: 1 }),
  ];
  for (const build of refused) await assert.rejects(sql(build), undefined, String(build));
  assert.throws(() => compile(alice, null));
  assert.throws(() => compile(alice, { table: 'songs', action: 'select' }));
  await sql(db => db.from('imports').insert({ video_id: 'x', started: 1 }), true);
});

test('own folder', () => {
  assert.ok(ownsPath(alice, alice + '/music/1-My_Song.mp3'));
  for (const path of [bob + '/a', alice, alice + '/', alice + '/../' + bob + '/a', alice + '//a', alice + '\\a/b', null, alice + '2/a']) {
    assert.equal(ownsPath(alice, path), false, String(path));
  }
});

test('media links are signed and give their path back', () => {

  const config = { endpoint: 'https://examplebucket.s3.amazonaws.com', bucket: '', keyId: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };
  const link = signedLink({ ...config, bucket: 'music' }, 'GET', alice + '/music/a (1)é.mp3', 60, {}, new Date('2013-05-24T00:00:00Z'), 'us-east-1');
  assert.match(link, /\/music\/1111[\w-]+\/music\/a%20%281%29%C3%A9\.mp3\?X-Amz-Algorithm=AWS4-HMAC-SHA256&.*&X-Amz-Signature=[0-9a-f]{64}$/);
  assert.equal(storagePathFromSignedUrl(link), alice + '/music/a (1)é.mp3');
  assert.equal(storageConfig({}), null);
  assert.equal(storageConfig({ R2_ACCOUNT_ID: 'abc', R2_BUCKET: ' b\n', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's' }).bucket, 'b');
  assert.equal(storageConfig({ R2_ACCOUNT_ID: 'abc', R2_BUCKET: 'b', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's' }).endpoint, 'https://abc.r2.cloudflarestorage.com');
});
