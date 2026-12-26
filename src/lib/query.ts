// The queries Apollo uses, as plain data. The browser sends them to /api/db and
// the server runs them directly; both limit them to one account.

export type Filter = { column: string; op: 'eq' | 'is'; value: unknown };
export type QuerySpec = {
  table: string;
  action: 'select' | 'insert' | 'upsert' | 'update' | 'delete';
  columns?: string[];
  values?: Record<string, unknown>[];
  filters: Filter[];
  order: { column: string; ascending: boolean }[];
  offset?: number;
  limit?: number;
  ignoreDuplicates?: boolean;
};
export type QueryError = { message: string; status: number };
// Rows are checked where they are used.
export type QueryResult = { data: any; error: QueryError | null; status: number };
export type RunQuery = (spec: QuerySpec) => Promise<QueryResult>;

const list = (columns: string) => columns.split(',').map(name => name.trim()).filter(Boolean);

export class Query implements PromiseLike<QueryResult> {
  private spec: QuerySpec;
  private run: RunQuery;
  private single = false;

  constructor(table: string, run: RunQuery) {
    this.spec = { table, action: 'select', filters: [], order: [] };
    this.run = run;
  }

  select(columns: string) { this.spec.columns = list(columns); return this; }
  insert(rows: object | object[]) { return this.write('insert', rows); }
  upsert(rows: object | object[], options?: { ignoreDuplicates?: boolean }) {
    this.spec.ignoreDuplicates = options?.ignoreDuplicates;
    return this.write('upsert', rows);
  }
  update(row: object) { return this.write('update', row); }
  delete() { this.spec.action = 'delete'; return this; }
  eq(column: string, value: unknown) { this.spec.filters.push({ column, op: 'eq', value }); return this; }
  is(column: string, value: null) { this.spec.filters.push({ column, op: 'is', value }); return this; }
  order(column: string, options?: { ascending?: boolean }) {
    this.spec.order.push({ column, ascending: options?.ascending !== false });
    return this;
  }
  range(from: number, to: number) { this.spec.offset = from; this.spec.limit = to - from + 1; return this; }
  limit(count: number) { this.spec.limit = count; return this; }
  /** One row, or null when nothing matched. */
  maybeSingle() { this.single = true; return this; }

  then<A = QueryResult, B = never>(
    done?: ((result: QueryResult) => A | PromiseLike<A>) | null,
    failed?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    return this.run(this.spec)
      .then(result => (this.single && !result.error ? { ...result, data: result.data?.[0] ?? null } : result))
      .then(done, failed);
  }

  private write(action: QuerySpec['action'], rows: object | object[]) {
    this.spec.action = action;
    this.spec.values = (Array.isArray(rows) ? rows : [rows]) as Record<string, unknown>[];
    return this;
  }
}

export type Db = { from: (table: string) => Query };
