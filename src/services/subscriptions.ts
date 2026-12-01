import type { PoolClient } from 'pg';
import { config } from '../config.js';
import { pool, tx, type Db } from '../db.js';
import { AppError } from '../lib/errors.js';
import { emitSubscriptionActivated } from '../lib/hooks.js';
import { normalizePlate, normalizeYear } from '../lib/util.js';
import { getNum } from './settings.js';

export interface PurchaseResult {
  subscriptionId: number;
  paymentId: number;
  amount: number;
  planCode: string;
  plate: string;
  year: number | null;
}

/**
 * Создаёт неоплаченную подписку и платёж. Если у клиента уже есть неоплаченная заявка
 * на тот же тариф и авто, она переиспользуется (чтобы не копить мусор).
 * priceOverride нужен для ручной выдачи из админки. year: год выпуска авто, сохраняется в карточке авто.
 */
export async function createPurchase(
  customerId: number, planCode: string, plateRaw: string,
  opts: { priceOverride?: number; manual?: boolean; year?: unknown } = {},
): Promise<PurchaseResult> {
  return tx(async (c) => {
    const plan = (await c.query('SELECT * FROM plans WHERE code = $1 AND is_active', [planCode])).rows[0];
    if (!plan) throw new AppError('plan_not_found');
    const plate = normalizePlate(plateRaw);
    if (!plate) throw new AppError('bad_plate');
    const yearGiven = opts.year !== undefined && opts.year !== null && opts.year !== '';
    const year = yearGiven ? normalizeYear(opts.year) : null;
    if (yearGiven && year === null) throw new AppError('bad_year');

    let vehicle = (await c.query('SELECT * FROM vehicles WHERE plate = $1', [plate])).rows[0];
    if (vehicle && vehicle.customer_id !== customerId) throw new AppError('plate_taken');
    if (!vehicle) {
      vehicle = (await c.query(
        'INSERT INTO vehicles (customer_id, plate, year) VALUES ($1, $2, $3) RETURNING *', [customerId, plate, year],
      )).rows[0];
    } else if (year !== null && vehicle.year !== year) {
      vehicle = (await c.query('UPDATE vehicles SET year = $2 WHERE id = $1 RETURNING *', [vehicle.id, year])).rows[0];
    }
    const result = { planCode, plate, year: (vehicle.year as number | null) ?? null };

    const live = (await c.query(
      `SELECT id FROM subscriptions WHERE vehicle_id = $1 AND status IN ('waiting','active','frozen') AND ends_at > now()`,
      [vehicle.id],
    )).rows[0];
    if (live) throw new AppError('already_subscribed');

    const price = opts.priceOverride ?? plan.price;
    if (!opts.manual) {
      const pending = (await c.query(
        `SELECT s.id AS sid, p.id AS pid FROM subscriptions s JOIN payments p ON p.id = s.payment_id
         WHERE s.customer_id = $1 AND s.vehicle_id = $2 AND s.plan_id = $3
           AND s.status = 'pending' AND p.status = 'created' LIMIT 1`,
        [customerId, vehicle.id, plan.id],
      )).rows[0];
      if (pending) {
        return { subscriptionId: pending.sid, paymentId: pending.pid, amount: price, ...result };
      }
    }

    const payment = (await c.query(
      `INSERT INTO payments (customer_id, provider, amount, raw)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [customerId, opts.manual ? 'fake' : config.paymentProvider, price, opts.manual ? { manual: true } : null],
    )).rows[0];
    const sub = (await c.query(
      `INSERT INTO subscriptions (customer_id, vehicle_id, plan_id, status, price_paid, payment_id)
       VALUES ($1, $2, $3, 'pending', $4, $5) RETURNING id`,
      [customerId, vehicle.id, plan.id, price, payment.id],
    )).rows[0];
    return { subscriptionId: sub.id, paymentId: payment.id, amount: price, ...result };
  });
}

/**
 * Подтверждение оплаты (вызывается заглушкой, а позже колбэками Payme и Click).
 * Идемпотентно: повторный вызов вернёт ту же подписку.
 */
export async function confirmPayment(paymentId: number, providerTxnId?: string): Promise<{ subscriptionId: number }> {
  const out = await tx(async (c) => {
    const p = (await c.query('SELECT * FROM payments WHERE id = $1 FOR UPDATE', [paymentId])).rows[0];
    if (!p) throw new AppError('payment_not_found');
    const existing = (await c.query('SELECT id FROM subscriptions WHERE payment_id = $1', [paymentId])).rows[0];
    if (!existing) throw new AppError('subscription_not_found');
    if (p.status === 'paid') return { subscriptionId: existing.id as number, fresh: false };
    if (p.status !== 'created') throw new AppError('payment_not_payable');

    await c.query(
      `UPDATE payments SET status = 'paid', paid_at = now(),
         provider_txn_id = COALESCE($2, provider_txn_id, $3) WHERE id = $1`,
      [paymentId, providerTxnId ?? null, `${p.provider}-${paymentId}`],
    );

    const s = (await c.query(
      `SELECT s.*, pl.duration_months, pl.wait_days
       FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id
       WHERE s.id = $1 FOR UPDATE OF s`, [existing.id],
    )).rows[0];

    await c.query(
      `UPDATE subscriptions SET
         status = (CASE WHEN $2::int > 0 THEN 'waiting' ELSE 'active' END)::subscription_status,
         purchased_at = now(), starts_at = now(),
         ends_at = now() + make_interval(months => $3::int),
         usable_from = now() + make_interval(days => $2::int)
       WHERE id = $1`,
      [s.id, s.wait_days, s.duration_months],
    );

    // снимок лимитов тарифа на момент покупки
    await c.query(
      `INSERT INTO subscription_balances (subscription_id, service_id, limit_count, per_year_cap)
       SELECT $1, ps.service_id, ps.limit_count, ps.per_year_cap FROM plan_services ps WHERE ps.plan_id = $2`,
      [s.id, s.plan_id],
    );

    await createCommissionIfAny(c, s);
    return { subscriptionId: s.id as number, fresh: true };
  });
  if (out.fresh) await emitSubscriptionActivated({ subscriptionId: out.subscriptionId });
  return { subscriptionId: out.subscriptionId };
}

async function createCommissionIfAny(c: PoolClient, sub: { id: number; customer_id: number; price_paid: number }): Promise<void> {
  if (sub.price_paid <= 0) return;
  const cust = (await c.query('SELECT * FROM customers WHERE id = $1', [sub.customer_id])).rows[0];
  if (!cust?.attributed_operator_id || !cust.attributed_at) return;

  const windowDays = await getNum(c, 'attribution_window_days', 30);
  const valid = (await c.query(
    `SELECT $1::timestamptz + make_interval(days => $2::int) > now() AS ok`, [cust.attributed_at, windowDays],
  )).rows[0].ok;
  if (!valid) return;

  const op = (await c.query(
    `SELECT o.*, d.is_active AS dealer_active FROM dealer_operators o
     JOIN dealers d ON d.id = o.dealer_id WHERE o.id = $1`, [cust.attributed_operator_id],
  )).rows[0];
  if (!op || !op.is_active || !op.dealer_active) return;
  // оператор не получает комиссию за подписку, купленную с его же Telegram
  if (op.telegram_id && cust.telegram_id && op.telegram_id === cust.telegram_id) return;

  const pct = await getNum(c, 'dealer_commission_percent', 0);
  const opPct = await getNum(c, 'operator_share_percent', 0);
  const holdDays = await getNum(c, 'commission_hold_days', 14);
  const dealerAmount = Math.round((sub.price_paid * pct) / 100);
  const operatorAmount = Math.round((dealerAmount * opPct) / 100);

  await c.query(
    `INSERT INTO commissions (subscription_id, dealer_id, operator_id, base_amount, dealer_percent, dealer_amount,
                              operator_percent, operator_amount, confirm_after)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(days => $9::int))`,
    [sub.id, op.dealer_id, op.id, sub.price_paid, pct, dealerAmount, opPct, operatorAmount, holdDays],
  );
  await c.query(
    'UPDATE subscriptions SET sold_by_operator_id = $2, sold_by_dealer_id = $3 WHERE id = $1',
    [sub.id, op.id, op.dealer_id],
  );
}

/** Статусы по времени: окончание ожидания и заморозки, истечение срока, подтверждение комиссий. */
export async function refreshStatuses(): Promise<void> {
  await pool.query(`UPDATE subscriptions SET status = 'active' WHERE status = 'waiting' AND usable_from <= now() AND ends_at > now()`);
  await pool.query(
    `UPDATE subscriptions s SET status = 'active'
     WHERE s.status = 'frozen' AND NOT EXISTS (
       SELECT 1 FROM subscription_freezes f
       WHERE f.subscription_id = s.id AND current_date BETWEEN f.starts_on AND f.ends_on)`);
  await pool.query(`UPDATE subscriptions SET status = 'expired' WHERE status IN ('active','waiting') AND ends_at <= now()`);
  await pool.query(
    `UPDATE commissions c SET status = 'confirmed', confirmed_at = now()
     WHERE c.status = 'pending' AND c.confirm_after <= now()`);
}

export async function freezeSubscription(subId: number, days: number, by: 'customer' | 'staff'): Promise<void> {
  if (!Number.isInteger(days) || days < 1) throw new AppError('bad_days');
  await tx(async (c) => {
    const s = (await c.query(
      `SELECT s.*, pl.max_freeze_days FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id
       WHERE s.id = $1 FOR UPDATE OF s`, [subId])).rows[0];
    if (!s) throw new AppError('subscription_not_found');
    if (s.status !== 'active') throw new AppError('not_active');
    if (days > s.max_freeze_days - s.frozen_days_used) throw new AppError('freeze_limit');
    await c.query(
      `INSERT INTO subscription_freezes (subscription_id, starts_on, ends_on, created_by)
       VALUES ($1, current_date, current_date + ($2::int - 1), $3)`, [subId, days, by]);
    await c.query(
      `UPDATE subscriptions SET status = 'frozen', frozen_days_used = frozen_days_used + $2::int,
         ends_at = ends_at + make_interval(days => $2::int) WHERE id = $1`, [subId, days]);
  });
}

export async function cancelSubscription(subId: number, refund: boolean): Promise<void> {
  await tx(async (c) => {
    const s = (await c.query('SELECT * FROM subscriptions WHERE id = $1 FOR UPDATE', [subId])).rows[0];
    if (!s) throw new AppError('subscription_not_found');
    await c.query(`UPDATE subscriptions SET status = 'cancelled' WHERE id = $1`, [subId]);
    await c.query(
      `UPDATE commissions SET status = 'cancelled' WHERE subscription_id = $1 AND status IN ('pending','confirmed')`, [subId]);
    if (refund && s.payment_id) {
      await c.query(`UPDATE payments SET status = 'refunded' WHERE id = $1 AND status = 'paid'`, [s.payment_id]);
    }
  });
}

/** Ручная корректировка баланса: списано/возвращено и расширение лимита. Всё пишется в журнал. */
export async function adjustBalance(
  subId: number, serviceCode: string, opts: { usedDelta?: number; limitDelta?: number; note: string },
): Promise<void> {
  await tx(async (c) => {
    const b = (await c.query(
      `SELECT b.*, s.id AS sid FROM subscription_balances b JOIN services s ON s.id = b.service_id
       WHERE b.subscription_id = $1 AND s.code = $2 FOR UPDATE OF b`, [subId, serviceCode])).rows[0];
    if (!b) throw new AppError('balance_not_found');
    const used = b.used + (opts.usedDelta ?? 0);
    const limit = b.limit_count === null ? null : b.limit_count + (opts.limitDelta ?? 0);
    if (used < 0 || (limit !== null && (limit < 0 || used + b.reserved > limit))) throw new AppError('bad_adjust');
    await c.query(
      'UPDATE subscription_balances SET used = $3, limit_count = $4 WHERE subscription_id = $1 AND service_id = $2',
      [subId, b.sid, used, limit]);
    await c.query(
      `INSERT INTO usage_ledger (subscription_id, service_id, kind, amount, note, created_by)
       VALUES ($1, $2, 'adjust', $3, $4, 'staff')`,
      [subId, b.sid, (opts.usedDelta ?? 0) + (opts.limitDelta ?? 0), opts.note]);
  });
}

export interface SubscriptionView {
  id: number; status: string; plate: string | null; year: number | null; plan_code: string; plan_name_ru: string; plan_name_uz: string;
  price_paid: number; starts_at: Date | null; ends_at: Date | null; usable_from: Date | null;
  max_freeze_days: number; frozen_days_used: number;
  balances: { code: string; name_ru: string; name_uz: string; limit_count: number | null; reserved: number; used: number }[];
}

export async function listCustomerSubscriptions(c: Db, customerId: number, onlyLive = false): Promise<SubscriptionView[]> {
  const subs = (await c.query(
    `SELECT s.id, s.status, v.plate, v.year, pl.code AS plan_code, pl.name_ru AS plan_name_ru, pl.name_uz AS plan_name_uz,
            s.price_paid, s.starts_at, s.ends_at, s.usable_from, pl.max_freeze_days, s.frozen_days_used
     FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id LEFT JOIN vehicles v ON v.id = s.vehicle_id
     WHERE s.customer_id = $1 AND s.status <> 'pending'
       ${onlyLive ? `AND s.status IN ('waiting','active','frozen')` : ''}
     ORDER BY s.created_at DESC`, [customerId])).rows;
  for (const s of subs) {
    s.balances = (await c.query(
      `SELECT sv.code, sv.name_ru, sv.name_uz, b.limit_count, b.reserved, b.used
       FROM subscription_balances b JOIN services sv ON sv.id = b.service_id
       WHERE b.subscription_id = $1 ORDER BY sv.sort_order`, [s.id])).rows;
  }
  return subs;
}
