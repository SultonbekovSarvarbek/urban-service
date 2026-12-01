import { Bot, InlineKeyboard, InputFile, Keyboard, type Context } from 'grammy';
import QRCode from 'qrcode';
import { config } from '../config.js';
import { pool } from '../db.js';
import { AppError } from '../lib/errors.js';
import { onRequestChange, onSubscriptionActivated, type RequestChange } from '../lib/hooks.js';
import { esc, fmtDate, fmtMoney, fmtPlate, normalizePlate, normalizeYear } from '../lib/util.js';
import {
  attributeCustomer, claimRolesByPhone, getRoles, linkPhone, setLang, upsertTelegramCustomer, type Customer,
} from '../services/customers.js';
import { getNum } from '../services/settings.js';
import {
  createRequest, previewCoverage, rateRequest, transition, type RequestRow, type RequestStatus,
} from '../services/requests.js';
import { confirmPayment, createPurchase, listCustomerSubscriptions } from '../services/subscriptions.js';
// t здесь экранирует подставляемые значения (сообщения идут как HTML); rawT нужен для подписей кнопок
import { allT, name, safe, t as rawT, th as t, type Lang } from './i18n.js';

interface Ctx extends Context { cust: Customer; lang: Lang }

type State =
  | { k: 'plate'; plan: string }
  | { k: 'year'; plan: string; plate: string }
  | { k: 'loc'; service: string }
  | { k: 'confirm'; service: string; lat: number; lng: number }
  | { k: 'code'; requestId: number };
const states = new Map<number, State>();

const ACTIVE: RequestStatus[] = ['new', 'searching', 'assigned', 'en_route', 'arrived'];
const mapUrl = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;

let bot: Bot<Ctx> | null = null;
export const getBot = (): Bot<Ctx> | null => bot;

// ---------------------------------------------------------------------------
// Клавиатуры
// ---------------------------------------------------------------------------
async function mainMenu(tgId: number, lang: Lang): Promise<Keyboard> {
  const roles = await getRoles(tgId);
  const kb = new Keyboard().text(t(lang, 'menu_help')).text(t(lang, 'menu_buy')).row().text(t(lang, 'menu_my')).text(t(lang, 'menu_lang'));
  if (roles.operator) kb.row().text(t(lang, 'menu_op_link')).text(t(lang, 'menu_op_sales'));
  if (roles.executor) kb.row().text(t(lang, 'menu_ex_jobs'));
  return kb.resized();
}
const sendMenu = async (ctx: Ctx, text?: string) =>
  ctx.reply(text ?? t(ctx.lang, 'menu'), { reply_markup: await mainMenu(ctx.from!.id, ctx.lang) });

const langKb = () => new InlineKeyboard().text('🇷🇺 Русский', 'lang:ru').text('🇺🇿 O‘zbekcha', 'lang:uz');

// ---------------------------------------------------------------------------
// Сценарии
// ---------------------------------------------------------------------------
async function askPhoneOrMenu(ctx: Ctx): Promise<void> {
  if (!ctx.cust.phone) {
    await ctx.reply(`${t(ctx.lang, 'welcome')}\n\n${t(ctx.lang, 'share_phone')}`, {
      reply_markup: new Keyboard().requestContact(t(ctx.lang, 'share_phone_btn')).resized().oneTime(),
    });
    return;
  }
  await sendMenu(ctx, t(ctx.lang, 'welcome'));
}

async function showPlans(ctx: Ctx): Promise<void> {
  const plans = (await pool.query(
    'SELECT code, name_ru, name_uz, duration_months, price FROM plans WHERE is_active ORDER BY sort_order, price')).rows;
  const kb = new InlineKeyboard();
  for (const p of plans) {
    kb.text(rawT(ctx.lang, 'plan_line', { name: name(ctx.lang, p), months: p.duration_months, price: fmtMoney(p.price) }), `plan:${p.code}`).row();
  }
  await ctx.reply(t(ctx.lang, 'choose_plan'), { reply_markup: kb });
}

