import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { pool } from '../db.js';
import { AppError } from '../lib/errors.js';
import { esc, fmtDate, fmtDateTime, fmtMoney, normalizePhone } from '../lib/util.js';
import { findOrCreateByPhone, getCustomer } from '../services/customers.js';
import {
  ALLOWED, createLocationLink, createRequest, transition, type RequestStatus,
} from '../services/requests.js';
import {
  adjustBalance, cancelSubscription, confirmPayment, createPurchase, freezeSubscription, listCustomerSubscriptions,
} from '../services/subscriptions.js';
import { checkLogin, deny, loadUser } from './auth.js';
import { badge, link, opt, page, postForm, statusLabel, table, type Area } from './layout.js';
import { registerAdmin2 } from './admin2.js';

type Q = Record<string, string | undefined>;
type Body = Record<string, string | undefined>;

export const num = (v: unknown): number => Number(String(v ?? '').trim());
export const intOrNull = (v: unknown): number | null => {
  const s = String(v ?? '').trim();
  return s === '' ? null : Number(s);
};
const ERR_TEXT: Record<string, string> = {
  bad_phone: 'Неверный номер телефона', plate_taken: 'Госномер уже закреплён за другим клиентом',
  already_subscribed: 'На это авто уже есть действующая подписка', bad_plate: 'Неверный госномер: нужен формат 01 A123BC', bad_year: 'Неверный год выпуска',
  freeze_limit: 'Превышен лимит дней заморозки', not_active: 'Подписка не активна', bad_days: 'Неверное число дней',
  reason_required: 'Нужно указать причину', bad_transition: 'Такой переход статуса недоступен',
  bad_code: 'Неверный код завершения', no_executor: 'Нужно выбрать исполнителя', bad_adjust: 'Недопустимая корректировка',
  phone_taken: 'Телефон занят другим клиентом', forbidden: 'Действие запрещено',
  duplicate: 'Такая запись уже существует', bad_input: 'Проверьте введённые данные', weak_password: 'Пароль короче 8 символов',
};
export const errText = (e: unknown): string => {
  if (e instanceof AppError) return ERR_TEXT[e.code] ?? `Ошибка: ${e.code}`;
  console.error('[admin]', e);
  return 'Внутренняя ошибка';
};

/** GET-страница с проверкой доступа. */
export function getPage(app: FastifyInstance, path: string, area: Area | null,
  fn: (req: FastifyRequest<{ Querystring: Q; Params: Record<string, string> }>, reply: FastifyReply) => Promise<string>): void {
  app.get<{ Querystring: Q; Params: Record<string, string> }>(path, async (req, reply) => {
    if (deny(req, reply, area)) return reply;
    const html = await fn(req, reply);
    return reply.type('text/html').send(html);
  });
}

/** POST-действие: fn возвращает адрес для редиректа и текст сообщения. При ошибке возвращаемся назад с сообщением. */
export function postAction(app: FastifyInstance, path: string, area: Area | null,
  fn: (req: FastifyRequest<{ Body: Body; Params: Record<string, string> }>) => Promise<{ to: string; ok?: string }>): void {
  app.post<{ Body: Body; Params: Record<string, string> }>(path, async (req, reply) => {
    if (deny(req, reply, area)) return reply;
    const back = (req.headers.referer ? new URL(req.headers.referer, config.publicUrl).pathname : '/admin');
    try {
      const r = await fn(req);
      return reply.redirect(withMsg(r.to, r.ok ? { ok: r.ok } : {}));
    } catch (e) {
      return reply.redirect(withMsg(back, { err: errText(e) }));
    }
  });
}
const withMsg = (to: string, m: { ok?: string; err?: string }): string => {
  const [p, qs] = to.split('?');
  const u = new URLSearchParams(qs ?? '');
  if (m.ok) u.set('ok', m.ok);
  if (m.err) u.set('err', m.err);
  const s = u.toString();
  return s ? `${p}?${s}` : p;
};
export const flashOf = (q: Q) => ({ ok: q.ok, err: q.err });

