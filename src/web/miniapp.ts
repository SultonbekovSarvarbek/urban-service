// Telegram Mini App: страница /app и JSON API /app/api/*.
// Клиент присылает initData в заголовке, сервер проверяет подпись токеном бота.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { t, type Lang } from '../bot/i18n.js';
import { config } from '../config.js';
import { pool } from '../db.js';
import { AppError } from '../lib/errors.js';
import { verifyInitData } from '../lib/tgauth.js';
import { fmtDate, normalizeYear } from '../lib/util.js';
import { attributeCustomer, setLang, upsertTelegramCustomer, type Customer } from '../services/customers.js';
import { createRequest, previewCoverage, transition, type RequestStatus } from '../services/requests.js';
import { confirmPayment, createPurchase, listCustomerSubscriptions } from '../services/subscriptions.js';
import { MINIAPP_PAGE } from './miniapp-page.js';

const ACTIVE: RequestStatus[] = ['new', 'searching', 'assigned', 'en_route', 'arrived'];
const WITH_EXECUTOR: RequestStatus[] = ['assigned', 'en_route', 'arrived'];

class HttpError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

async function authCustomer(req: FastifyRequest, firstCall = false): Promise<Customer> {
  if (!config.botToken) throw new HttpError(503, 'bot_not_configured');
  const raw = req.headers['x-tg-init-data'];
  const data = verifyInitData(typeof raw === 'string' ? raw : '', config.botToken);
  if (!data) throw new HttpError(401, 'unauthorized');

  const fullName = [data.user.first_name, data.user.last_name].filter(Boolean).join(' ') || null;
  const c = await upsertTelegramCustomer(pool, data.user.id, fullName);
  if (c.is_blocked) throw new HttpError(403, 'blocked');
  if (c.is_new && data.user.language_code === 'uz') {
    await setLang(c.id, 'uz');
    c.lang = 'uz';
  }
  // ссылка оператора вида t.me/<бот>?startapp=op_<код>
  if (firstCall && data.startParam?.startsWith('op_')) await attributeCustomer(c.id, data.startParam.slice(3));
  return c;
}

function fail(reply: FastifyReply, lang: Lang, e: unknown): FastifyReply {
  if (e instanceof HttpError) {
    return reply.code(e.status).send({ error: e.code, message: t(lang, e.code === 'blocked' ? 'blocked' : 'error') });
  }
  if (e instanceof AppError) {
    const code = ['forbidden', 'bad_transition'].includes(e.code) ? 'cancel_not_allowed' : e.code;
    const m = t(lang, code, { n: e.message });
    return reply.code(400).send({ error: e.code, message: m === code ? t(lang, 'error') : m });
  }
  console.error('[miniapp]', e);
  return reply.code(500).send({ error: 'internal', message: t(lang, 'error') });
}

async function buildState(c: Customer): Promise<unknown> {
  const plans = (await pool.query(
    `SELECT id, code, name_ru, name_uz, duration_months AS months, price FROM plans WHERE is_active ORDER BY sort_order, price`)).rows;
  const planServices = (await pool.query(
    `SELECT ps.plan_id, s.name_ru, s.name_uz, ps.limit_count AS "limit"
     FROM plan_services ps JOIN services s ON s.id = ps.service_id
     WHERE s.is_active AND ps.limit_count IS DISTINCT FROM 0 ORDER BY s.sort_order, s.id`)).rows;

  const svcRows = (await pool.query('SELECT code FROM services WHERE is_active ORDER BY sort_order, id')).rows;
  const services = [];
  for (const { code } of svcRows) {
    const p = await previewCoverage(c.id, code);
    services.push({
      code, name_ru: p.service.name_ru, name_uz: p.service.name_uz, price: p.service.list_price,
      covered: p.covered, unlimited: p.unlimited, left: p.left,
    });
  }

  const subs = (await listCustomerSubscriptions(pool, c.id, true)).map((s) => ({
    id: s.id, status: s.status, plate: s.plate, year: s.year, plan_ru: s.plan_name_ru, plan_uz: s.plan_name_uz,
    until: fmtDate(s.ends_at), usable_from: fmtDate(s.usable_from),
  }));

  const r = (await pool.query(
    `SELECT r.id, r.number, r.status, r.covered, r.extra_charge, r.finish_code, r.lat, r.address,
            s.name_ru, s.name_uz, e.full_name AS ex_name, e.phone AS ex_phone
     FROM service_requests r JOIN services s ON s.id = r.service_id LEFT JOIN executors e ON e.id = r.executor_id
     WHERE r.customer_id = $1 ORDER BY (r.status = ANY($2)) DESC, r.id DESC LIMIT 1`, [c.id, ACTIVE])).rows[0];
  const withExecutor = r && WITH_EXECUTOR.includes(r.status);

  return {
    me: { name: c.full_name, phone: c.phone, lang: c.lang },
    payment: config.paymentProvider,
    plans: plans.map((p) => ({
      code: p.code, name_ru: p.name_ru, name_uz: p.name_uz, months: p.months, price: p.price,
      services: planServices.filter((x) => x.plan_id === p.id).map(({ name_ru, name_uz, limit }) => ({ name_ru, name_uz, limit })),
    })),
    services,
    subs,
    request: r ? {
      id: r.id, number: r.number, status: r.status, active: ACTIVE.includes(r.status),
      covered: r.covered, price: r.extra_charge, name_ru: r.name_ru, name_uz: r.name_uz,
      has_location: r.lat !== null, address: r.address,
      executor: withExecutor ? { name: r.ex_name, phone: r.ex_phone } : null,
      code: withExecutor ? r.finish_code : null,
    } : null,
  };
}