async function showMySubs(ctx: Ctx): Promise<void> {
  const subs = await listCustomerSubscriptions(pool, ctx.cust.id);
  if (!subs.length) { await ctx.reply(t(ctx.lang, 'my_none')); return; }
  for (const s of subs.slice(0, 5)) {
    const st = s.status === 'waiting'
      ? t(ctx.lang, 'st_waiting', { from: fmtDate(s.usable_from) })
      : t(ctx.lang, `st_${s.status}`);
    const balances = s.balances.map((b) => b.limit_count === null
      ? t(ctx.lang, 'bal_unlimited', { name: name(ctx.lang, b), used: b.used })
      : t(ctx.lang, 'bal_limit', { name: name(ctx.lang, b), left: Math.max(0, b.limit_count - b.used - b.reserved), limit: b.limit_count })).join('\n');
    await ctx.reply(t(ctx.lang, 'my_sub', {
      name: name(ctx.lang, { name_ru: s.plan_name_ru, name_uz: s.plan_name_uz }),
      plate: fmtPlate(s.plate) || '-', status: st, until: fmtDate(s.ends_at), balances: safe(balances),
    }));
  }
}

async function showHelpMenu(ctx: Ctx): Promise<void> {
  const active = (await pool.query(
    'SELECT id, number FROM service_requests WHERE customer_id = $1 AND status = ANY($2) ORDER BY id DESC LIMIT 1',
    [ctx.cust.id, ACTIVE])).rows[0];
  if (active) {
    await ctx.reply(t(ctx.lang, 'have_active_req', { n: active.number }),
      { reply_markup: new InlineKeyboard().text(t(ctx.lang, 'cancel_req_btn'), `cancel:${active.id}`) });
    return;
  }
  const svcs = (await pool.query('SELECT code, name_ru, name_uz FROM services WHERE is_active ORDER BY sort_order, id')).rows;
  const kb = new InlineKeyboard();
  svcs.forEach((s, i) => { kb.text(name(ctx.lang, s), `svc:${s.code}`); if (i % 2) kb.row(); });
  await ctx.reply(t(ctx.lang, 'help_pick'), { reply_markup: kb });
}

async function coverageText(ctx: Ctx, serviceCode: string): Promise<string> {
  const p = await previewCoverage(ctx.cust.id, serviceCode);
  if (p.covered) {
    return p.unlimited || p.left === null
      ? t(ctx.lang, 'help_covered_unl')
      : t(ctx.lang, 'help_covered', { left: p.left });
  }
  return t(ctx.lang, 'help_paid', { price: fmtMoney(p.service.list_price) });
}

async function showOperatorLink(ctx: Ctx): Promise<void> {
  const op = (await getRoles(ctx.from!.id)).operator;
  if (!op) return;
  const link = `https://t.me/${bot!.botInfo.username}?start=op_${op.ref_code}`;
  const days = await getNum(pool, 'attribution_window_days', 30);
  const png = await QRCode.toBuffer(link, { width: 600, margin: 2 });
  await ctx.replyWithPhoto(new InputFile(png, 'qr.png'), { caption: t(ctx.lang, 'op_link', { link, days }) });
}

async function showOperatorSales(ctx: Ctx): Promise<void> {
  const op = (await getRoles(ctx.from!.id)).operator;
  if (!op) return;
  const r = (await pool.query(
    `SELECT count(*) FILTER (WHERE status <> 'cancelled')::int AS cnt,
            COALESCE(sum(operator_amount) FILTER (WHERE status = 'pending'), 0)::int AS accrued,
            COALESCE(sum(operator_amount) FILTER (WHERE status = 'confirmed'), 0)::int AS confirmed,
            COALESCE(sum(operator_amount) FILTER (WHERE status = 'paid'), 0)::int AS paid
     FROM commissions WHERE operator_id = $1`, [op.id])).rows[0];
  if (!r.cnt) { await ctx.reply(t(ctx.lang, 'op_sales_none')); return; }
  await ctx.reply(t(ctx.lang, 'op_sales', {
    count: r.cnt, accrued: fmtMoney(r.accrued), confirmed: fmtMoney(r.confirmed), paid: fmtMoney(r.paid),
  }));
}

