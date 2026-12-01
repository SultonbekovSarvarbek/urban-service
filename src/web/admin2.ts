import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import QRCode from 'qrcode';
import { getBot } from '../bot/bot.js';
import { config } from '../config.js';
import { pool } from '../db.js';
import { AppError } from '../lib/errors.js';
import { esc, fmtDate, fmtDateTime, fmtMoney, normalizePhone } from '../lib/util.js';
import { deny, hashPassword } from './auth.js';
import { flashOf, getPage, intOrNull, num, postAction } from './admin.js';
import { badge, link, opt, page, postForm, table } from './layout.js';

const botUsername = (): string => config.botUsername || getBot()?.botInfo.username || 'YOUR_BOT';
const opLink = (ref: string): string => `https://t.me/${botUsername()}?start=op_${ref}`;
const qrLink = (text: string): string => `/admin/qr?text=${encodeURIComponent(text)}`;

export function registerAdmin2(app: FastifyInstance): void {
  // QR-код для любой ссылки (нужен вход в админку).
  app.get<{ Querystring: { text?: string } }>('/admin/qr', async (req, reply) => {
    if (deny(req, reply, 'dealers')) return reply;
    const text = (req.query.text ?? '').slice(0, 500);
    if (!text) return reply.code(400).send('text required');
    const png = await QRCode.toBuffer(text, { width: 500, margin: 2 });
    return reply.type('image/png').send(png);
  });

  // --- дилеры ---
  getPage(app, '/admin/dealers', 'dealers', async (req) => {
    const rows = (await pool.query(
      `SELECT d.id, d.name, d.code, d.is_active,
        (SELECT count(*) FROM dealer_operators o WHERE o.dealer_id = d.id)::int AS ops,
        (SELECT count(*) FROM subscriptions s WHERE s.sold_by_dealer_id = d.id AND s.status <> 'pending' AND s.status <> 'cancelled')::int AS sales,
        (SELECT COALESCE(sum(s.price_paid),0) FROM subscriptions s WHERE s.sold_by_dealer_id = d.id AND s.status NOT IN ('pending','cancelled'))::bigint AS revenue,
        (SELECT COALESCE(sum(c.dealer_amount),0) FROM commissions c WHERE c.dealer_id = d.id AND c.status IN ('pending','confirmed'))::bigint AS owed,
        (SELECT COALESCE(sum(c.dealer_amount),0) FROM commissions c WHERE c.dealer_id = d.id AND c.status = 'paid')::bigint AS paid
       FROM dealers d ORDER BY d.id DESC`)).rows;
    const pct = (await pool.query(`SELECT value FROM settings WHERE key = 'dealer_commission_percent'`)).rows[0]?.value;
    const body = `<div class="card muted">Единая комиссия дилеров: <b>${esc(pct)}%</b> (меняется в разделе «Настройки», действует на новые продажи).</div>
      <form method="post" action="/admin/dealers" class="card inline">
        <input name="name" placeholder="Название дилера" required><input name="code" placeholder="Код (латиница)" required>
        <input name="contact" placeholder="Контакт"><button>Добавить дилера</button></form>
      ${table(['Дилер', 'Код', 'Операторов', 'Продаж', 'Выручка', 'К выплате', 'Выплачено', 'Статус'],
        rows.map((d) => [link(`/admin/dealers/${d.id}`, d.name), esc(d.code), esc(d.ops), esc(d.sales), esc(fmtMoney(d.revenue)),
          esc(fmtMoney(d.owed)), esc(fmtMoney(d.paid)), d.is_active ? badge('active') : badge('expired')]), 'Дилеров пока нет')}`;
    return page('Дилеры', body, req.user, flashOf(req.query), '/admin/dealers');
  });
  postAction(app, '/admin/dealers', 'dealers', async (req) => {
    const code = String(req.body.code ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const name = String(req.body.name ?? '').trim();
    if (!code || !name) throw new AppError('bad_input');
    const r = await pool.query('INSERT INTO dealers (name, code, contact) VALUES ($1, $2, $3) RETURNING id',
      [name, code, req.body.contact?.trim() || null]).catch((e) => { if (e.code === '23505') throw new AppError('duplicate'); throw e; });
    return { to: `/admin/dealers/${r.rows[0].id}`, ok: 'Дилер добавлен' };
  });

  getPage(app, '/admin/dealers/:id', 'dealers', async (req) => {
    const id = num(req.params.id);
    const d = (await pool.query('SELECT * FROM dealers WHERE id = $1', [id])).rows[0];
    if (!d) return page('Дилер не найден', '', req.user);
    const ops = (await pool.query(
      `SELECT o.*, (SELECT count(*) FROM customers c WHERE c.attributed_operator_id = o.id)::int AS clients,
        (SELECT count(*) FROM subscriptions s WHERE s.sold_by_operator_id = o.id AND s.status NOT IN ('pending','cancelled'))::int AS sales,
        (SELECT COALESCE(sum(c.operator_amount),0) FROM commissions c WHERE c.operator_id = o.id AND c.status <> 'cancelled')::bigint AS earned
       FROM dealer_operators o WHERE o.dealer_id = $1 ORDER BY o.id`, [id])).rows;
    const sales = (await pool.query(
      `SELECT s.id, s.purchased_at, s.price_paid, s.status, pl.name_ru, o.full_name AS op, c.dealer_amount, c.status AS cstatus
       FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id LEFT JOIN dealer_operators o ON o.id = s.sold_by_operator_id
       LEFT JOIN commissions c ON c.subscription_id = s.id
       WHERE s.sold_by_dealer_id = $1 AND s.status <> 'pending' ORDER BY s.id DESC LIMIT 100`, [id])).rows;
    const body = `<div class="card">Код: <code>${esc(d.code)}</code> · ${esc(d.contact ?? '')} · ${d.is_active ? 'активен' : 'отключён'}
      ${postForm(`/admin/dealers/${id}/toggle`, '', d.is_active ? 'Отключить' : 'Включить', 'sec')}</div>
      <h2>Операторы и ссылки</h2>
      <form method="post" action="/admin/dealers/${id}/operators" class="card inline">
        <input name="full_name" placeholder="ФИО оператора" required><input name="phone" placeholder="Телефон (для входа в бот)">
        <button>Добавить оператора</button></form>
      ${table(['Оператор', 'Телефон', 'Telegram', 'Ссылка', 'QR', 'Клиентов', 'Продаж', 'Заработал', ''],
        ops.map((o) => [esc(o.full_name), esc(o.phone ?? ''), o.telegram_id ? 'подключён' : 'не входил',
          `<code>${esc(opLink(o.ref_code))}</code>`, `<a href="${esc(qrLink(opLink(o.ref_code)))}" target="_blank">QR</a>`,
          esc(o.clients), esc(o.sales), esc(fmtMoney(o.earned)),
          postForm(`/admin/operators/${o.id}/toggle`, '', o.is_active ? 'Отключить' : 'Включить', 'sec')]), 'Операторов нет')}
      <h2>Ссылка дилера целиком</h2><div class="card muted">Каждому оператору выдаётся своя ссылка: так видно, кто именно привёл клиента.
        Оператор входит в бот по телефону, указанному выше, и сам видит свою ссылку и QR.</div>
      <h2>Продажи</h2>${table(['№', 'Дата', 'Тариф', 'Оператор', 'Сумма', 'Комиссия', 'Статус комиссии', 'Статус'],
        sales.map((s) => [link(`/admin/subscriptions/${s.id}`, `#${s.id}`), esc(fmtDate(s.purchased_at)), esc(s.name_ru), esc(s.op ?? ''),
          esc(fmtMoney(s.price_paid)), s.dealer_amount === null ? '—' : esc(fmtMoney(s.dealer_amount)), s.cstatus ? badge(s.cstatus) : '', badge(s.status)]), 'Продаж нет')}`;
    return page(`Дилер: ${d.name}`, body, req.user, flashOf(req.query), '/admin/dealers');
  });
  postAction(app, '/admin/dealers/:id/toggle', 'dealers', async (req) => {
    const id = num(req.params.id);
    await pool.query('UPDATE dealers SET is_active = NOT is_active WHERE id = $1', [id]);
    return { to: `/admin/dealers/${id}` };
  });
  postAction(app, '/admin/dealers/:id/operators', 'dealers', async (req) => {
    const id = num(req.params.id);
    const phoneRaw = String(req.body.phone ?? '').trim();
    const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
    if (phoneRaw && !phone) throw new AppError('bad_phone');
    await pool.query(
      'INSERT INTO dealer_operators (dealer_id, full_name, phone, ref_code) VALUES ($1, $2, $3, $4)',
      [id, String(req.body.full_name ?? '').trim(), phone, randomBytes(4).toString('hex')]);
    return { to: `/admin/dealers/${id}`, ok: 'Оператор добавлен' };
  });
  postAction(app, '/admin/operators/:id/toggle', 'dealers', async (req) => {
    const r = await pool.query('UPDATE dealer_operators SET is_active = NOT is_active WHERE id = $1 RETURNING dealer_id', [num(req.params.id)]);
    return { to: `/admin/dealers/${r.rows[0]?.dealer_id ?? ''}` };
  });

  // --- комиссии ---
  getPage(app, '/admin/commissions', 'commissions', async (req) => {
    const st = req.query.status ?? '';
    const rows = (await pool.query(
      `SELECT c.*, d.name AS dealer, o.full_name AS operator, s.id AS sid, pl.name_ru
       FROM commissions c JOIN dealers d ON d.id = c.dealer_id LEFT JOIN dealer_operators o ON o.id = c.operator_id
       JOIN subscriptions s ON s.id = c.subscription_id JOIN plans pl ON pl.id = s.plan_id
       WHERE ($1 = '' OR c.status::text = $1) ORDER BY c.id DESC LIMIT 300`, [st])).rows;
    const sum = (await pool.query(
      `SELECT d.id, d.name, COALESCE(sum(c.dealer_amount) FILTER (WHERE c.status = 'confirmed'), 0)::bigint AS to_pay
       FROM dealers d JOIN commissions c ON c.dealer_id = d.id GROUP BY d.id, d.name
       HAVING sum(c.dealer_amount) FILTER (WHERE c.status = 'confirmed') > 0 ORDER BY d.name`)).rows;
    const body = `<h2>К выплате (подтверждённые)</h2>${table(['Дилер', 'Сумма', ''],
        sum.map((s) => [esc(s.name), esc(fmtMoney(s.to_pay)),
          postForm('/admin/commissions/pay-dealer', `<input type="hidden" name="dealer_id" value="${s.id}">`, 'Отметить всё выплаченным', '', 'Отметить все подтверждённые комиссии дилера выплаченными?')]), 'Нет подтверждённых начислений')}
      <h2>Начисления</h2>
      <form class="inline card" method="get"><select name="status"><option value="">Все</option>${
        ['pending', 'confirmed', 'paid', 'cancelled'].map((s) => opt(s, s, s === st)).join('')}</select><button>Фильтр</button></form>
      ${table(['№', 'Дилер', 'Оператор', 'Подписка', 'База', '%', 'Дилеру', 'Из них оператору', 'Подтв. после', 'Статус', ''],
        rows.map((c) => [esc(c.id), esc(c.dealer), esc(c.operator ?? ''), link(`/admin/subscriptions/${c.sid}`, `#${c.sid} ${c.name_ru}`),
          esc(fmtMoney(c.base_amount)), esc(c.dealer_percent), esc(fmtMoney(c.dealer_amount)), esc(fmtMoney(c.operator_amount)),
          esc(fmtDate(c.confirm_after)), badge(c.status),
          [c.status === 'pending' ? postForm(`/admin/commissions/${c.id}/set`, '<input type="hidden" name="to" value="confirmed">', 'Подтвердить', 'sec') : '',
            c.status === 'confirmed' ? postForm(`/admin/commissions/${c.id}/set`, '<input type="hidden" name="to" value="paid">', 'Выплачено') : '',
            ['pending', 'confirmed'].includes(c.status) ? postForm(`/admin/commissions/${c.id}/set`, '<input type="hidden" name="to" value="cancelled">', 'Отмена', 'danger', 'Отменить начисление?') : ''].join(' ')]))}`;
    return page('Комиссии дилеров', body, req.user, flashOf(req.query), '/admin/commissions');
  });
  postAction(app, '/admin/commissions/:id/set', 'commissions', async (req) => {
    const to = String(req.body.to);
    const allowed: Record<string, string> = { confirmed: 'pending', paid: 'confirmed', cancelled: 'pending,confirmed' };
    if (!allowed[to]) throw new AppError('bad_input');
    await pool.query(
      `UPDATE commissions SET status = $2::commission_status,
         confirmed_at = CASE WHEN $2 = 'confirmed' THEN now() ELSE confirmed_at END,
         paid_at = CASE WHEN $2 = 'paid' THEN now() ELSE paid_at END
       WHERE id = $1 AND status::text = ANY($3)`, [num(req.params.id), to, allowed[to].split(',')]);
    return { to: '/admin/commissions', ok: 'Готово' };
  });
  postAction(app, '/admin/commissions/pay-dealer', 'commissions', async (req) => {
    await pool.query(`UPDATE commissions SET status = 'paid', paid_at = now() WHERE dealer_id = $1 AND status = 'confirmed'`, [num(req.body.dealer_id)]);
    return { to: '/admin/commissions', ok: 'Отмечено выплаченным' };
  });

  // --- исполнители ---
  getPage(app, '/admin/executors', 'executors', async (req) => {
    const rows = (await pool.query(
      `SELECT e.*, (SELECT count(*) FROM service_requests r WHERE r.executor_id = e.id AND r.status = 'completed')::int AS done,
        (SELECT COALESCE(sum(p.amount),0) FROM executor_payouts p WHERE p.executor_id = e.id AND p.status IN ('accrued','approved'))::bigint AS owed
       FROM executors e ORDER BY e.is_active DESC, e.full_name`)).rows;
    const body = `<form method="post" action="/admin/executors" class="card inline">
        <input name="full_name" placeholder="ФИО" required><input name="phone" placeholder="Телефон (для входа в бот)" required>
        <input name="company" placeholder="Компания"><select name="type"><option value="partner">партнёр</option><option value="own">свой</option></select>
        <button>Добавить исполнителя</button></form>
      ${table(['Исполнитель', 'Телефон', 'Тип', 'Telegram', 'Выполнено', 'К выплате', ''],
        rows.map((e) => [link(`/admin/executors/${e.id}`, e.full_name + (e.is_active ? '' : ' (откл.)')), esc(e.phone), esc(e.type),
          e.telegram_id ? 'подключён' : 'не входил', esc(e.done), esc(fmtMoney(e.owed)), esc(e.company ?? '')]), 'Исполнителей нет')}`;
    return page('Исполнители', body, req.user, flashOf(req.query), '/admin/executors');
  });
  postAction(app, '/admin/executors', 'executors', async (req) => {
    const phone = normalizePhone(String(req.body.phone ?? ''));
    if (!phone) throw new AppError('bad_phone');
    const r = await pool.query('INSERT INTO executors (full_name, phone, company, type) VALUES ($1, $2, $3, $4) RETURNING id',
      [String(req.body.full_name ?? '').trim(), phone, req.body.company?.trim() || null, req.body.type === 'own' ? 'own' : 'partner']);
    return { to: `/admin/executors/${r.rows[0].id}`, ok: 'Исполнитель добавлен' };
  });
  getPage(app, '/admin/executors/:id', 'executors', async (req) => {
    const id = num(req.params.id);
    const e = (await pool.query('SELECT * FROM executors WHERE id = $1', [id])).rows[0];
    if (!e) return page('Не найден', '', req.user);
    const svcs = (await pool.query(
      `SELECT s.id, s.name_ru, EXISTS (SELECT 1 FROM executor_services x WHERE x.executor_id = $1 AND x.service_id = s.id) AS on
       FROM services s ORDER BY s.sort_order, s.id`, [id])).rows;
    const payouts = (await pool.query(
      `SELECT p.*, r.number, s.name_ru FROM executor_payouts p JOIN service_requests r ON r.id = p.request_id JOIN services s ON s.id = r.service_id
       WHERE p.executor_id = $1 ORDER BY p.id DESC LIMIT 100`, [id])).rows;
    const body = `<div class="card">${esc(e.full_name)} · ${esc(e.phone)} · ${esc(e.type)} · ${e.telegram_id ? 'Telegram подключён' : 'в бот не входил'}
      ${postForm(`/admin/executors/${id}/toggle`, '', e.is_active ? 'Отключить' : 'Включить', 'sec')}</div>
      <h2>Какие услуги выполняет</h2>
      <form method="post" action="/admin/executors/${id}/services" class="card">${svcs.map((s) =>
        `<label style="display:inline-block;margin-right:14px"><input type="checkbox" name="svc_${s.id}" value="1"${s.on ? ' checked' : ''}> ${esc(s.name_ru)}</label>`).join('')}
        <p><button>Сохранить</button></p><span class="muted">Если ни у кого не отмечено ни одной услуги, при назначении показываются все исполнители.</span></form>
      <h2>Выплаты</h2>${postForm(`/admin/executors/${id}/pay`, '', 'Отметить все начисленные выплаченными', '', 'Отметить выплаченными?')}
      ${table(['Заявка', 'Услуга', 'Сумма', 'Статус', 'Создана', 'Выплачена'],
        payouts.map((p) => [link(`/admin/requests/${p.request_id}`, `#${p.number}`), esc(p.name_ru), esc(fmtMoney(p.amount)), badge(p.status),
          esc(fmtDateTime(p.created_at)), esc(fmtDateTime(p.paid_at))]), 'Выплат пока нет')}`;
    return page(`Исполнитель: ${e.full_name}`, body, req.user, flashOf(req.query), '/admin/executors');
  });
  postAction(app, '/admin/executors/:id/toggle', 'executors', async (req) => {
    const id = num(req.params.id);
    await pool.query('UPDATE executors SET is_active = NOT is_active WHERE id = $1', [id]);
    return { to: `/admin/executors/${id}` };
  });
  postAction(app, '/admin/executors/:id/services', 'executors', async (req) => {
    const id = num(req.params.id);
    const ids = Object.keys(req.body).filter((k) => k.startsWith('svc_')).map((k) => Number(k.slice(4)));
    await pool.query('DELETE FROM executor_services WHERE executor_id = $1', [id]);
    for (const s of ids) await pool.query('INSERT INTO executor_services VALUES ($1, $2)', [id, s]);
    return { to: `/admin/executors/${id}`, ok: 'Сохранено' };
  });
  postAction(app, '/admin/executors/:id/pay', 'executors', async (req) => {
    const id = num(req.params.id);
    await pool.query(`UPDATE executor_payouts SET status = 'paid', paid_at = now() WHERE executor_id = $1 AND status IN ('accrued','approved')`, [id]);
    return { to: `/admin/executors/${id}`, ok: 'Выплаты отмечены' };
  });

  // --- тарифы и услуги ---
  getPage(app, '/admin/catalog', 'catalog', async (req) => {
    const svcs = (await pool.query('SELECT * FROM services ORDER BY sort_order, id')).rows;
    const plans = (await pool.query('SELECT * FROM plans ORDER BY sort_order, price')).rows;
    const ps = (await pool.query('SELECT * FROM plan_services')).rows;
    const svcRows = svcs.map((s) => [esc(s.name_ru), `<form class="inline" method="post" action="/admin/catalog/services/${s.id}">
      <input name="list_price" type="number" min="0" value="${s.list_price}" style="width:110px"> <input name="executor_cost" type="number" min="0" value="${s.executor_cost}" style="width:110px">
      <label style="display:inline"><input type="checkbox" name="is_active" value="1"${s.is_active ? ' checked' : ''}> активна</label><button class="sec">Сохранить</button></form>`]);
    const planBlocks = plans.map((p) => `<div class="card"><b>${esc(p.name_ru)}</b> ${p.is_active ? '' : badge('expired')}
      <form class="inline" method="post" action="/admin/catalog/plans/${p.id}">
        <label style="display:inline">цена <input name="price" type="number" min="0" value="${p.price}" style="width:110px"></label>
        <label style="display:inline">ожидание, дн. <input name="wait_days" type="number" min="0" value="${p.wait_days}" style="width:70px"></label>
        <label style="display:inline">заморозка, дн. <input name="max_freeze_days" type="number" min="0" value="${p.max_freeze_days}" style="width:70px"></label>
        <label style="display:inline"><input type="checkbox" name="is_active" value="1"${p.is_active ? ' checked' : ''}> продаётся</label><button class="sec">Сохранить</button></form>
      <form method="post" action="/admin/catalog/plans/${p.id}/limits">${table(['Услуга', 'Лимит (пусто = без лимита)', 'Потолок в год (fair use)'],
        svcs.map((s) => {
          const row = ps.find((x) => x.plan_id === p.id && x.service_id === s.id);
          return [esc(s.name_ru), `<input name="limit_${s.id}" type="number" min="0" value="${row?.limit_count ?? ''}" placeholder="${row ? '∞' : 'нет в тарифе'}" style="width:130px">
            <label style="display:inline"><input type="checkbox" name="in_${s.id}" value="1"${row ? ' checked' : ''}> в тарифе</label>`,
          `<input name="cap_${s.id}" type="number" min="0" value="${row?.per_year_cap ?? ''}" style="width:110px">`];
        }))}<button>Сохранить лимиты</button></form></div>`).join('');
    const body = `<div class="card muted">Изменения цен и лимитов действуют на новые покупки. Уже оформленные подписки сохраняют условия, на которых куплены.</div>
      <h2>Услуги (разовая цена вне подписки / выплата исполнителю)</h2>${table(['Услуга', 'Цены'], svcRows)}<h2>Тарифы</h2>${planBlocks}`;
    return page('Тарифы и услуги', body, req.user, flashOf(req.query), '/admin/catalog');
  });
  postAction(app, '/admin/catalog/services/:id', 'catalog', async (req) => {
    await pool.query('UPDATE services SET list_price = $2, executor_cost = $3, is_active = $4 WHERE id = $1',
      [num(req.params.id), num(req.body.list_price), num(req.body.executor_cost), req.body.is_active === '1']);
    return { to: '/admin/catalog', ok: 'Сохранено' };
  });
  postAction(app, '/admin/catalog/plans/:id', 'catalog', async (req) => {
    await pool.query('UPDATE plans SET price = $2, wait_days = $3, max_freeze_days = $4, is_active = $5 WHERE id = $1',
      [num(req.params.id), num(req.body.price), num(req.body.wait_days), num(req.body.max_freeze_days), req.body.is_active === '1']);
    return { to: '/admin/catalog', ok: 'Сохранено' };
  });
  postAction(app, '/admin/catalog/plans/:id/limits', 'catalog', async (req) => {
    const planId = num(req.params.id);
    const svcs = (await pool.query('SELECT id FROM services')).rows;
    for (const s of svcs) {
      if (req.body[`in_${s.id}`] !== '1') { await pool.query('DELETE FROM plan_services WHERE plan_id = $1 AND service_id = $2', [planId, s.id]); continue; }
      await pool.query(
        `INSERT INTO plan_services (plan_id, service_id, limit_count, per_year_cap) VALUES ($1, $2, $3, $4)
         ON CONFLICT (plan_id, service_id) DO UPDATE SET limit_count = EXCLUDED.limit_count, per_year_cap = EXCLUDED.per_year_cap`,
        [planId, s.id, intOrNull(req.body[`limit_${s.id}`]), intOrNull(req.body[`cap_${s.id}`])]);
    }
    return { to: '/admin/catalog', ok: 'Лимиты сохранены' };
  });

  // --- настройки ---
  getPage(app, '/admin/settings', 'settings', async (req) => {
    const rows = (await pool.query('SELECT * FROM settings ORDER BY key')).rows;
    return page('Настройки', table(['Ключ', 'Значение', 'Описание'], rows.map((s) => [`<code>${esc(s.key)}</code>`,
      `<form class="inline" method="post" action="/admin/settings"><input type="hidden" name="key" value="${esc(s.key)}"><input name="value" value="${esc(s.value)}" style="width:120px"><button class="sec">Сохранить</button></form>`,
      esc(s.description ?? '')])), req.user, flashOf(req.query), '/admin/settings');
  });
  postAction(app, '/admin/settings', 'settings', async (req) => {
    const key = String(req.body.key ?? '');
    const value = String(req.body.value ?? '').trim();
    if (!Number.isFinite(Number(value)) || value === '') throw new AppError('bad_input');
    if (key.endsWith('_percent') && (Number(value) < 0 || Number(value) > 100)) throw new AppError('bad_input');
    await pool.query('UPDATE settings SET value = $2, updated_at = now() WHERE key = $1', [key, value]);
    return { to: '/admin/settings', ok: 'Сохранено' };
  });

  // --- сотрудники ---
  getPage(app, '/admin/staff', 'staff', async (req) => {
    const rows = (await pool.query('SELECT * FROM staff ORDER BY id')).rows;
    const body = `<form method="post" action="/admin/staff" class="card inline"><input name="full_name" placeholder="ФИО" required>
      <input name="login" placeholder="Логин" required><input name="password" type="password" placeholder="Пароль (от 8 символов)" required>
      <select name="role"><option value="dispatcher">диспетчер</option><option value="finance">финансы</option><option value="admin">админ</option></select>
      <button>Добавить</button></form>
      ${table(['ФИО', 'Логин', 'Роль', 'Активен', ''], rows.map((s) => [esc(s.full_name), esc(s.login), esc(s.role), s.is_active ? 'да' : 'нет',
        s.id === req.user!.id ? '' : postForm(`/admin/staff/${s.id}/toggle`, '', s.is_active ? 'Отключить' : 'Включить', 'sec')]))}`;
    return page('Сотрудники', body, req.user, flashOf(req.query), '/admin/staff');
  });
  postAction(app, '/admin/staff', 'staff', async (req) => {
    const password = String(req.body.password ?? '');
    if (password.length < 8) throw new AppError('weak_password');
    const role = ['admin', 'dispatcher', 'finance'].includes(String(req.body.role)) ? String(req.body.role) : 'dispatcher';
    await pool.query('INSERT INTO staff (login, password_hash, full_name, role) VALUES ($1, $2, $3, $4::staff_role)',
      [String(req.body.login ?? '').trim(), await hashPassword(password), String(req.body.full_name ?? '').trim(), role])
      .catch((e) => { if (e.code === '23505') throw new AppError('duplicate'); throw e; });
    return { to: '/admin/staff', ok: 'Сотрудник добавлен' };
  });
  postAction(app, '/admin/staff/:id/toggle', 'staff', async (req) => {
    await pool.query('UPDATE staff SET is_active = NOT is_active WHERE id = $1 AND id <> $2', [num(req.params.id), req.user!.id]);
    return { to: '/admin/staff' };
  });
}