const str = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.trim().slice(0, max);
  return s || null;
};

export function registerMiniApp(app: FastifyInstance): void {
  app.get('/app', async (_req, reply) => reply.type('text/html').header('cache-control', 'no-store').send(MINIAPP_PAGE));

  /** Обёртка: авторизация по initData и единая обработка ошибок. */
  const api = <B>(path: string, handler: (c: Customer, body: B) => Promise<unknown>, method: 'get' | 'post' = 'post') => {
    app[method](`/app/api/${path}`, async (req, reply) => {
      let lang: Lang = 'ru';
      try {
        const first = (req.query as { init?: string } | undefined)?.init === '1';
        const c = await authCustomer(req, first);
        lang = c.lang;
        return await handler(c, (req.body ?? {}) as B);
      } catch (e) {
        return fail(reply, lang, e);
      }
    });
  };

  api('state', (c) => buildState(c), 'get');

  api<{ lang?: string }>('lang', async (c, b) => {
    if (b.lang !== 'ru' && b.lang !== 'uz') throw new AppError('bad_lang');
    await setLang(c.id, b.lang);
    return { ok: true };
  });

  api<{ plan?: string; plate?: string; year?: unknown }>('purchase', async (c, b) => {
    if (!c.phone) throw new AppError('phone_required');
    const year = normalizeYear(b.year);
    if (!year) throw new AppError('bad_year'); // в Mini App год выпуска обязателен
    const p = await createPurchase(c.id, String(b.plan ?? ''), String(b.plate ?? ''), { year });
    return { paymentId: p.paymentId, amount: p.amount, plate: p.plate, year: p.year, plan: p.planCode };
  });

  api<{ paymentId?: number }>('pay', async (c, b) => {
    if (config.paymentProvider !== 'fake') throw new AppError('pay_unavailable');
    const paymentId = Number(b.paymentId);
    if (!Number.isSafeInteger(paymentId)) throw new AppError('payment_not_found');
    const own = (await pool.query('SELECT 1 FROM payments WHERE id = $1 AND customer_id = $2', [paymentId, c.id])).rowCount;
    if (!own) throw new AppError('payment_not_found');
    await confirmPayment(paymentId); // сообщение в чат отправит хук активации
    return { ok: true };
  });

  api<{ service?: string; lat?: number; lng?: number; address?: string; description?: string }>('request', async (c, b) => {
    if (!c.phone) throw new AppError('phone_required');
    const hasLoc = typeof b.lat === 'number' && typeof b.lng === 'number'
      && b.lat >= -90 && b.lat <= 90 && b.lng >= -180 && b.lng <= 180;
    const address = str(b.address, 300);
    if (!hasLoc && (!address || address.length < 5)) throw new AppError('location_required');
    const active = (await pool.query(
      'SELECT number FROM service_requests WHERE customer_id = $1 AND status = ANY($2) LIMIT 1', [c.id, ACTIVE])).rows[0];
    if (active) throw new AppError('have_active_req', String(active.number));
    const r = await createRequest({
      customerId: c.id, serviceCode: String(b.service ?? ''), channel: 'miniapp',
      lat: hasLoc ? b.lat : null, lng: hasLoc ? b.lng : null, address, description: str(b.description, 500),
    });
    return { id: r.id, number: r.number };
  });

  api<{ id?: number }>('request/cancel', async (c, b) => {
    const id = Number(b.id);
    if (!Number.isSafeInteger(id)) throw new AppError('request_not_found');
    await transition(id, 'cancelled', { actor: 'customer', actorId: c.id });
    return { ok: true };
  });
}
