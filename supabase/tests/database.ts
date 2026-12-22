import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PGlite, type Transaction } from './deps';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

export type Row = Record<string, unknown>;
export type Role = 'anon' | 'authenticated' | 'service_role';

/** Someone signed in, or not. Every statement runs with that person's real database role. */
export interface Caller {
  id: string;
  /** Runs one statement in its own transaction, as one web request would. */
  sql: (text: string, params?: unknown[]) => Promise<Row[]>;
  /** The error code and message, or null when the statement was allowed. */
  fails: (text: string, params?: unknown[]) => Promise<string | null>;
}

export interface Backend {
  db: PGlite;
  /** As the project owner in the SQL editor. */
  owner: (text: string, params?: unknown[]) => Promise<Row[]>;
  anon: Caller;
  /** Signed in, but without a profile yet. */
  signUp: () => Promise<Caller>;
  /** Signed in with a profile and accepted terms. */
  person: (handle: string, o?: { open?: boolean }) => Promise<Caller>;
  as: <T>(role: Role, id: string | null, work: (tx: Transaction) => Promise<T>) => Promise<T>;
}

export async function openBackend(): Promise<Backend> {
  const db = new PGlite();
  await db.exec(read('./supabase-stub.sql'));
  // Running as a role without superuser rights finds mistakes that would only show on Supabase.
  await db.exec(`set role migrator; ${read('../migrations/0001_social.sql')}; reset role;`);

  const as: Backend['as'] = (role, id, work) => db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(id ? { sub: id, role } : { role })]);
    await tx.exec(`set local role ${role}`);
    return work(tx);
  });
  const caller = (role: Role, id: string | null): Caller => {
    const sql: Caller['sql'] = (text, params) => as(role, id, async (tx) => (await tx.query<Row>(text, params as never[])).rows);
    return {
      id: id ?? '', sql,
      fails: (text, params) => sql(text, params).then(() => null, (e: { code?: string; message: string }) => `${e.code} ${e.message}`),
    };
  };
  const signUp = async () => {
    const id = randomUUID();
    await db.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@example.com`]);
    await db.query('insert into auth.sessions (user_id) values ($1)', [id]);
    return caller('authenticated', id);
  };
  return {
    db, as, signUp,
    owner: async (text, params) => (await db.query<Row>(text, params as never[])).rows,
    anon: caller('anon', null),
    person: async (handle, o = {}) => {
      const p = await signUp();
      await p.sql('select public.create_profile($1, $2, true)', [handle, `Name of ${handle}`]);
      if (o.open) await p.sql('update public.profile set is_open = true where id = $1', [p.id]);
      return p;
    },
  };
}

export interface PostInput { activity: string; audience: 'followers' | 'public'; title: string; sport: string; at: Date; distance: number; pieces: string[] }

/** Shares an activity and returns the post's id. */
export async function share(who: Caller, o: Partial<PostInput> = {}): Promise<string> {
  const at = new Date(Math.floor((o.at?.getTime() ?? Date.now() - 3_600_000) / 900_000) * 900_000);
  const [row] = await who.sql('select public.share_post($1, $2, $3, $4, $5, 1800, 1700, $6, 40, $7, $8) as id', [
    o.activity ?? randomUUID(), o.sport ?? 'run', o.title ?? 'Morning run', 'Felt good', at.toISOString(),
    o.distance ?? 5000, o.audience ?? 'followers', o.pieces ?? ['_p~iF~ps|U_ulLnnqC'],
  ]);
  return row!.id as string;
}

/** `follower` asks, and `target` accepts if needed. */
export async function connect(follower: Caller, target: Caller): Promise<void> {
  const [row] = await follower.sql('insert into public.follow (target_id) values ($1) returning status', [target.id]);
  if (row!.status === 'pending') {
    await target.sql("update public.follow set status = 'accepted' where follower_id = $1", [follower.id]);
  }
}
