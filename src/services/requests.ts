import { randomBytes, randomInt } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool, tx, type Db } from '../db.js';
import { AppError } from '../lib/errors.js';
import { emitRequestChange } from '../lib/hooks.js';
import { getNum } from './settings.js';

export type RequestStatus =
  | 'new' | 'searching' | 'assigned' | 'en_route' | 'arrived'
  | 'completed' | 'cancelled' | 'no_executor' | 'disputed';
export type Actor = 'customer' | 'staff' | 'executor' | 'system';
export type Channel = 'bot' | 'miniapp' | 'call' | 'manual';

export interface RequestRow {
  id: number; number: number; customer_id: number; subscription_id: number | null; vehicle_id: number | null;
  service_id: number; channel: Channel; status: RequestStatus; covered: boolean; extra_charge: number;
  lat: number | null; lng: number | null; address: string | null; description: string | null;
  executor_id: number | null; finish_code: string | null; cancel_reason: string | null; rating: number | null;
  created_at: Date; assigned_at: Date | null; arrived_at: Date | null; completed_at: Date | null; cancelled_at: Date | null;
}

export const ALLOWED: Record<RequestStatus, RequestStatus[]> = {
  new: ['searching', 'cancelled'],
  searching: ['assigned', 'cancelled', 'no_executor'],
  assigned: ['assigned', 'en_route', 'searching', 'cancelled'],
  en_route: ['arrived', 'searching', 'cancelled'],
  arrived: ['completed', 'cancelled', 'disputed'],
  completed: ['disputed'],
  no_executor: ['searching', 'cancelled'],
  cancelled: [],
  disputed: ['completed', 'cancelled'],
};

// что разрешено не-сотрудникам
const CUSTOMER_CANCEL_FROM: RequestStatus[] = ['new', 'searching', 'assigned', 'en_route'];
const EXECUTOR_STEPS: Partial<Record<RequestStatus, RequestStatus>> = {
  assigned: 'en_route', en_route: 'arrived', arrived: 'completed',
};

// ---------------------------------------------------------------------------
// Покрытие подпиской
// ---------------------------------------------------------------------------

interface Coverage {
  subscription_id: number; vehicle_id: number | null;
  limit_count: number | null; reserved: number; used: number;
}

async function findCoverage(c: Db, customerId: number, serviceId: number, vehicleId?: number | null): Promise<Coverage | null> {
  const rows = (await c.query(
    `SELECT s.id AS subscription_id, s.vehicle_id, b.limit_count, b.per_year_cap, b.reserved, b.used
     FROM subscriptions s
     JOIN subscription_balances b ON b.subscription_id = s.id AND b.service_id = $2
     WHERE s.customer_id = $1 AND s.status = 'active' AND s.ends_at > now() AND s.usable_from <= now()
     ORDER BY (s.vehicle_id IS NOT DISTINCT FROM $3::bigint) DESC, s.ends_at ASC`,
    [customerId, serviceId, vehicleId ?? null],
  )).rows;
  for (const row of rows) {
    if (row.limit_count !== null && row.reserved + row.used >= row.limit_count) continue;
    if (row.per_year_cap !== null) {
      const spent = (await c.query(
        `SELECT COALESCE(SUM(amount), 0) AS n FROM usage_ledger
         WHERE subscription_id = $1 AND service_id = $2 AND kind = 'consume' AND created_at > now() - interval '365 days'`,
        [row.subscription_id, serviceId],
      )).rows[0].n;
      if (spent + row.reserved >= row.per_year_cap) continue;
    }
    return row;
  }
  return null;
}

export interface CoveragePreview {
  service: { id: number; code: string; name_ru: string; name_uz: string; list_price: number };
  covered: boolean; left: number | null; unlimited: boolean; subscriptionId: number | null;
}

/** Что увидит клиент до создания заявки: покрывается подпиской или платно. */
export async function previewCoverage(customerId: number, serviceCode: string): Promise<CoveragePreview> {
  const svc = (await pool.query('SELECT * FROM services WHERE code = $1 AND is_active', [serviceCode])).rows[0];
  if (!svc) throw new AppError('service_not_found');
  const cov = await findCoverage(pool, customerId, svc.id);
  return {
    service: svc, covered: !!cov, subscriptionId: cov?.subscription_id ?? null,
    unlimited: !!cov && cov.limit_count === null,
    left: cov && cov.limit_count !== null ? cov.limit_count - cov.reserved - cov.used : null,
  };
}