function executorButtons(lang: Lang, status: string, id: number): InlineKeyboard | undefined {
  if (status === 'assigned') return new InlineKeyboard().text(t(lang, 'ex_btn_go'), `ex:en_route:${id}`);
  if (status === 'en_route') return new InlineKeyboard().text(t(lang, 'ex_btn_arrived'), `ex:arrived:${id}`);
  if (status === 'arrived') return new InlineKeyboard().text(t(lang, 'ex_btn_done'), `ex:completed:${id}`);
  return undefined;
}

async function showExecutorJobs(ctx: Ctx): Promise<void> {
  const ex = (await getRoles(ctx.from!.id)).executor;
  if (!ex) return;
  const rows = (await pool.query(
    `SELECT r.id, r.number, r.status, r.lat, r.lng, s.name_ru, s.name_uz, c.full_name, c.phone
     FROM service_requests r JOIN services s ON s.id = r.service_id JOIN customers c ON c.id = r.customer_id
     WHERE r.executor_id = $1 AND r.status IN ('assigned','en_route','arrived') ORDER BY r.id`, [ex.id])).rows;
  if (!rows.length) { await ctx.reply(t(ctx.lang, 'ex_no_jobs')); return; }
  for (const r of rows) {
    await ctx.reply(t(ctx.lang, 'ex_job', {
      n: r.number, service: name(ctx.lang, r), customer: r.full_name ?? '-', phone: r.phone ?? '-', status: r.status,
      loc: r.lat !== null ? mapUrl(r.lat, r.lng) : t(ctx.lang, 'ex_no_loc'),
    }), { reply_markup: executorButtons(ctx.lang, r.status, r.id) });
  }
}

// ---------------------------------------------------------------------------
// Создание бота
// ---------------------------------------------------------------------------
function errText(lang: Lang, e: unknown): string {
  if (e instanceof AppError) {
    const m = t(lang, e.code);
    return m === e.code ? t(lang, 'error') : m;
  }
  console.error('[bot]', e);
  return t(lang, 'error');
}