const REQ_STATUSES: RequestStatus[] = ['new', 'searching', 'assigned', 'en_route', 'arrived', 'completed', 'cancelled', 'no_executor', 'disputed'];

export function registerAdmin(app: FastifyInstance): void {
  app.addHook('preHandler', async (req) => { await loadUser(req); });

  // --- вход ---
  app.get<{ Querystring: Q }>('/admin/login', async (req, reply) => {
    const body = `<form method="post" class="card" style="max-width:340px">
      <label>Логин</label><input name="login" autofocus required style="width:100%">
      <label>Пароль</label><input name="password" type="password" required style="width:100%">
      <p><button>Войти</button></p></form>`;
    return reply.type('text/html').send(page('Вход', body, null, flashOf(req.query)));
  });
  app.post<{ Body: Body }>('/admin/login', async (req, reply) => {
    const u = await checkLogin(String(req.body.login ?? '').trim(), String(req.body.password ?? ''));
    if (!u) return reply.redirect('/admin/login?err=' + encodeURIComponent('Неверный логин или пароль'));
    reply.setCookie('sid', String(u.id), { signed: true, httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 12,
      secure: config.publicUrl.startsWith('https') });
    return reply.redirect('/admin');
  });
  app.post('/admin/logout', async (_req, reply) => { reply.clearCookie('sid', { path: '/' }); return reply.redirect('/admin/login'); });

  // --- обзор ---
  getPage(app, '/admin', null, async (req) => {
    const s = (await pool.query(`SELECT
      (SELECT count(*) FROM service_requests WHERE status IN ('new','searching','assigned','en_route','arrived'))::int AS active_reqs,
      (SELECT count(*) FROM service_requests WHERE status IN ('new','searching','no_executor'))::int AS need_exec,
      (SELECT count(*) FROM service_requests WHERE created_at >= date_trunc('day', now()))::int AS today_reqs,
      (SELECT count(*) FROM subscriptions WHERE status IN ('active','waiting','frozen'))::int AS live_subs,
      (SELECT count(*) FROM subscriptions WHERE purchased_at >= date_trunc('month', now()))::int AS month_sales,
      (SELECT COALESCE(sum(price_paid),0) FROM subscriptions WHERE purchased_at >= date_trunc('month', now()) AND status <> 'cancelled')::bigint AS month_revenue,
      (SELECT count(*) FROM customers)::int AS customers,
      (SELECT COALESCE(sum(dealer_amount),0) FROM commissions WHERE status IN ('pending','confirmed'))::bigint AS owed`)).rows[0];
    const cards = [
      ['Активные заявки', s.active_reqs], ['Ждут исполнителя', s.need_exec], ['Заявок сегодня', s.today_reqs],
      ['Живые подписки', s.live_subs], ['Продаж за месяц', s.month_sales], ['Выручка за месяц', fmtMoney(s.month_revenue)],
      ['Клиентов', s.customers], ['К выплате дилерам', fmtMoney(s.owed)],
    ].map(([l, v]) => `<div class="card stat"><span class="muted">${esc(l)}</span><b>${esc(v)}</b></div>`).join('');
    const recent = (await pool.query(
      `SELECT r.id, r.number, r.status, r.created_at, s.name_ru, c.full_name, c.phone FROM service_requests r
       JOIN services s ON s.id = r.service_id JOIN customers c ON c.id = r.customer_id
       WHERE r.status IN ('new','searching','assigned','en_route','arrived','no_executor') ORDER BY r.id DESC LIMIT 15`)).rows;
    const body = `<div class="grid">${cards}</div><h2>Открытые заявки</h2>${table(['№', 'Услуга', 'Клиент', 'Статус', 'Создана'],
      recent.map((r) => [link(`/admin/requests/${r.id}`, `#${r.number}`), esc(r.name_ru), esc(`${r.full_name ?? ''} ${r.phone ?? ''}`), badge(r.status), esc(fmtDateTime(r.created_at))]),
      'Открытых заявок нет')}`;
    return page('Обзор', body, req.user, flashOf(req.query), '/admin');
  });

  // --- заявки ---
  getPage(app, '/admin/requests', 'requests', async (req) => {
    const st = req.query.status ?? '';
    const q = (req.query.q ?? '').trim();
    const params: unknown[] = [];
    const where: string[] = [];
    if (st) { params.push(st); where.push(`r.status = $${params.length}::request_status`); }
    if (q) { params.push(`%${q}%`); where.push(`(c.phone ILIKE $${params.length} OR c.full_name ILIKE $${params.length} OR r.number::text = trim(both '%' from $${params.length}))`); }
    const rows = (await pool.query(
      `SELECT r.id, r.number, r.status, r.channel, r.covered, r.created_at, s.name_ru, c.full_name, c.phone, e.full_name AS ex_name
       FROM service_requests r JOIN services s ON s.id = r.service_id JOIN customers c ON c.id = r.customer_id
       LEFT JOIN executors e ON e.id = r.executor_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY r.id DESC LIMIT 200`, params)).rows;
    const filter = `<form class="inline card" method="get"><select name="status"><option value="">Все статусы</option>${
      REQ_STATUSES.map((s) => opt(s, statusLabel(s), s === st)).join('')}</select>
      <input name="q" placeholder="Телефон, имя, №" value="${esc(q)}"><button>Найти</button>
      <a href="/admin/requests/new">+ Заявка по звонку</a></form>`;
    return page('Заявки', filter + table(['№', 'Создана', 'Услуга', 'Клиент', 'Канал', 'Покрытие', 'Исполнитель', 'Статус'],
      rows.map((r) => [link(`/admin/requests/${r.id}`, `#${r.number}`), esc(fmtDateTime(r.created_at)), esc(r.name_ru),
        esc(`${r.full_name ?? ''} ${r.phone ?? ''}`), esc(r.channel), r.covered ? 'подписка' : 'платно', esc(r.ex_name ?? ''), badge(r.status)])),
    req.user, flashOf(req.query), '/admin/requests');
  });

  getPage(app, '/admin/requests/new', 'requests', async (req) => {
    const svcs = (await pool.query('SELECT code, name_ru FROM services WHERE is_active ORDER BY sort_order, id')).rows;
    const body = `<form method="post" class="card" style="max-width:480px">
      <label>Телефон клиента</label><input name="phone" placeholder="+998 90 123 45 67" required>
      <label>Имя</label><input name="name">
      <label>Услуга</label><select name="service">${svcs.map((s) => opt(s.code, s.name_ru)).join('')}</select>
      <label>Где находится (со слов клиента)</label><input name="address" style="width:100%">
      <label>Что случилось</label><textarea name="description" rows="3" style="width:100%"></textarea>
      <p class="muted">После создания появится ссылка: отправьте её клиенту, он нажмёт кнопку, и координаты придут в заявку.</p>
      <button>Создать заявку</button></form>`;
    return page('Новая заявка по звонку', body, req.user, flashOf(req.query), '/admin/requests');
  });
  postAction(app, '/admin/requests/new', 'requests', async (req) => {
    const phone = String(req.body.phone ?? '');
    if (!normalizePhone(phone)) throw new AppError('bad_phone');
    const c = await findOrCreateByPhone(phone, req.body.name?.trim() || null);
    const r = await createRequest({
      customerId: c.id, serviceCode: String(req.body.service), channel: 'call', staffId: req.user!.id,
      address: req.body.address?.trim() || null, description: req.body.description?.trim() || null,
    });
    await createLocationLink(r.id);
    return { to: `/admin/requests/${r.id}`, ok: 'Заявка создана' };
  });

  getPage(app, '/admin/requests/:id', 'requests', async (req) => {
    const id = num(req.params.id);
    const r = (await pool.query(
      `SELECT r.*, s.name_ru, s.list_price, c.full_name, c.phone, c.telegram_id, e.full_name AS ex_name, e.phone AS ex_phone, v.plate, v.year AS car_year
       FROM service_requests r JOIN services s ON s.id = r.service_id JOIN customers c ON c.id = r.customer_id
       LEFT JOIN executors e ON e.id = r.executor_id LEFT JOIN vehicles v ON v.id = r.vehicle_id WHERE r.id = $1`, [id])).rows[0];
    if (!r) return page('Заявка не найдена', '', req.user);
    const events = (await pool.query('SELECT * FROM request_events WHERE request_id = $1 ORDER BY id', [id])).rows;
    const ledger = (await pool.query('SELECT * FROM usage_ledger WHERE request_id = $1 ORDER BY id', [id])).rows;
    const links = (await pool.query(
      `SELECT * FROM location_links WHERE request_id = $1 AND used_at IS NULL AND expires_at > now() ORDER BY expires_at DESC LIMIT 1`, [id])).rows[0];
    const executors = (await pool.query(
      `SELECT e.id, e.full_name, e.phone, e.is_online FROM executors e WHERE e.is_active
       AND (EXISTS (SELECT 1 FROM executor_services x WHERE x.executor_id = e.id AND x.service_id = $1)
            OR NOT EXISTS (SELECT 1 FROM executor_services))
       ORDER BY e.is_online DESC, e.full_name`, [r.service_id])).rows;

    const next = (ALLOWED[r.status as RequestStatus] ?? []).filter((s) => s !== 'assigned');
    const actions = next.map((to) => postForm(`/admin/requests/${id}/transition`,
      `<input type="hidden" name="to" value="${to}"><input name="note" placeholder="${['cancelled', 'disputed'].includes(to) ? 'Причина (обязательно)' : 'Комментарий'}">`,
      statusLabel(to), to === 'cancelled' ? 'danger' : 'sec')).join('<br>');
    const assign = ['searching', 'assigned', 'no_executor', 'new'].includes(r.status) ? postForm(`/admin/requests/${id}/assign`,
      `<select name="executor_id">${executors.map((e) => opt(e.id, `${e.is_online ? '● ' : ''}${e.full_name} ${e.phone}`, e.id === r.executor_id)).join('')}</select>`,
      r.status === 'assigned' ? 'Переназначить' : 'Назначить') : '';
    const locHtml = r.lat !== null
      ? `<a href="https://www.google.com/maps?q=${r.lat},${r.lng}" target="_blank" rel="noopener">${r.lat}, ${r.lng}</a>` : '<span class="muted">не получена</span>';
    const linkHtml = links
      ? `<div class="card"><b>Ссылка для клиента</b> (действует до ${esc(fmtDateTime(links.expires_at))}):<br><code>${esc(`${config.publicUrl}/loc/${links.token}`)}</code></div>` : '';

    const body = `<div class="row"><div class="card">
      <b>${esc(r.name_ru)}</b> ${badge(r.status)}<br>
      Клиент: ${link(`/admin/customers/${r.customer_id}`, r.full_name ?? 'без имени')} ${esc(r.phone ?? '')} ${r.telegram_id ? '(Telegram)' : ''}<br>
      Авто: ${esc(r.plate ?? '—')}${r.car_year ? `, ${esc(r.car_year)} г.` : ''}<br>
      Канал: ${esc(r.channel)} · Создана: ${esc(fmtDateTime(r.created_at))}<br>
      Покрытие: ${r.covered ? `по подписке ${r.subscription_id ? link(`/admin/subscriptions/${r.subscription_id}`, '#' + r.subscription_id) : ''}` : `платно, ${fmtMoney(r.extra_charge)} сум`}<br>
      Геолокация: ${locHtml}<br>Адрес: ${esc(r.address ?? '—')}<br>Описание: ${esc(r.description ?? '—')}<br>
      Исполнитель: ${r.ex_name ? esc(`${r.ex_name} ${r.ex_phone}`) : '—'}<br>
      ${r.finish_code && ['assigned', 'en_route', 'arrived'].includes(r.status) ? `Код завершения: <code>${esc(r.finish_code)}</code><br>` : ''}
      ${r.rating ? `Оценка: ${'⭐'.repeat(r.rating)}<br>` : ''}${r.cancel_reason ? `Причина отмены: ${esc(r.cancel_reason)}<br>` : ''}
      </div><div class="card"><b>Действия</b><br>${assign}<br>${actions}<br>
      ${r.lat === null ? postForm(`/admin/requests/${id}/locationlink`, '', 'Создать ссылку на геолокацию', 'sec') : ''}</div></div>
      ${linkHtml}
      <h2>История</h2>${table(['Время', 'Из', 'В', 'Кто', 'Комментарий'], events.map((e) => [esc(fmtDateTime(e.created_at)), esc(e.from_status ?? ''), esc(e.to_status), esc(e.actor), esc(e.note ?? '')]))}
      <h2>Списания лимита</h2>${table(['Время', 'Тип', 'Кол-во', 'Заметка'], ledger.map((l) => [esc(fmtDateTime(l.created_at)), esc(l.kind), esc(l.amount), esc(l.note ?? '')]), 'Нет движений')}`;
    return page(`Заявка №${r.number}`, body, req.user, flashOf(req.query), '/admin/requests');
  });
  postAction(app, '/admin/requests/:id/transition', 'requests', async (req) => {
    const id = num(req.params.id);
    await transition(id, req.body.to as RequestStatus, { actor: 'staff', actorId: req.user!.id, note: req.body.note?.trim() || null });
    return { to: `/admin/requests/${id}`, ok: 'Статус изменён' };
  });
  postAction(app, '/admin/requests/:id/assign', 'requests', async (req) => {
    const id = num(req.params.id);
    const ex = num(req.body.executor_id);
    if (!ex) throw new AppError('no_executor');
    const cur = (await pool.query('SELECT status FROM service_requests WHERE id = $1', [id])).rows[0]?.status;
    if (cur === 'new') await transition(id, 'searching', { actor: 'staff', actorId: req.user!.id });
    if (cur === 'no_executor') await transition(id, 'searching', { actor: 'staff', actorId: req.user!.id });
    await transition(id, 'assigned', { actor: 'staff', actorId: req.user!.id, executorId: ex });
    return { to: `/admin/requests/${id}`, ok: 'Исполнитель назначен' };
  });
  postAction(app, '/admin/requests/:id/locationlink', 'requests', async (req) => {
    const id = num(req.params.id);
    await createLocationLink(id);
    return { to: `/admin/requests/${id}`, ok: 'Ссылка создана' };
  });

  // --- клиенты ---
  getPage(app, '/admin/customers', 'customers', async (req) => {
    const q = (req.query.q ?? '').trim();
    const rows = (await pool.query(
      `SELECT c.id, c.full_name, c.phone, c.telegram_id, c.created_at,
              (SELECT count(*) FROM subscriptions s WHERE s.customer_id = c.id AND s.status IN ('active','waiting','frozen'))::int AS live,
              (SELECT count(*) FROM service_requests r WHERE r.customer_id = c.id)::int AS reqs
       FROM customers c WHERE ($1 = '' OR c.phone ILIKE $2 OR c.full_name ILIKE $2 OR EXISTS
         (SELECT 1 FROM vehicles v WHERE v.customer_id = c.id AND v.plate ILIKE $2)) ORDER BY c.id DESC LIMIT 200`, [q, `%${q}%`])).rows;
    const body = `<form class="inline card" method="get"><input name="q" placeholder="Телефон, имя или госномер" value="${esc(q)}"><button>Найти</button></form>${
      table(['Клиент', 'Телефон', 'Telegram', 'Живых подписок', 'Заявок', 'Создан'],
        rows.map((c) => [link(`/admin/customers/${c.id}`, c.full_name ?? 'без имени'), esc(c.phone ?? ''), c.telegram_id ? 'да' : '—', esc(c.live), esc(c.reqs), esc(fmtDate(c.created_at))]))}`;
    return page('Клиенты', body, req.user, flashOf(req.query), '/admin/customers');
  });

  getPage(app, '/admin/customers/:id', 'customers', async (req) => {
    const id = num(req.params.id);
    const c = await getCustomer(pool, id);
    if (!c) return page('Клиент не найден', '', req.user);
    const attr = c.attributed_operator_id ? (await pool.query(
      `SELECT o.full_name, d.name FROM dealer_operators o JOIN dealers d ON d.id = o.dealer_id WHERE o.id = $1`, [c.attributed_operator_id])).rows[0] : null;
    const subs = await listCustomerSubscriptions(pool, id);
    const reqs = (await pool.query(
      `SELECT r.id, r.number, r.status, r.created_at, r.covered, s.name_ru FROM service_requests r JOIN services s ON s.id = r.service_id
       WHERE r.customer_id = $1 ORDER BY r.id DESC LIMIT 50`, [id])).rows;
    const plans = (await pool.query('SELECT code, name_ru, price FROM plans WHERE is_active ORDER BY sort_order, price')).rows;
    const subCards = subs.map((s) => `<div class="card"><b>${link(`/admin/subscriptions/${s.id}`, `#${s.id} ${s.plan_name_ru}`)}</b> ${badge(s.status)}
      авто ${esc(s.plate ?? '—')}${s.year ? `, ${s.year} г.` : ''} · до ${esc(fmtDate(s.ends_at))} · оплачено ${fmtMoney(s.price_paid)}<br>
      ${s.balances.map((b) => esc(`${b.name_ru}: ${b.limit_count === null ? '∞' : `${Math.max(0, b.limit_count - b.used - b.reserved)}/${b.limit_count}`}`)).join(' · ')}</div>`).join('');
    const body = `<div class="card">${esc(c.full_name ?? 'без имени')} · ${esc(c.phone ?? 'нет телефона')} · ${c.telegram_id ? 'Telegram подключён' : 'без Telegram'} · язык ${esc(c.lang)}
      ${c.is_blocked ? ' · <b>заблокирован</b>' : ''}<br>
      Привязан к оператору: ${attr ? esc(`${attr.full_name} (${attr.name}) с ${fmtDate(c.attributed_at)}`) : '—'}</div>
      <h2>Подписки</h2>${subCards || '<div class="card muted">Подписок нет</div>'}
      <h2>Выдать подписку вручную</h2>
      <form method="post" action="/admin/customers/${id}/grant" class="card inline">
        <select name="plan">${plans.map((p) => opt(p.code, `${p.name_ru} (${fmtMoney(p.price)})`)).join('')}</select>
        <input name="plate" placeholder="Госномер 01 A123BC" required>
        <input name="year" placeholder="Год выпуска" inputmode="numeric" style="width:130px">
        <input name="price" placeholder="Цена (пусто = по тарифу, 0 = бесплатно)" style="width:280px">
        <button>Выдать (оплата принята)</button></form>
      <h2>Заявки</h2>${table(['№', 'Дата', 'Услуга', 'Покрытие', 'Статус'],
        reqs.map((r) => [link(`/admin/requests/${r.id}`, `#${r.number}`), esc(fmtDateTime(r.created_at)), esc(r.name_ru), r.covered ? 'подписка' : 'платно', badge(r.status)]), 'Заявок нет')}`;
    return page(c.full_name ?? c.phone ?? `Клиент #${id}`, body, req.user, flashOf(req.query), '/admin/customers');
  });
  postAction(app, '/admin/customers/:id/grant', 'subscriptions', async (req) => {
    const id = num(req.params.id);
    const price = intOrNull(req.body.price);
    const p = await createPurchase(id, String(req.body.plan), String(req.body.plate ?? ''),
      { manual: true, year: req.body.year, ...(price !== null ? { priceOverride: price } : {}) });
    await confirmPayment(p.paymentId, `manual-${p.paymentId}`);
    return { to: `/admin/customers/${id}`, ok: 'Подписка выдана' };
  });

  // --- подписки ---
  getPage(app, '/admin/subscriptions', 'subscriptions', async (req) => {
    const st = req.query.status ?? '';
    const rows = (await pool.query(
      `SELECT s.id, s.status, s.price_paid, s.purchased_at, s.ends_at, c.id AS cid, c.full_name, c.phone, v.plate, pl.name_ru, d.name AS dealer
       FROM subscriptions s JOIN customers c ON c.id = s.customer_id JOIN plans pl ON pl.id = s.plan_id
       LEFT JOIN vehicles v ON v.id = s.vehicle_id LEFT JOIN dealers d ON d.id = s.sold_by_dealer_id
       WHERE s.status <> 'pending' AND ($1 = '' OR s.status::text = $1) ORDER BY s.id DESC LIMIT 300`, [st])).rows;
    const filter = `<form class="inline card" method="get"><select name="status"><option value="">Все</option>${
      ['waiting', 'active', 'frozen', 'expired', 'cancelled'].map((s) => opt(s, statusLabel(s), s === st)).join('')}</select><button>Фильтр</button></form>`;
    return page('Подписки', filter + table(['№', 'Клиент', 'Авто', 'Тариф', 'Цена', 'Куплена', 'До', 'Дилер', 'Статус'],
      rows.map((r) => [link(`/admin/subscriptions/${r.id}`, `#${r.id}`), link(`/admin/customers/${r.cid}`, r.full_name ?? r.phone ?? '—'),
        esc(r.plate ?? ''), esc(r.name_ru), esc(fmtMoney(r.price_paid)), esc(fmtDate(r.purchased_at)), esc(fmtDate(r.ends_at)), esc(r.dealer ?? ''), badge(r.status)])),
    req.user, flashOf(req.query), '/admin/subscriptions');
  });

  getPage(app, '/admin/subscriptions/:id', 'subscriptions', async (req) => {
    const id = num(req.params.id);
    const cid = (await pool.query('SELECT customer_id FROM subscriptions WHERE id = $1', [id])).rows[0]?.customer_id;
    if (!cid) return page('Подписка не найдена', '', req.user);
    const s = (await listCustomerSubscriptions(pool, cid)).find((x) => x.id === id)
      ?? (await listCustomerSubscriptions(pool, cid, false))[0];
    const meta = (await pool.query(
      `SELECT s.*, c.full_name, c.phone, d.name AS dealer, o.full_name AS operator, p.provider, p.provider_txn_id
       FROM subscriptions s JOIN customers c ON c.id = s.customer_id LEFT JOIN dealers d ON d.id = s.sold_by_dealer_id
       LEFT JOIN dealer_operators o ON o.id = s.sold_by_operator_id LEFT JOIN payments p ON p.id = s.payment_id WHERE s.id = $1`, [id])).rows[0];
    const ledger = (await pool.query(
      `SELECT l.*, sv.name_ru, r.number FROM usage_ledger l JOIN services sv ON sv.id = l.service_id
       LEFT JOIN service_requests r ON r.id = l.request_id WHERE l.subscription_id = $1 ORDER BY l.id DESC LIMIT 100`, [id])).rows;
    const svcs = (await pool.query('SELECT code, name_ru FROM services ORDER BY sort_order, id')).rows;
    const live = ['active', 'waiting', 'frozen'].includes(meta.status);
    const body = `<div class="card">${link(`/admin/customers/${meta.customer_id}`, meta.full_name ?? meta.phone ?? 'клиент')} ${esc(meta.phone ?? '')} ·
      ${badge(meta.status)} · ${esc(s?.plan_name_ru ?? '')} · авто ${esc(s?.plate ?? '—')}<br>
      Куплена ${esc(fmtDateTime(meta.purchased_at))} · с ${esc(fmtDate(meta.usable_from))} · до ${esc(fmtDate(meta.ends_at))} · оплачено ${fmtMoney(meta.price_paid)} (${esc(meta.provider ?? '—')})<br>
      Дилер: ${esc(meta.dealer ?? '—')} / оператор: ${esc(meta.operator ?? '—')} · заморозка ${meta.frozen_days_used}/${s?.max_freeze_days ?? 0} дн.</div>
      <h2>Остатки по услугам</h2>${table(['Услуга', 'Лимит', 'В резерве', 'Использовано', 'Осталось'],
        (s?.balances ?? []).map((b) => [esc(b.name_ru), b.limit_count === null ? '∞' : esc(b.limit_count), esc(b.reserved), esc(b.used),
          b.limit_count === null ? '∞' : esc(Math.max(0, b.limit_count - b.used - b.reserved))]))}
      ${live ? `<h2>Действия</h2><div class="card">
        ${postForm(`/admin/subscriptions/${id}/freeze`, '<input name="days" type="number" min="1" placeholder="Дней" style="width:90px">', 'Заморозить', 'sec')}<br>
        ${postForm(`/admin/subscriptions/${id}/adjust`, `<select name="service">${svcs.map((x) => opt(x.code, x.name_ru)).join('')}</select>
          <input name="used" type="number" placeholder="± использовано" style="width:130px"><input name="limit" type="number" placeholder="± лимит" style="width:110px">
          <input name="note" placeholder="Причина (обязательно)" required>`, 'Скорректировать', 'sec')}<br>
        ${postForm(`/admin/subscriptions/${id}/cancel`, '<label style="display:inline"><input type="checkbox" name="refund" value="1"> вернуть деньги</label>', 'Отменить подписку', 'danger', 'Отменить подписку?')}
        </div>` : ''}
      <h2>Журнал лимитов</h2>${table(['Время', 'Услуга', 'Операция', 'Кол-во', 'Заявка', 'Заметка'],
        ledger.map((l) => [esc(fmtDateTime(l.created_at)), esc(l.name_ru), esc(l.kind), esc(l.amount), l.number ? esc(`#${l.number}`) : '', esc(l.note ?? '')]), 'Движений нет')}`;
    return page(`Подписка №${id}`, body, req.user, flashOf(req.query), '/admin/subscriptions');
  });
  postAction(app, '/admin/subscriptions/:id/freeze', 'subscriptions', async (req) => {
    const id = num(req.params.id);
    await freezeSubscription(id, num(req.body.days), 'staff');
    return { to: `/admin/subscriptions/${id}`, ok: 'Подписка заморожена' };
  });
  postAction(app, '/admin/subscriptions/:id/cancel', 'subscriptions', async (req) => {
    const id = num(req.params.id);
    await cancelSubscription(id, req.body.refund === '1');
    return { to: `/admin/subscriptions/${id}`, ok: 'Подписка отменена' };
  });
  postAction(app, '/admin/subscriptions/:id/adjust', 'subscriptions', async (req) => {
    const id = num(req.params.id);
    const note = (req.body.note ?? '').trim();
    if (!note) throw new AppError('reason_required');
    await adjustBalance(id, String(req.body.service), {
      usedDelta: intOrNull(req.body.used) ?? 0, limitDelta: intOrNull(req.body.limit) ?? 0, note: `${req.user!.login}: ${note}`,
    });
    return { to: `/admin/subscriptions/${id}`, ok: 'Остаток скорректирован' };
  });

  registerAdmin2(app);
}