// ---------------------------------------------------------------------------
// Журнал и лимиты
// ---------------------------------------------------------------------------

async function addEvent(
  c: PoolClient, requestId: number, from: RequestStatus | null, to: RequestStatus,
  actor: Actor, actorId: number | null, note?: string | null,
): Promise<void> {
  await c.query(
    `INSERT INTO request_events (request_id, from_status, to_status, actor, actor_id, note)
     VALUES ($1, $2, $3, $4, $5, $6)`, [requestId, from, to, actor, actorId, note ?? null]);
}

async function outstandingReserve(c: PoolClient, requestId: number): Promise<number> {
  const r = await c.query(
    `SELECT COALESCE(SUM(CASE kind WHEN 'reserve' THEN amount WHEN 'release' THEN -amount WHEN 'consume' THEN -amount ELSE 0 END), 0) AS n
     FROM usage_ledger WHERE request_id = $1`, [requestId]);
  return r.rows[0].n;
}

async function reserveLimit(c: PoolClient, r: RequestRow): Promise<boolean> {
  if (!r.subscription_id || !r.covered) return false;
  if ((await outstandingReserve(c, r.id)) > 0) return true;
  const sub = (await c.query('SELECT status, ends_at FROM subscriptions WHERE id = $1', [r.subscription_id])).rows[0];
  if (!sub || sub.status !== 'active' || new Date(sub.ends_at) <= new Date()) return false;
  const b = (await c.query(
    'SELECT * FROM subscription_balances WHERE subscription_id = $1 AND service_id = $2 FOR UPDATE',
    [r.subscription_id, r.service_id])).rows[0];
  if (!b) return false;
  if (b.limit_count !== null && b.reserved + b.used >= b.limit_count) return false;
  await c.query(
    'UPDATE subscription_balances SET reserved = reserved + 1 WHERE subscription_id = $1 AND service_id = $2',
    [r.subscription_id, r.service_id]);
  await c.query(
    `INSERT INTO usage_ledger (subscription_id, service_id, request_id, kind) VALUES ($1, $2, $3, 'reserve')`,
    [r.subscription_id, r.service_id, r.id]);
  return true;
}

async function releaseReserve(c: PoolClient, r: RequestRow, note: string): Promise<void> {
  if (!r.subscription_id) return;
  const out = await outstandingReserve(c, r.id);
  if (out <= 0) return;
  await c.query(
    'UPDATE subscription_balances SET reserved = reserved - $3 WHERE subscription_id = $1 AND service_id = $2',
    [r.subscription_id, r.service_id, out]);
  await c.query(
    `INSERT INTO usage_ledger (subscription_id, service_id, request_id, kind, amount, note) VALUES ($1, $2, $3, 'release', $4, $5)`,
    [r.subscription_id, r.service_id, r.id, out, note]);
}

async function consumeReserve(c: PoolClient, r: RequestRow): Promise<void> {
  if (!r.subscription_id) return;
  const out = await outstandingReserve(c, r.id);
  if (out <= 0) return;
  await c.query(
    `UPDATE subscription_balances SET reserved = reserved - $3, used = used + $3
     WHERE subscription_id = $1 AND service_id = $2`, [r.subscription_id, r.service_id, out]);
  await c.query(
    `INSERT INTO usage_ledger (subscription_id, service_id, request_id, kind, amount) VALUES ($1, $2, $3, 'consume', $4)`,
    [r.subscription_id, r.service_id, r.id, out]);
}

// ---------------------------------------------------------------------------
// Создание заявки
// ---------------------------------------------------------------------------

export interface CreateRequestInput {
  customerId: number; serviceCode: string; channel: Channel;
  lat?: number | null; lng?: number | null; address?: string | null; description?: string | null;
  vehicleId?: number | null; staffId?: number | null;
}