export function createBot(token: string): Bot<Ctx> {
  const b = new Bot<Ctx>(token);
  bot = b;

  b.catch((err) => console.error('[bot:error]', err.error));

  // Все тексты отправляются как HTML (жирный, моноширинный); превью ссылок в сообщениях отключено.
  b.api.config.use((prev, method, payload, signal) => {
    const p = payload as Record<string, unknown>;
    if (['sendMessage', 'editMessageText', 'sendPhoto'].includes(method) && p.parse_mode === undefined) p.parse_mode = 'HTML';
    if (method === 'sendMessage' && p.link_preview_options === undefined) p.link_preview_options = { is_disabled: true };
    return prev(method, payload, signal);
  });

  // Только личные чаты; грузим клиента.
  b.use(async (ctx, next) => {
    if (ctx.chat?.type !== 'private' || !ctx.from || ctx.from.is_bot) return;
    const fullName = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') || null;
    const c = await upsertTelegramCustomer(pool, ctx.from.id, fullName);
    ctx.cust = c;
    ctx.lang = c.lang;
    if (c.is_blocked) { await ctx.reply(t(c.lang, 'blocked')); return; }
    await next();
  });

  b.command('start', async (ctx) => {
    states.delete(ctx.from!.id);
    const payload = ctx.match?.trim();
    if (payload?.startsWith('op_')) await attributeCustomer(ctx.cust.id, payload.slice(3));
    if (!ctx.cust.phone) {
      // первый заход: язык, затем телефон
      await ctx.reply(t(ctx.lang, 'choose_lang'), { reply_markup: langKb() });
      return;
    }
    await sendMenu(ctx, t(ctx.lang, 'welcome'));
  });

  b.callbackQuery(/^lang:(ru|uz)$/, async (ctx) => {
    const lang = ctx.match[1] as Lang;
    await setLang(ctx.cust.id, lang);
    ctx.lang = lang; ctx.cust.lang = lang;
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup().catch(() => undefined);
    if (!ctx.cust.phone) await askPhoneOrMenu(ctx);
    else await sendMenu(ctx, t(lang, 'lang_set'));
  });

  // Телефон: только свой контакт.
  b.on('message:contact', async (ctx) => {
    const contact = ctx.message.contact;
    if (contact.user_id !== ctx.from.id) { await ctx.reply(t(ctx.lang, 'phone_own_only')); return; }
    try {
      const phone = contact.phone_number.startsWith('+') ? contact.phone_number : `+${contact.phone_number}`;
      const c = await linkPhone(ctx.cust.id, phone);
      await claimRolesByPhone(ctx.from.id, c.phone!);
      ctx.cust = c;
      await ctx.reply(t(ctx.lang, 'phone_saved'));
      const roles = await getRoles(ctx.from.id);
      if (roles.operator) await ctx.reply(t(ctx.lang, 'role_operator', { dealer: roles.operator.dealer_name }));
      if (roles.executor) await ctx.reply(t(ctx.lang, 'role_executor'));
      await sendMenu(ctx);
    } catch (e) { await ctx.reply(errText(ctx.lang, e)); }
  });

  // Покупка.
  b.callbackQuery(/^plan:(\w+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const code = ctx.match[1];
    const plan = (await pool.query('SELECT * FROM plans WHERE code = $1 AND is_active', [code])).rows[0];
    if (!plan) return;
    const lines = (await pool.query(
      `SELECT s.name_ru, s.name_uz, ps.limit_count FROM plan_services ps JOIN services s ON s.id = ps.service_id
       WHERE ps.plan_id = $1 AND ps.limit_count IS DISTINCT FROM 0 ORDER BY s.sort_order, s.id`, [plan.id])).rows
      .map((r) => '• ' + (r.limit_count === null
        ? t(ctx.lang, 'svc_unlimited', { name: name(ctx.lang, r) })
        : t(ctx.lang, 'svc_limit', { name: name(ctx.lang, r), n: r.limit_count }))).join('\n');
    states.set(ctx.from.id, { k: 'plate', plan: code });
    await ctx.reply(t(ctx.lang, 'plan_pick', {
      name: name(ctx.lang, plan), months: plan.duration_months, price: fmtMoney(plan.price), services: safe(lines),
    }), { reply_markup: { remove_keyboard: true } });
  });

  b.callbackQuery(/^pay:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (config.paymentProvider !== 'fake') { await ctx.reply(t(ctx.lang, 'pay_unavailable')); return; }
    const paymentId = Number(ctx.match[1]);
    const own = (await pool.query('SELECT 1 FROM payments WHERE id = $1 AND customer_id = $2', [paymentId, ctx.cust.id])).rowCount;
    if (!own) return;
    try {
      await confirmPayment(paymentId); // сообщение клиенту отправит хук активации
      await ctx.editMessageReplyMarkup().catch(() => undefined);
    } catch (e) { await ctx.reply(errText(ctx.lang, e)); }
  });

  // Помощь.
  b.callbackQuery(/^svc:(\w+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const service = ctx.match[1];
    try {
      const cov = await coverageText(ctx, service);
      states.set(ctx.from.id, { k: 'loc', service });
      await ctx.reply(`${cov}\n\n${t(ctx.lang, 'help_send_location')}`, {
        reply_markup: new Keyboard().requestLocation(t(ctx.lang, 'send_location_btn')).row().text(t(ctx.lang, 'cancel')).resized().oneTime(),
      });
    } catch (e) { await ctx.reply(errText(ctx.lang, e)); }
  });

  b.on('message:location', async (ctx) => {
    const st = states.get(ctx.from.id);
    if (st?.k !== 'loc') return;
    const { latitude: lat, longitude: lng } = ctx.message.location;
    states.set(ctx.from.id, { k: 'confirm', service: st.service, lat, lng });
    await ctx.reply(`${await coverageText(ctx, st.service)}\n\n${t(ctx.lang, 'confirm_create')}`, {
      reply_markup: new InlineKeyboard().text(t(ctx.lang, 'confirm_yes'), 'go').text(t(ctx.lang, 'cancel'), 'abort'),
    });
  });

  b.callbackQuery('abort', async (ctx) => {
    states.delete(ctx.from.id);
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup().catch(() => undefined);
    await sendMenu(ctx);
  });

  b.callbackQuery('go', async (ctx) => {
    await ctx.answerCallbackQuery();
    const st = states.get(ctx.from.id);
    if (st?.k !== 'confirm') return;
    states.delete(ctx.from.id);
    await ctx.editMessageReplyMarkup().catch(() => undefined);
    try {
      const r = await createRequest({ customerId: ctx.cust.id, serviceCode: st.service, channel: 'bot', lat: st.lat, lng: st.lng });
      await sendMenu(ctx, t(ctx.lang, 'req_created', { n: r.number }));
    } catch (e) { await ctx.reply(errText(ctx.lang, e)); }
  });

  b.callbackQuery(/^cancel:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    try {
      await transition(Number(ctx.match[1]), 'cancelled', { actor: 'customer', actorId: ctx.cust.id });
      await ctx.editMessageReplyMarkup().catch(() => undefined);
      await sendMenu(ctx, t(ctx.lang, 'cancel_done'));
    } catch (e) {
      await ctx.reply(e instanceof AppError && ['forbidden', 'bad_transition'].includes(e.code) ? t(ctx.lang, 'cancel_not_allowed') : errText(ctx.lang, e));
    }
  });

  b.callbackQuery(/^rate:(\d+):([1-5])$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const ok = await rateRequest(Number(ctx.match[1]), ctx.cust.id, Number(ctx.match[2]));
    await ctx.editMessageReplyMarkup().catch(() => undefined);
    if (ok) await ctx.reply(t(ctx.lang, 'thanks_rating'));
  });

  // Исполнитель.
  b.callbackQuery(/^ex:(en_route|arrived|completed):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const ex = (await getRoles(ctx.from.id)).executor;
    if (!ex) return;
    const to = ctx.match[1] as RequestStatus;
    const id = Number(ctx.match[2]);
    if (to === 'completed') {
      states.set(ctx.from.id, { k: 'code', requestId: id });
      await ctx.reply(t(ctx.lang, 'ex_enter_code'), { reply_markup: { remove_keyboard: true } });
      return;
    }
    try {
      await transition(id, to, { actor: 'executor', actorId: ex.id });
      await ctx.editMessageReplyMarkup().catch(() => undefined);
    } catch (e) { await ctx.reply(errText(ctx.lang, e)); }
  });

  // Текст: кнопки меню и ввод по состоянию.
  b.on('message:text', async (ctx) => {
    const text = ctx.message.text.trim();
    const uid = ctx.from.id;
    const is = (key: string) => allT(key).includes(text);

    if (is('cancel')) { states.delete(uid); await sendMenu(ctx); return; }
    if (is('menu_help')) { states.delete(uid); await showHelpMenu(ctx); return; }
    if (is('menu_buy')) { states.delete(uid); await showPlans(ctx); return; }
    if (is('menu_my')) { states.delete(uid); await showMySubs(ctx); return; }
    if (is('menu_lang')) { states.delete(uid); await ctx.reply(t(ctx.lang, 'choose_lang'), { reply_markup: langKb() }); return; }
    if (is('menu_op_link')) { await showOperatorLink(ctx); return; }
    if (is('menu_op_sales')) { await showOperatorSales(ctx); return; }
    if (is('menu_ex_jobs')) { await showExecutorJobs(ctx); return; }

    const st = states.get(uid);
    if (st?.k === 'plate') {
      const plate = normalizePlate(text);
      if (!plate) { await ctx.reply(t(ctx.lang, 'bad_plate')); return; }
      states.set(uid, { k: 'year', plan: st.plan, plate });
      await ctx.reply(t(ctx.lang, 'ask_year'));
      return;
    }
    if (st?.k === 'year') {
      const year = normalizeYear(text);
      if (!year) { await ctx.reply(t(ctx.lang, 'bad_year')); return; }
      try {
        const p = await createPurchase(ctx.cust.id, st.plan, st.plate, { year });
        states.delete(uid);
        const plan = (await pool.query('SELECT name_ru, name_uz FROM plans WHERE code = $1', [st.plan])).rows[0];
        await ctx.reply(t(ctx.lang, 'pay_summary', { name: name(ctx.lang, plan), plate: fmtPlate(p.plate), year, price: fmtMoney(p.amount) }), {
          reply_markup: new InlineKeyboard().text(t(ctx.lang, 'pay_test_btn'), `pay:${p.paymentId}`),
        });
      } catch (e) {
        // госномер занят или уже есть подписка: начинать нужно заново
        states.delete(uid);
        await sendMenu(ctx, errText(ctx.lang, e));
      }
      return;
    }
    if (st?.k === 'code') {
      const ex = (await getRoles(uid)).executor;
      if (!ex) { states.delete(uid); return; }
      try {
        const r = await transition(st.requestId, 'completed', { actor: 'executor', actorId: ex.id, finishCode: text });
        states.delete(uid);
        await sendMenu(ctx, t(ctx.lang, 'ex_done', { n: r.number }));
      } catch (e) {
        if (e instanceof AppError && e.code === 'bad_code') await ctx.reply(t(ctx.lang, 'ex_bad_code'));
        else { states.delete(uid); await ctx.reply(errText(ctx.lang, e)); }
      }
      return;
    }
    await sendMenu(ctx);
  });

  registerNotifications(b);
  return b;
}

