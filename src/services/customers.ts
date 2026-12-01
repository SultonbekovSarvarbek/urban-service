import type { PoolClient } from 'pg';
import { pool, tx, type Db } from '../db.js';
import { AppError } from '../lib/errors.js';
import { normalizePhone } from '../lib/util.js';
import { getNum } from './settings.js';

export interface Customer {
  id: number;
  telegram_id: number | null;
  phone: string | null;
  full_name: string | null;
  lang: 'ru' | 'uz';
  attributed_operator_id: number | null;
  attributed_at: Date | null;
  is_blocked: boolean;
}

export async function upsertTelegramCustomer(
  c: Db, tgId: number, name: string | null,
): Promise<Customer & { is_new: boolean }> {
  const r = await c.query(
    `INSERT INTO customers (telegram_id, full_name) VALUES ($1, $2)
     ON CONFLICT (telegram_id) DO UPDATE
       SET full_name = COALESCE(customers.full_name, EXCLUDED.full_name)
     RETURNING *, (xmax = 0) AS is_new`,
    [tgId, name],
  );
  return r.rows[0];
}

export async function getCustomer(c: Db, id: number): Promise<Customer | null> {
  const r = await c.query('SELECT * FROM customers WHERE id = $1', [id]);
  return r.rows[0] ?? null;
}

export async function findByPhone(c: Db, phoneRaw: string): Promise<Customer | null> {
  const phone = normalizePhone(phoneRaw);
  if (!phone) return null;
  const r = await c.query('SELECT * FROM customers WHERE phone = $1', [phone]);
  return r.rows[0] ?? null;
}

/** Клиент, которого создал диспетчер по звонку (пока без Telegram). */
export async function findOrCreateByPhone(phoneRaw: string, name?: string | null): Promise<Customer> {
  const phone = normalizePhone(phoneRaw);
  if (!phone) throw new AppError('bad_phone');
  const r = await pool.query(
    `INSERT INTO customers (phone, full_name) VALUES ($1, $2)
     ON CONFLICT (phone) DO UPDATE SET full_name = COALESCE(customers.full_name, EXCLUDED.full_name)
     RETURNING *`,
    [phone, name ?? null],
  );
  return r.rows[0];
}

export async function setLang(customerId: number, lang: 'ru' | 'uz'): Promise<void> {
  await pool.query('UPDATE customers SET lang = $2 WHERE id = $1', [customerId, lang]);
}

/**
 * Привязывает телефон к Telegram-клиенту. Если диспетчер уже создавал клиента с этим
 * номером (без Telegram), записи объединяются, и история подписок и заявок сохраняется.
 */
export async function linkPhone(customerId: number, phoneRaw: string): Promise<Customer> {
  const phone = normalizePhone(phoneRaw);
  if (!phone) throw new AppError('bad_phone');
  return tx(async (c: PoolClient) => {
    const me = (await c.query('SELECT * FROM customers WHERE id = $1 FOR UPDATE', [customerId])).rows[0];
    if (!me) throw new AppError('customer_not_found');
    const other = (await c.query(
      'SELECT * FROM customers WHERE phone = $1 AND id <> $2 FOR UPDATE', [phone, customerId],
    )).rows[0];
    if (!other) {
      return (await c.query('UPDATE customers SET phone = $2 WHERE id = $1 RETURNING *', [customerId, phone])).rows[0];
    }
    if (other.telegram_id && other.telegram_id !== me.telegram_id) throw new AppError('phone_taken');
    const kids = (await c.query(
      `SELECT (SELECT count(*) FROM vehicles WHERE customer_id = $1)
            + (SELECT count(*) FROM subscriptions WHERE customer_id = $1)
            + (SELECT count(*) FROM service_requests WHERE customer_id = $1)
            + (SELECT count(*) FROM payments WHERE customer_id = $1) AS n`, [customerId],
    )).rows[0].n;
    if (kids > 0) throw new AppError('phone_taken');
    await c.query('DELETE FROM customers WHERE id = $1', [customerId]);
    return (await c.query(
      `UPDATE customers SET telegram_id = $2, lang = $3,
         full_name = COALESCE(full_name, $4),
         attributed_operator_id = COALESCE(attributed_operator_id, $5),
         attributed_at = COALESCE(attributed_at, $6)
       WHERE id = $1 RETURNING *`,
      [other.id, me.telegram_id, me.lang, me.full_name, me.attributed_operator_id, me.attributed_at],
    )).rows[0];
  });
}

/**
 * Атрибуция: первая ссылка оператора побеждает и действует attribution_window_days.
 * Позже другая ссылка может перезаписать привязку только после истечения окна.
 */
export async function attributeCustomer(customerId: number, refCode: string): Promise<boolean> {
  return tx(async (c) => {
    const op = (await c.query(
      `SELECT o.id FROM dealer_operators o JOIN dealers d ON d.id = o.dealer_id
       WHERE o.ref_code = $1 AND o.is_active AND d.is_active`, [refCode],
    )).rows[0];
    if (!op) return false;
    const cust = (await c.query('SELECT * FROM customers WHERE id = $1 FOR UPDATE', [customerId])).rows[0];
    if (!cust) return false;
    const windowDays = await getNum(c, 'attribution_window_days', 30);
    if (cust.attributed_operator_id && cust.attributed_at) {
      const fresh = (await c.query(
        `SELECT $1::timestamptz + make_interval(days => $2::int) > now() AS fresh`,
        [cust.attributed_at, windowDays],
      )).rows[0].fresh;
      if (fresh) return false;
    }
    await c.query(
      'UPDATE customers SET attributed_operator_id = $2, attributed_at = now() WHERE id = $1',
      [customerId, op.id],
    );
    return true;
  });
}

// ---- роли по Telegram ----

export interface OperatorRow { id: number; dealer_id: number; full_name: string; ref_code: string; telegram_id: number | null; dealer_name: string }
export interface ExecutorRow { id: number; full_name: string; phone: string; telegram_id: number | null; is_active: boolean }

/** Привязывает Telegram к оператору дилера или исполнителю, если телефон совпал с заведённым в админке. */
export async function claimRolesByPhone(tgId: number, phone: string): Promise<void> {
  await pool.query(
    `UPDATE dealer_operators SET telegram_id = $1
     WHERE phone = $2 AND is_active AND (telegram_id IS NULL OR telegram_id = $1)`, [tgId, phone]);
  await pool.query(
    `UPDATE executors SET telegram_id = $1
     WHERE phone = $2 AND is_active AND (telegram_id IS NULL OR telegram_id = $1)`, [tgId, phone]);
}

export async function getRoles(tgId: number): Promise<{ operator: OperatorRow | null; executor: ExecutorRow | null }> {
  const op = (await pool.query(
    `SELECT o.id, o.dealer_id, o.full_name, o.ref_code, o.telegram_id, d.name AS dealer_name
     FROM dealer_operators o JOIN dealers d ON d.id = o.dealer_id
     WHERE o.telegram_id = $1 AND o.is_active AND d.is_active`, [tgId])).rows[0] ?? null;
  const ex = (await pool.query(
    'SELECT id, full_name, phone, telegram_id, is_active FROM executors WHERE telegram_id = $1 AND is_active', [tgId],
  )).rows[0] ?? null;
  return { operator: op, executor: ex };
}