export async function createRequest(input: CreateRequestInput): Promise<RequestRow> {
  const row = await tx(async (c) => {
    const svc = (await c.query('SELECT * FROM services WHERE code = $1 AND is_active', [input.serviceCode])).rows[0];
    if (!svc) throw new AppError('service_not_found');
    const cust = (await c.query('SELECT * FROM customers WHERE id = $1', [input.customerId])).rows[0];
    if (!cust) throw new AppError('customer_not_found');
    if (cust.is_blocked) throw new AppError('customer_blocked');

    const cov = await findCoverage(c, input.customerId, svc.id, input.vehicleId);
    const inserted: RequestRow = (await c.query(
      `INSERT INTO service_requests
         (customer_id, subscription_id, vehicle_id, service_id, channel, status, covered, extra_charge,
          lat, lng, address, description, created_by_staff)
       VALUES ($1, $2, $3, $4, $5, 'new', $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
      [input.customerId, cov?.subscription_id ?? null, input.vehicleId ?? cov?.vehicle_id ?? null, svc.id, input.channel,
        !!cov, cov ? 0 : svc.list_price, input.lat ?? null, input.lng ?? null, input.address ?? null,
        input.description ?? null, input.staffId ?? null])).rows[0];
    const actor: Actor = input.staffId ? 'staff' : 'customer';
    await addEvent(c, inserted.id, null, 'new', actor, input.staffId ?? input.customerId);
    const moved: RequestRow = (await c.query(
      `UPDATE service_requests SET status = 'searching' WHERE id = $1 RETURNING *`, [inserted.id])).rows[0];
    await addEvent(c, inserted.id, 'new', 'searching', 'system', null);
    return moved;
  });
  await emitRequestChange({ requestId: row.id, from: 'new', to: 'searching', actor: input.staffId ? 'staff' : 'customer' });
  return row;
}

export async function setRequestLocation(requestId: number, lat: number, lng: number, address?: string | null): Promise<void> {
  if (!(lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180)) throw new AppError('bad_location');
  await pool.query(
    'UPDATE service_requests SET lat = $2, lng = $3, address = COALESCE($4, address) WHERE id = $1',
    [requestId, lat, lng, address ?? null]);
}

// ---------------------------------------------------------------------------
// Смена статуса
// ---------------------------------------------------------------------------

export interface TransitionOpts {
  actor: Actor; actorId?: number | null; note?: string | null;
  executorId?: number | null; finishCode?: string | null;
}

export async function transition(requestId: number, to: RequestStatus, opts: TransitionOpts): Promise<RequestRow> {
  const { row, from } = await tx(async (c) => {
    const r: RequestRow | undefined = (await c.query('SELECT * FROM service_requests WHERE id = $1 FOR UPDATE', [requestId])).rows[0];
    if (!r) throw new AppError('request_not_found');
    const from = r.status;
    if (!ALLOWED[from].includes(to)) throw new AppError('bad_transition', `${from} → ${to}`);

    // права по ролям
    if (opts.actor === 'customer') {
      if (to !== 'cancelled' || !CUSTOMER_CANCEL_FROM.includes(from)) throw new AppError('forbidden');
      if (opts.actorId !== r.customer_id) throw new AppError('forbidden');
    }
    if (opts.actor === 'executor') {
      if (!r.executor_id || opts.actorId !== r.executor_id) throw new AppError('forbidden');
      if (EXECUTOR_STEPS[from] !== to) throw new AppError('forbidden');
    }
    if ((to === 'cancelled' || to === 'disputed') && opts.actor === 'staff' && !opts.note) {
      throw new AppError('reason_required');
    }

    const svc = (await c.query('SELECT * FROM services WHERE id = $1', [r.service_id])).rows[0];
    const patch: Record<string, unknown> = { status: to };
    let note = opts.note ?? null;

    if (to === 'assigned') {
      const exId = opts.executorId ?? r.executor_id;
      if (!exId) throw new AppError('executor_required');
      const ex = (await c.query('SELECT * FROM executors WHERE id = $1', [exId])).rows[0];
      if (!ex || !ex.is_active) throw new AppError('executor_not_found');
      const skills = (await c.query('SELECT service_id FROM executor_services WHERE executor_id = $1', [exId])).rows;
      if (skills.length > 0 && !skills.some((s: { service_id: number }) => s.service_id === r.service_id)) {
        throw new AppError('executor_service_mismatch');
      }
      patch.executor_id = exId;
      patch.assigned_at = new Date();
      if (!r.finish_code) patch.finish_code = String(randomInt(1000, 10000));
      if (r.subscription_id && r.covered) {
        const ok = await reserveLimit(c, r);
        if (!ok) {
          patch.covered = false;
          patch.extra_charge = svc.list_price;
          note = [note, 'лимит исчерпан, услуга платная'].filter(Boolean).join('; ');
        }
      }
    }

    if (to === 'arrived') patch.arrived_at = new Date();

    if (to === 'completed') {
      if (opts.actor === 'executor' && (!opts.finishCode || opts.finishCode.trim() !== r.finish_code)) {
        throw new AppError('bad_code');
      }
      patch.completed_at = new Date();
      await consumeReserve(c, r);
      if (r.executor_id) {
        await c.query(
          `INSERT INTO executor_payouts (executor_id, request_id, amount) VALUES ($1, $2, $3)
           ON CONFLICT (request_id) DO NOTHING`, [r.executor_id, r.id, svc.executor_cost]);
      }
    }

    if (to === 'searching' && (from === 'assigned' || from === 'en_route')) {
      await releaseReserve(c, r, 'исполнитель снят');
      patch.executor_id = null;
      patch.assigned_at = null;
    }

    if (to === 'cancelled' || to === 'no_executor') {
      await releaseReserve(c, r, to === 'cancelled' ? 'заявка отменена' : 'нет исполнителя');
      if (to === 'cancelled') {
        patch.cancelled_at = new Date();
        patch.cancel_reason = opts.note ?? (opts.actor === 'customer' ? 'отменено клиентом' : null);
        await c.query(`UPDATE executor_payouts SET status = 'cancelled' WHERE request_id = $1 AND status = 'accrued'`, [r.id]);
      }
    }

    const keys = Object.keys(patch);
    const updated: RequestRow = (await c.query(
      `UPDATE service_requests SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`,
      [requestId, ...keys.map((k) => patch[k])])).rows[0];
    await addEvent(c, requestId, from, to, opts.actor, opts.actorId ?? null, note);
    return { row: updated, from };
  });
  await emitRequestChange({ requestId, from, to, actor: opts.actor });
  return row;
}

export async function rateRequest(requestId: number, customerId: number, rating: number): Promise<boolean> {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new AppError('bad_rating');
  const r = await pool.query(
    `UPDATE service_requests SET rating = $3 WHERE id = $1 AND customer_id = $2 AND status = 'completed'`,
    [requestId, customerId, rating]);
  return (r.rowCount ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Ссылка на геолокацию для звонков
// ---------------------------------------------------------------------------

export async function createLocationLink(requestId: number): Promise<{ token: string; expiresAt: Date }> {
  const ttl = await getNum(pool, 'location_link_ttl_minutes', 30);
  const token = randomBytes(16).toString('hex');
  const r = await pool.query(
    `INSERT INTO location_links (token, request_id, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3::int))
     RETURNING expires_at`, [token, requestId, ttl]);
  return { token, expiresAt: r.rows[0].expires_at };
}

export async function useLocationLink(token: string, lat: number, lng: number): Promise<number> {
  return tx(async (c) => {
    const l = (await c.query('SELECT * FROM location_links WHERE token = $1 FOR UPDATE', [token])).rows[0];
    if (!l || l.used_at || new Date(l.expires_at) <= new Date()) throw new AppError('link_invalid');
    if (!(lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180)) throw new AppError('bad_location');
    await c.query('UPDATE service_requests SET lat = $2, lng = $3 WHERE id = $1', [l.request_id, lat, lng]);
    await c.query('UPDATE location_links SET used_at = now() WHERE token = $1', [token]);
    await addEvent(c, l.request_id, null as unknown as RequestStatus, (await c.query(
      'SELECT status FROM service_requests WHERE id = $1', [l.request_id])).rows[0].status, 'customer', null,
      'клиент отправил геолокацию по ссылке');
    return l.request_id as number;
  });
}

export async function isLocationLinkValid(token: string): Promise<boolean> {
  const l = (await pool.query('SELECT used_at, expires_at FROM location_links WHERE token = $1', [token])).rows[0];
  return !!l && !l.used_at && new Date(l.expires_at) > new Date();
}
