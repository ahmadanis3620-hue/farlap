/**
 * A small stand-in for Supabase's web API (PostgREST), so that the app's own
 * client code can be tested against the real tables, policies, and functions.
 * It covers only what mobile/src/backend uses and refuses anything else.
 */
import type { Backend, Row } from './database';

interface DbError { code: string; message: string; detail?: string; hint?: string }

const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const name = (text: string) => {
  if (!/^[a-z_]+$/.test(text)) throw new Error(`Not a plain name: ${text}`);
  return `"${text}"`;
};

export function fakeWebApi(b: Backend, whoIsAsking: () => string | null): typeof fetch {
  /** Runs one statement and returns its rows the way PostgREST does: as JSON made by the database. */
  const run = (text: string, params: unknown[]) => {
    const id = whoIsAsking();
    return b.as(id ? 'authenticated' : 'anon', id, async (tx) =>
      (await tx.query<{ rows: Row[] }>(`with q as (${text}) select coalesce(json_agg(q), '[]'::json) as rows from q`, params as never[])).rows[0]!.rows);
  };

  async function callFunction(fn: string, body: Row): Promise<unknown> {
    const [info] = await b.owner(`select p.proretset as many, p.prorettype::regtype::text as type, p.proargnames as names, p.proallargtypes::regtype[]::text[] as all_types,
      p.proargtypes::regtype[]::text[] as types from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = $1`, [fn]);
    if (!info) throw { code: 'PGRST202', message: `No function ${fn}` } satisfies DbError;
    const keys = Object.keys(body);
    const names = (info.names ?? []) as string[];
    // Types of the inputs come first, and the names follow the same order. The array may start at 0.
    const types = ((info.all_types ?? info.types) as string[]);
    const args = keys.map((k, i) => {
      const at = names.indexOf(k);
      if (at < 0) throw { code: 'PGRST202', message: `${fn} has no argument ${k}` } satisfies DbError;
      return `${name(k)} => $${i + 1}::${types[at]}`;
    });
    const rows = await run(`select * from public.${name(fn)}(${args.join(', ')})`, keys.map((k) => body[k]));
    if (info.type === 'void') return undefined;
    return info.many ? rows : Object.values(rows[0]!)[0];
  }

  async function useTable(table: string, method: string, query: URLSearchParams, body: Row | null, wantsRows: boolean): Promise<unknown> {
    const params: unknown[] = [];
    const param = (v: unknown) => `$${params.push(v)}`;
    const columns = query.get('select') ?? '*';
    const list = columns === '*' ? '*' : columns.split(',').map((c) => name(c.trim())).join(', ');
    const where: string[] = [];
    let tail = '';
    for (const [key, value] of query) {
      if (key === 'select' || key === 'columns') continue;
      if (key === 'order') {
        tail = ` order by ${value.split(',').map((o) => { const [c, dir] = o.split('.'); return `${name(c!)} ${dir === 'desc' ? 'desc' : 'asc'}`; }).join(', ')}${tail}`;
      } else if (key === 'limit' || key === 'offset') tail += ` ${key} ${Number(value)}`;
      else {
        const [, op, operand] = /^(eq|gte|lt|in)\.([^]*)$/.exec(value) ?? [];
        if (!op) throw new Error(`Filter not covered: ${key}=${value}`);
        if (op === 'in') where.push(`${name(key)}::text = any(${param(operand!.slice(1, -1).split(','))}::text[])`);
        // A bare parameter takes the column's own type, as in PostgREST.
        else where.push(`${name(key)} ${{ eq: '=', gte: '>=', lt: '<' }[op as 'eq' | 'gte' | 'lt']} ${param(operand)}`);
      }
    }
    const filter = where.length ? ` where ${where.join(' and ')}` : '';
    const returning = wantsRows ? ` returning ${list}` : ' returning 1 as one';
    const target = `public.${name(table)}`;
    if (method === 'GET') return run(`select ${list} from ${target}${filter}${tail}`, params);
    // Without "return=representation", PostgREST needs no right to read the row.
    const change = async (text: string) => {
      if (wantsRows) return run(`${text}${returning}`, params);
      const id = whoIsAsking();
      await b.as(id ? 'authenticated' : 'anon', id, (tx) => tx.query(text, params as never[]));
      return undefined;
    };
    if (method === 'DELETE') return change(`delete from ${target}${filter}`);
    const keys = Object.keys(body!);
    if (method === 'POST') return change(`insert into ${target} (${keys.map(name).join(', ')}) values (${keys.map((k) => param(body![k])).join(', ')})`);
    if (method === 'PATCH') return change(`update ${target} set ${keys.map((k) => `${name(k)} = ${param(body![k])}`).join(', ')}${filter}`);
    throw new Error(`Method not covered: ${method}`);
  }

  return async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const method = init?.method ?? 'GET';
    const body = init?.body ? (JSON.parse(init.body as string) as Row) : null;
    const [, , , first, second] = url.pathname.split('/');
    try {
      const wantsRows = headers.get('prefer')?.includes('return=representation') ?? false;
      const result = first === 'rpc' ? await callFunction(second!, body ?? {}) : await useTable(first!, method, url.searchParams, body, wantsRows);
      if (result === undefined) return json(null, 204);
      if (!headers.get('accept')?.includes('vnd.pgrst.object')) return json(result, method === 'POST' && first !== 'rpc' ? 201 : 200);
      const rows = result as Row[];
      return rows.length === 1 ? json(rows[0]) : json({ code: 'PGRST116', message: 'Cannot coerce the result to a single JSON object', details: `${rows.length} rows` }, 406);
    } catch (e) {
      const { code, message, detail, hint } = e as DbError;
      if (!code) throw e;
      const status = code.startsWith('PT') ? Number(code.slice(2)) : code === '42501' ? (whoIsAsking() ? 403 : 401) : code === '23505' || code === '23503' ? 409 : 400;
      return json({ code, message, details: detail ?? null, hint: hint ?? null }, status);
    }
  };
}
