import type { Pool } from 'pg';
import { Query, type Db, type QueryResult, type QuerySpec } from '../query.ts';
import { ownsPath } from './media-path.ts';

type Table = {
  columns: string[];
  /** Columns a request may set. The owner is always set by the server. */
  writable: string[];
  key: string[];
  owner: 'text' | 'uuid';
  /** Only the server changes these. */
  readOnly?: boolean;
};

const TABLES: Record<string, Table> = {
  songs: {
    columns: ['id', 'title', 'artist', 'album', 'year', 'genre', 'url', 'cover_url', 'is_liked', 'plays', 'created_at', 'user_id'],
    writable: ['title', 'artist', 'album', 'year', 'genre', 'url', 'cover_url', 'is_liked', 'plays', 'user_email'],
    key: ['id'], owner: 'text',
  },
  playlists: {
    columns: ['id', 'name', 'color', 'song_ids', 'created_at', 'user_id'],
    writable: ['id', 'name', 'color', 'song_ids', 'created_at'],
    key: ['id'], owner: 'uuid',
  },
  playback_sessions: {
    columns: ['active_device_id', 'active_device_name', 'active_device_kind', 'song_id', 'position_sec', 'duration_sec',
      'is_playing', 'volume', 'is_shuffle', 'repeat_mode', 'queue_ids', 'updated_at', 'user_id'],
    writable: ['active_device_id', 'active_device_name', 'active_device_kind', 'song_id', 'position_sec', 'duration_sec',
      'is_playing', 'volume', 'is_shuffle', 'repeat_mode', 'queue_ids', 'updated_at'],
    key: ['user_id'], owner: 'uuid',
  },
  imports: {
    columns: ['video_id', 'started', 'progress', 'stage', 'error', 'user_id'],
    writable: ['video_id', 'started', 'progress', 'stage', 'error'],
    key: ['user_id', 'video_id'], owner: 'uuid', readOnly: true,
  },
};

const MAX_ROWS = 1000;
const ACTIONS = ['select', 'insert', 'upsert', 'update', 'delete'];

class Refused extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const whole = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** Turns a request into SQL. Names come only from the lists above; values are always parameters. */
export function compile(owner: string, input: unknown, trusted = false): { text: string; params: unknown[] } {
  if (!isObject(input)) throw new Refused('Invalid request.');
  const spec = input as unknown as QuerySpec;
  const table = Object.hasOwn(TABLES, String(spec.table)) ? TABLES[spec.table] : undefined;
  if (!table || !ACTIONS.includes(spec.action)) throw new Refused('Invalid request.');
  if (table.readOnly && !trusted && spec.action !== 'select') throw new Refused('Not allowed.', 403);

  const params: unknown[] = [];
  const add = (value: unknown) => '$' + params.push(value);
  const known = (column: unknown) => {
    if (typeof column !== 'string' || !table.columns.includes(column)) throw new Refused('Unknown column.');
    return column;
  };
  const columns = spec.columns === undefined ? null : Array.isArray(spec.columns) ? spec.columns.map(known) : [];
  if (columns && !columns.length) throw new Refused('Unknown column.');

  const where = () => {
    const parts = [`user_id = ${add(owner)}`];
    if (!Array.isArray(spec.filters)) throw new Refused('Invalid request.');
    for (const filter of spec.filters) {
      const column = known(filter?.column);
      if (filter.op === 'is' && filter.value === null) parts.push(`${column} is null`);
      else if (filter.op === 'eq' && ['string', 'number', 'boolean'].includes(typeof filter.value)) parts.push(`${column} = ${add(filter.value)}`);
      else throw new Refused('Invalid request.');
    }
    return ' where ' + parts.join(' and ');
  };
  const returning = columns ? ' returning ' + columns.join(', ') : '';

  if (spec.action === 'select') {
    if (!Array.isArray(spec.order)) throw new Refused('Invalid request.');
    const order = spec.order.map(item => known(item?.column) + (item.ascending === false ? ' desc' : ''));
    const limit = spec.limit === undefined ? MAX_ROWS : spec.limit;
    if (!whole(limit) || (spec.offset !== undefined && !whole(spec.offset))) throw new Refused('Invalid request.');
    return {
      text: `select ${(columns ?? table.columns).join(', ')} from ${spec.table}${where()}` +
        (order.length ? ' order by ' + order.join(', ') : '') +
        ` limit ${Math.min(limit, MAX_ROWS)}` + (spec.offset ? ` offset ${spec.offset}` : ''),
      params,
    };
  }
  if (spec.action === 'delete') {
    if (!spec.filters?.length) throw new Refused('Invalid request.');
    return { text: `delete from ${spec.table}${where()}${returning}`, params };
  }

  const rows = spec.values;
  if (!Array.isArray(rows) || !rows.length || rows.length > 500 || !rows.every(isObject)) throw new Refused('Invalid request.');
  for (const row of rows) {
    for (const [name, value] of Object.entries(row)) {
      if (name === 'user_id') {
        if (value !== owner) throw new Refused('Not allowed.', 403);
      } else if (!table.writable.includes(name)) throw new Refused('Unknown column.');
      if ((name === 'url' || name === 'cover_url') && typeof value === 'string' &&
          !/^https?:\/\//i.test(value) && !ownsPath(owner, value)) {
        throw new Refused('Files must be in your own folder.', 403);
      }
    }
  }

  if (spec.action === 'update') {
    const names = Object.keys(rows[0]).filter(name => name !== 'user_id');
    if (rows.length !== 1 || !names.length || !spec.filters?.length) throw new Refused('Invalid request.');
    const set = names.map(name => `${name} = ${add(rows[0][name])}`).join(', ');
    return { text: `update ${spec.table} set ${set}${where()}${returning}`, params };
  }

  const names = [...new Set(rows.flatMap(row => Object.keys(row)))].filter(name => name !== 'user_id');
  if (!names.length) throw new Refused('Invalid request.');
  const values = rows.map(row => `(${add(owner)}, ${names.map(name => (name in row ? add(row[name]) : 'default')).join(', ')})`);
  let text = `insert into ${spec.table} (user_id, ${names.join(', ')}) values ${values.join(', ')}`;
  if (spec.action === 'upsert') {
    const changed = names.filter(name => !table.key.includes(name));
    text += ` on conflict (${table.key.join(', ')}) do `;
    text += spec.ignoreDuplicates || !changed.length ? 'nothing'
      // Never touches a row that belongs to someone else.
      : `update set ${changed.map(name => `${name} = excluded.${name}`).join(', ')} where ${spec.table}.user_id = excluded.user_id`;
  }
  return { text: text + returning, params };
}

export async function runQuery(db: Pool, owner: string, spec: unknown, trusted = false): Promise<QueryResult> {
  try {
    const { text, params } = compile(owner, spec, trusted);
    const { rows } = await db.query(text, params);
    return { data: rows, error: null, status: 200 };
  } catch (error) {
    if (error instanceof Refused) return { data: null, error: { message: error.message, status: error.status }, status: error.status };
    const code = String((error as { code?: string }).code ?? '');
    const status = code === '23505' ? 409 : /^2[23]/.test(code) ? 400 : 503;
    if (status === 503) console.error('Database request failed', code || (error as Error).message);
    const message = status === 409 ? 'Already saved.' : status === 400 ? 'Those details can’t be saved.' : 'Apollo couldn’t reach your library. Try again.';
    return { data: null, error: { message, status }, status };
  }
}

/** The database as one account sees it, for work on the server. */
export const accountDb = (db: Pool, owner: string): Db => ({
  from: table => new Query(table, spec => runQuery(db, owner, spec, true)),
});
