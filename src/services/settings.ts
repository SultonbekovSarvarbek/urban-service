import type { Db } from '../db.js';

export async function getNum(c: Db, key: string, fallback: number): Promise<number> {
  const r = await c.query('SELECT value FROM settings WHERE key = $1', [key]);
  const n = r.rows[0] ? Number(r.rows[0].value) : NaN;
  return Number.isFinite(n) ? n : fallback;
}