// ---------------------------------------------------------------------------
// Уведомления (подписка на события сервисного слоя)
// ---------------------------------------------------------------------------
async function safeSend(tgId: number | null | undefined, text: string, extra?: Parameters<Bot['api']['sendMessage']>[2]): Promise<void> {
  if (!bot || !tgId) return;
  try { await bot.api.sendMessage(tgId, text, extra); } catch (e) { console.error('[bot:send]', tgId, (e as Error).message); }
}

function registerNotifications(b: Bot<Ctx>): void {
  onSubscriptionActivated(async ({ subscriptionId }) => {
    const s = (await pool.query(
      `SELECT s.status, s.ends_at, s.usable_from, s.price_paid, v.plate, pl.name_ru, pl.name_uz,
              c.telegram_id, c.lang, o.telegram_id AS op_tg, o.id AS op_id
       FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id JOIN customers c ON c.id = s.customer_id
       LEFT JOIN vehicles v ON v.id = s.vehicle_id LEFT JOIN dealer_operators o ON o.id = s.sold_by_operator_id
       WHERE s.id = $1`, [subscriptionId])).rows[0];
    if (!s) return;
    const lang = s.lang as Lang;
    let text = t(lang, 'paid_ok', { name: name(lang, s), plate: fmtPlate(s.plate) || '-', until: fmtDate(s.ends_at) });
    if (s.status === 'waiting') text += `\n${t(lang, 'paid_wait', { from: fmtDate(s.usable_from) })}`;
    await safeSend(s.telegram_id, text);
    if (s.op_tg && s.price_paid > 0) {
      const opLang = ((await pool.query('SELECT lang FROM customers WHERE telegram_id = $1', [s.op_tg])).rows[0]?.lang ?? 'ru') as Lang;
      await safeSend(s.op_tg, t(opLang, 'paid_notify_op', { plan: name(opLang, s), price: fmtMoney(s.price_paid) }));
    }
  });

  onRequestChange(async (e: RequestChange) => {
    const r: RequestRow | undefined = (await pool.query('SELECT * FROM service_requests WHERE id = $1', [e.requestId])).rows[0];
    if (!r) return;
    const cust = (await pool.query('SELECT * FROM customers WHERE id = $1', [r.customer_id])).rows[0];
    const svc = (await pool.query('SELECT name_ru, name_uz FROM services WHERE id = $1', [r.service_id])).rows[0];
    const lang = (cust?.lang ?? 'ru') as Lang;
    const ex = r.executor_id
      ? (await pool.query('SELECT * FROM executors WHERE id = $1', [r.executor_id])).rows[0] : null;
    const n = r.number;

    switch (e.to) {
      case 'searching': {
        if (e.from === 'new') {
          await safeSend(cust?.telegram_id, t(lang, 'req_created', { n }),
            { reply_markup: new InlineKeyboard().text(t(lang, 'cancel_req_btn'), `cancel:${r.id}`) });
          await notifyDispatch(r, cust, svc);
        } else if (e.from && e.from !== 'no_executor') {
          await safeSend(cust?.telegram_id, t(lang, 'req_searching', { n }));
        }
        break;
      }
      case 'assigned': {
        if (ex) {
          await safeSend(cust?.telegram_id, t(lang, 'req_assigned', { n, executor: ex.full_name, phone: ex.phone, code: r.finish_code ?? '' }),
            { reply_markup: new InlineKeyboard().text(t(lang, 'cancel_req_btn'), `cancel:${r.id}`) });
          if (ex.telegram_id) {
            const exLang = ((await pool.query('SELECT lang FROM customers WHERE telegram_id = $1', [ex.telegram_id])).rows[0]?.lang ?? 'ru') as Lang;
            await safeSend(ex.telegram_id, t(exLang, 'ex_new_job', {
              n, service: name(exLang, svc), customer: cust?.full_name ?? '-', phone: cust?.phone ?? '-',
              loc: r.lat !== null ? mapUrl(r.lat, r.lng!) : t(exLang, 'ex_no_loc'),
            }), { reply_markup: executorButtons(exLang, 'assigned', r.id) });
            if (r.lat !== null && r.lng !== null) {
              await b.api.sendLocation(ex.telegram_id, r.lat, r.lng).catch(() => undefined);
            }
          }
        }
        break;
      }
      case 'en_route': await safeSend(cust?.telegram_id, t(lang, 'req_en_route', { n })); break;
      case 'arrived': await safeSend(cust?.telegram_id, t(lang, 'req_arrived', { n })); break;
      case 'completed': {
        const kb = new InlineKeyboard();
        for (let i = 1; i <= 5; i++) kb.text('⭐'.repeat(i), `rate:${r.id}:${i}`);
        await safeSend(cust?.telegram_id, t(lang, 'req_completed', { n }), { reply_markup: kb });
        break;
      }
      case 'no_executor': await safeSend(cust?.telegram_id, t(lang, 'req_no_executor', { n })); break;
      case 'cancelled': {
        if (e.actor !== 'customer') await safeSend(cust?.telegram_id, t(lang, 'req_cancelled', { n }));
        // исполнителю сообщаем только если заказ был на нём (executor_id очищается при отмене не всегда)
        if (ex?.telegram_id && e.from && ['assigned', 'en_route', 'arrived'].includes(e.from)) {
          await safeSend(ex.telegram_id, t('ru', 'ex_cancelled', { n }));
        }
        break;
      }
      default: break;
    }
  });
}

async function notifyDispatch(r: RequestRow, cust: { full_name: string | null; phone: string | null }, svc: { name_ru: string }): Promise<void> {
  if (!config.dispatchChatId) return;
  await safeSend(config.dispatchChatId, t('ru', 'dispatch_new', {
    n: r.number, service: svc.name_ru, customer: cust?.full_name ?? '-', phone: cust?.phone ?? '-',
    covered: r.covered ? t('ru', 'yes') : t('ru', 'no'),
    loc: r.lat !== null ? mapUrl(r.lat, r.lng!) : '',
    url: `${config.publicUrl}/admin/requests/${r.id}`,
  }));
}

/** Сообщение об изменении заявки, пришедшей со звонка (создана диспетчером): уведомляем диспетчерский чат. */
export async function notifyDispatchById(requestId: number): Promise<void> {
  const r = (await pool.query('SELECT * FROM service_requests WHERE id = $1', [requestId])).rows[0];
  if (!r) return;
  const cust = (await pool.query('SELECT full_name, phone FROM customers WHERE id = $1', [r.customer_id])).rows[0];
  const svc = (await pool.query('SELECT name_ru FROM services WHERE id = $1', [r.service_id])).rows[0];
  await notifyDispatch(r, cust, svc);
}

export { esc };
