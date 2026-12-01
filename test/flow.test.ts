// Интеграционные тесты сервисного слоя на реальном Postgres.
// Запуск: DATABASE_URL=postgres://... npm test  (база должна быть создана из db/schema.sql + db/seed.sql)
import assert from 'node:assert/strict';
import { after, beforeEach, describe, test } from 'node:test';
import { pool } from '../src/db.js';
import { AppError } from '../src/lib/errors.js';
import { attributeCustomer, findOrCreateByPhone, linkPhone, upsertTelegramCustomer } from '../src/services/customers.js';
import {
  adjustBalance, cancelSubscription, confirmPayment, createPurchase, freezeSubscription,
  listCustomerSubscriptions, refreshStatuses,
} from '../src/services/subscriptions.js';
import { createLocationLink, createRequest, previewCoverage, transition, useLocationLink } from '../src/services/requests.js';

let tgSeq = 1000;
async function customer(name = 'Test'): Promise<{ id: number; telegram_id: number }> {
  const c = await upsertTelegramCustomer(pool, ++tgSeq, name);
  return { id: c.id, telegram_id: c.telegram_id as number };
}
async function buy(customerId: number, plan: string, plate: string): Promise<number> {
  const p = await createPurchase(customerId, plan, plate);
  const { subscriptionId } = await confirmPayment(p.paymentId);
  return subscriptionId;
}
async function executor(): Promise<number> {
  return (await pool.query(`INSERT INTO executors (full_name, phone) VALUES ('Мастер', '+998900000001') RETURNING id`)).rows[0].id;
}
async function dealerWithOperator(telegramId: number | null = null): Promise<{ dealerId: number; operatorId: number; ref: string }> {
  const d = (await pool.query(`INSERT INTO dealers (name, code) VALUES ('Dealer', 'd' || floor(random()*1e9)) RETURNING id`)).rows[0];
  const ref = 'op' + Math.floor(Math.random() * 1e9);
  const o = (await pool.query(
    `INSERT INTO dealer_operators (dealer_id, full_name, ref_code, telegram_id) VALUES ($1, 'Оператор', $2, $3) RETURNING id`,
    [d.id, ref, telegramId])).rows[0];
  return { dealerId: d.id, operatorId: o.id, ref };
}
async function expectCode(p: Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(p, (e: unknown) => e instanceof AppError && e.code === code, `ожидали ошибку ${code}`);
}
const balance = async (subId: number, svc: string) => (await pool.query(
  `SELECT b.* FROM subscription_balances b JOIN services s ON s.id = b.service_id WHERE b.subscription_id = $1 AND s.code = $2`,
  [subId, svc])).rows[0];

beforeEach(async () => {
  await pool.query(`TRUNCATE usage_ledger, executor_payouts, request_events, location_links, service_requests,
    commissions, subscription_freezes, subscription_balances, subscriptions, payments, vehicles, customers,
    executor_services, executors, dealer_operators, dealers RESTART IDENTITY CASCADE`);
  await pool.query(`UPDATE settings SET value = '10' WHERE key = 'dealer_commission_percent'`);
  await pool.query(`UPDATE settings SET value = '0' WHERE key = 'operator_share_percent'`);
  await pool.query(`UPDATE plans SET wait_days = 0`);
});
after(async () => { await pool.end(); });

describe('покупка и подписка', () => {
  test('оплата активирует подписку и копирует лимиты тарифа', async () => {
    const c = await customer();
    const subId = await buy(c.id, 'plus', '01A123BC');
    const [s] = await listCustomerSubscriptions(pool, c.id);
    assert.equal(s.id, subId);
    assert.equal(s.status, 'active');
    assert.equal(s.plate, '01A123BC');
    assert.equal(s.balances.find((b) => b.code === 'tow')?.limit_count, 1);
    assert.equal(s.balances.find((b) => b.code === 'support')?.limit_count, 8);
    const months = (await pool.query(
      `SELECT EXTRACT(YEAR FROM age(ends_at, starts_at)) * 12 + EXTRACT(MONTH FROM age(ends_at, starts_at)) AS m FROM subscriptions WHERE id = $1`,
      [subId])).rows[0].m;
    assert.equal(Number(months), 6);
  });

  test('повторное подтверждение платежа идемпотентно', async () => {
    const c = await customer();
    const p = await createPurchase(c.id, 'standart', '01A111AA');
    const a = await confirmPayment(p.paymentId);
    const b = await confirmPayment(p.paymentId);
    assert.equal(a.subscriptionId, b.subscriptionId);
    const n = (await pool.query('SELECT count(*) FROM subscription_balances WHERE subscription_id = $1', [a.subscriptionId])).rows[0].count;
    assert.equal(n, 6);
  });

  test('неоплаченная заявка переиспользуется, а на живое авто повторно купить нельзя', async () => {
    const c = await customer();
    const p1 = await createPurchase(c.id, 'plus', '01A222AA');
    const p2 = await createPurchase(c.id, 'plus', '01 A 222 AA');
    assert.equal(p1.subscriptionId, p2.subscriptionId);
    await confirmPayment(p1.paymentId);
    await expectCode(createPurchase(c.id, 'standart', '01A222AA'), 'already_subscribed');
  });

  test('год выпуска сохраняется в авто, обновляется при повторе и проверяется', async () => {
    const c = await customer();
    const year = async () => (await pool.query(`SELECT year FROM vehicles WHERE plate = '01Y555AA'`)).rows[0]?.year;
    const p1 = await createPurchase(c.id, 'plus', '01Y555AA', { year: 2015 });
    assert.equal(p1.year, 2015);
    assert.equal(await year(), 2015);
    const p2 = await createPurchase(c.id, 'plus', '01Y555AA', { year: '2018' });
    assert.equal(p2.paymentId, p1.paymentId);
    assert.equal(await year(), 2018);
    assert.equal((await createPurchase(c.id, 'plus', '01Y555AA')).year, 2018); // без года прежний не затирается
    for (const bad of [1979, new Date().getFullYear() + 2, 'abc', 2015.5]) {
      await expectCode(createPurchase(c.id, 'plus', '01Y556AA', { year: bad }), 'bad_year');
    }
    assert.equal((await pool.query(`SELECT 1 FROM vehicles WHERE plate = '01Y556AA'`)).rowCount, 0);
  });

  test('госномер чужого клиента занять нельзя', async () => {
    const a = await customer(); const b = await customer();
    await createPurchase(a.id, 'plus', '01A333AA');
    await expectCode(createPurchase(b.id, 'plus', '01A333AA'), 'plate_taken');
    await expectCode(createPurchase(b.id, 'plus', '!!'), 'bad_plate');
  });

  test('период ожидания: подписка waiting, заявка не покрывается до конца ожидания', async () => {
    await pool.query(`UPDATE plans SET wait_days = 7 WHERE code = 'plus'`);
    const c = await customer();
    const subId = await buy(c.id, 'plus', '01A444AA');
    assert.equal((await listCustomerSubscriptions(pool, c.id))[0].status, 'waiting');
    assert.equal((await previewCoverage(c.id, 'tow')).covered, false);
    await pool.query(`UPDATE subscriptions SET usable_from = now() - interval '1 minute' WHERE id = $1`, [subId]);
    await refreshStatuses();
    assert.equal((await listCustomerSubscriptions(pool, c.id))[0].status, 'active');
    assert.equal((await previewCoverage(c.id, 'tow')).covered, true);
  });

  test('заморозка сдвигает срок и закрывает заявки; лимит дней соблюдается', async () => {
    const c = await customer();
    const subId = await buy(c.id, 'plus', '01A555AA'); // макс. 14 дней
    const before = (await pool.query('SELECT ends_at FROM subscriptions WHERE id = $1', [subId])).rows[0].ends_at as Date;
    await expectCode(freezeSubscription(subId, 15, 'customer'), 'freeze_limit');
    await freezeSubscription(subId, 10, 'customer');
    const after = (await pool.query('SELECT status, ends_at FROM subscriptions WHERE id = $1', [subId])).rows[0];
    assert.equal(after.status, 'frozen');
    assert.equal(Math.round((after.ends_at.getTime() - before.getTime()) / 86400000), 10);
    assert.equal((await previewCoverage(c.id, 'tow')).covered, false);
    // окончание заморозки
    await pool.query(`UPDATE subscription_freezes SET starts_on = current_date - 20, ends_on = current_date - 11`);
    await refreshStatuses();
    assert.equal((await listCustomerSubscriptions(pool, c.id))[0].status, 'active');
    await expectCode(freezeSubscription(subId, 5, 'customer'), 'freeze_limit'); // осталось 4 дня
  });

  test('истёкшая подписка получает статус expired', async () => {
    const c = await customer();
    const subId = await buy(c.id, 'standart', '01A666AA');
    await pool.query(`UPDATE subscriptions SET ends_at = now() - interval '1 second' WHERE id = $1`, [subId]);
    await refreshStatuses();
    assert.equal((await listCustomerSubscriptions(pool, c.id))[0].status, 'expired');
  });
});

describe('заявки и лимиты', () => {
  test('полный цикл: резерв при назначении, списание при завершении, выплата исполнителю', async () => {
    const c = await customer(); const ex = await executor();
    const subId = await buy(c.id, 'plus', '01B111AA');
    const r = await createRequest({ customerId: c.id, serviceCode: 'tow', channel: 'bot', lat: 41.3, lng: 69.2 });
    assert.equal(r.status, 'searching'); assert.equal(r.covered, true);
    assert.deepEqual([(await balance(subId, 'tow')).reserved, (await balance(subId, 'tow')).used], [0, 0]);

    const a = await transition(r.id, 'assigned', { actor: 'staff', executorId: ex });
    assert.match(a.finish_code ?? '', /^\d{4}$/);
    assert.deepEqual([(await balance(subId, 'tow')).reserved, (await balance(subId, 'tow')).used], [1, 0]);

    await transition(r.id, 'en_route', { actor: 'executor', actorId: ex });
    await transition(r.id, 'arrived', { actor: 'executor', actorId: ex });
    await expectCode(transition(r.id, 'completed', { actor: 'executor', actorId: ex, finishCode: '0000' }), 'bad_code');
    await transition(r.id, 'completed', { actor: 'executor', actorId: ex, finishCode: a.finish_code });
    assert.deepEqual([(await balance(subId, 'tow')).reserved, (await balance(subId, 'tow')).used], [0, 1]);
    assert.equal((await pool.query('SELECT count(*) FROM executor_payouts')).rows[0].count, 1);
    const events = (await pool.query('SELECT to_status FROM request_events WHERE request_id = $1 ORDER BY id', [r.id])).rows.map((x) => x.to_status);
    assert.deepEqual(events, ['new', 'searching', 'assigned', 'en_route', 'arrived', 'completed']);
  });

  test('после исчерпания лимита услуга становится платной', async () => {
    const c = await customer(); const ex = await executor();
    await buy(c.id, 'plus', '01B222AA'); // эвакуатор: 1
    const r1 = await createRequest({ customerId: c.id, serviceCode: 'tow', channel: 'bot' });
    await transition(r1.id, 'assigned', { actor: 'staff', executorId: ex });
    // пока резерв держит лимит, новая заявка уже не покрывается
    const preview = await previewCoverage(c.id, 'tow');
    assert.equal(preview.covered, false);
    const r2 = await createRequest({ customerId: c.id, serviceCode: 'tow', channel: 'call' });
    assert.equal(r2.covered, false);
    assert.equal(r2.extra_charge, 400000);
  });

  test('отмена снимает резерв и возвращает лимит', async () => {
    const c = await customer(); const ex = await executor();
    const subId = await buy(c.id, 'plus', '01B333AA');
    const r = await createRequest({ customerId: c.id, serviceCode: 'tow', channel: 'bot' });
    await transition(r.id, 'assigned', { actor: 'staff', executorId: ex });
    await expectCode(transition(r.id, 'cancelled', { actor: 'staff' }), 'reason_required');
    await transition(r.id, 'cancelled', { actor: 'customer', actorId: c.id });
    const b = await balance(subId, 'tow');
    assert.deepEqual([b.reserved, b.used], [0, 0]);
    assert.equal((await previewCoverage(c.id, 'tow')).covered, true);
  });

  test('переназначение исполнителя возвращает резерв и не сжигает лимит', async () => {
    const c = await customer(); const ex = await executor();
    const subId = await buy(c.id, 'plus', '01B444AA');
    const r = await createRequest({ customerId: c.id, serviceCode: 'tow', channel: 'bot' });
    await transition(r.id, 'assigned', { actor: 'staff', executorId: ex });
    await transition(r.id, 'searching', { actor: 'staff' });
    assert.equal((await balance(subId, 'tow')).reserved, 0);
    await transition(r.id, 'assigned', { actor: 'staff', executorId: ex });
    assert.equal((await balance(subId, 'tow')).reserved, 1);
  });

  test('два одновременных назначения на последний остаток: покрыта ровно одна заявка', async () => {
    const c = await customer(); const ex = await executor();
    const subId = await buy(c.id, 'plus', '01B555AA'); // эвакуатор: 1
    const r1 = await createRequest({ customerId: c.id, serviceCode: 'tow', channel: 'bot' });
    const r2 = await createRequest({ customerId: c.id, serviceCode: 'tow', channel: 'bot' });
    // обе созданы покрытыми (резерв только при назначении)
    assert.equal(r1.covered && r2.covered, true);
    const [a, b] = await Promise.all([
      transition(r1.id, 'assigned', { actor: 'staff', executorId: ex }),
      transition(r2.id, 'assigned', { actor: 'staff', executorId: ex }),
    ]);
    assert.equal([a, b].filter((x) => x.covered).length, 1);
    const bal = await balance(subId, 'tow');
    assert.deepEqual([bal.reserved, bal.used], [1, 0]);
  });

  test('безлимитный тариф Pro не ограничивает, а per_year_cap ограничивает', async () => {
    const c = await customer(); const ex = await executor();
    const subId = await buy(c.id, 'pro', '01B666AA');
    assert.equal((await previewCoverage(c.id, 'tow')).unlimited, true);
    await pool.query(
      `UPDATE subscription_balances SET per_year_cap = 1 WHERE subscription_id = $1 AND service_id = (SELECT id FROM services WHERE code = 'tow')`,
      [subId]);
    const r = await createRequest({ customerId: c.id, serviceCode: 'tow', channel: 'bot' });
    await transition(r.id, 'assigned', { actor: 'staff', executorId: ex });
    await transition(r.id, 'en_route', { actor: 'staff' });
    await transition(r.id, 'arrived', { actor: 'staff' });
    await transition(r.id, 'completed', { actor: 'staff' });
    assert.equal((await previewCoverage(c.id, 'tow')).covered, false);
  });

  test('исполнитель не может чужие переходы; клиент может отменить только до приезда', async () => {
    const c = await customer(); const other = await customer(); const ex = await executor();
    await buy(c.id, 'plus', '01B777AA');
    const r = await createRequest({ customerId: c.id, serviceCode: 'tow', channel: 'bot' });
    await transition(r.id, 'assigned', { actor: 'staff', executorId: ex });
    await expectCode(transition(r.id, 'arrived', { actor: 'executor', actorId: ex }), 'bad_transition');
    await expectCode(transition(r.id, 'en_route', { actor: 'executor', actorId: ex + 99 }), 'forbidden');
    await expectCode(transition(r.id, 'cancelled', { actor: 'customer', actorId: other.id }), 'forbidden');
    await transition(r.id, 'en_route', { actor: 'executor', actorId: ex });
    await transition(r.id, 'arrived', { actor: 'executor', actorId: ex });
    await expectCode(transition(r.id, 'cancelled', { actor: 'customer', actorId: c.id }), 'forbidden');
  });

  test('ручная корректировка баланса пишется в журнал и уважает лимит', async () => {
    const c = await customer();
    const subId = await buy(c.id, 'plus', '01B888AA');
    await adjustBalance(subId, 'tow', { usedDelta: 1, note: 'ручное списание' });
    assert.equal((await previewCoverage(c.id, 'tow')).covered, false);
    await adjustBalance(subId, 'tow', { limitDelta: 1, note: 'бонус' });
    assert.equal((await previewCoverage(c.id, 'tow')).covered, true);
    await expectCode(adjustBalance(subId, 'tow', { usedDelta: 5, note: 'x' }), 'bad_adjust');
    const n = (await pool.query(`SELECT count(*) FROM usage_ledger WHERE kind = 'adjust'`)).rows[0].count;
    assert.equal(n, 2);
  });

  test('ссылка на геолокацию работает один раз', async () => {
    const c = await customer();
    await buy(c.id, 'plus', '01B999AA');
    const r = await createRequest({ customerId: c.id, serviceCode: 'tow', channel: 'call' });
    const { token } = await createLocationLink(r.id);
    await useLocationLink(token, 41.3111, 69.2797);
    const row = (await pool.query('SELECT lat, lng FROM service_requests WHERE id = $1', [r.id])).rows[0];
    assert.deepEqual([row.lat, row.lng], [41.3111, 69.2797]);
    await expectCode(useLocationLink(token, 1, 1), 'link_invalid');
  });
});

describe('дилеры и комиссии', () => {
  test('продажа по ссылке оператора создаёт комиссию по ставке из настроек', async () => {
    const op = await dealerWithOperator();
    const c = await customer();
    assert.equal(await attributeCustomer(c.id, op.ref), true);
    const subId = await buy(c.id, 'plus', '01C111AA'); // 500 000
    const com = (await pool.query('SELECT * FROM commissions WHERE subscription_id = $1', [subId])).rows[0];
    assert.equal(com.dealer_id, op.dealerId);
    assert.equal(com.operator_id, op.operatorId);
    assert.equal(com.base_amount, 500000);
    assert.equal(com.dealer_amount, 50000);
    assert.equal(com.status, 'pending');
    const sub = (await pool.query('SELECT sold_by_dealer_id, sold_by_operator_id FROM subscriptions WHERE id = $1', [subId])).rows[0];
    assert.deepEqual([sub.sold_by_dealer_id, sub.sold_by_operator_id], [op.dealerId, op.operatorId]);
  });

  test('смена ставки не меняет уже созданные начисления; доля оператора считается внутри', async () => {
    const op = await dealerWithOperator();
    const c1 = await customer(); const c2 = await customer();
    await attributeCustomer(c1.id, op.ref); await attributeCustomer(c2.id, op.ref);
    const s1 = await buy(c1.id, 'plus', '01C221AA');
    await pool.query(`UPDATE settings SET value = '20' WHERE key = 'dealer_commission_percent'`);
    await pool.query(`UPDATE settings SET value = '25' WHERE key = 'operator_share_percent'`);
    const s2 = await buy(c2.id, 'plus', '01C222AA');
    const q = async (id: number) => (await pool.query('SELECT * FROM commissions WHERE subscription_id = $1', [id])).rows[0];
    assert.equal((await q(s1)).dealer_amount, 50000);
    const second = await q(s2);
    assert.equal(second.dealer_amount, 100000);
    assert.equal(second.operator_amount, 25000);
  });

  test('первая привязка побеждает в окне и перезаписывается после его истечения', async () => {
    const a = await dealerWithOperator(); const b = await dealerWithOperator();
    const c = await customer();
    assert.equal(await attributeCustomer(c.id, a.ref), true);
    assert.equal(await attributeCustomer(c.id, b.ref), false);
    await pool.query(`UPDATE customers SET attributed_at = now() - interval '31 days' WHERE id = $1`, [c.id]);
    assert.equal(await attributeCustomer(c.id, b.ref), true);
    const subId = await buy(c.id, 'standart', '01C333AA');
    assert.equal((await pool.query('SELECT operator_id FROM commissions WHERE subscription_id = $1', [subId])).rows[0].operator_id, b.operatorId);
  });

  test('нет комиссии: без привязки, самопокупка оператора, бесплатная выдача, истёкшее окно', async () => {
    const op = await dealerWithOperator(777001);
    const noRef = await customer();
    const s1 = await buy(noRef.id, 'plus', '01C441AA');
    const self = await upsertTelegramCustomer(pool, 777001, 'op');
    await attributeCustomer(self.id, op.ref);
    const s2 = await buy(self.id, 'plus', '01C442AA');
    const gift = await customer();
    await attributeCustomer(gift.id, op.ref);
    const p = await createPurchase(gift.id, 'plus', '01C443AA', { priceOverride: 0, manual: true });
    const s3 = (await confirmPayment(p.paymentId)).subscriptionId;
    const late = await customer();
    await attributeCustomer(late.id, op.ref);
    await pool.query(`UPDATE customers SET attributed_at = now() - interval '40 days' WHERE id = $1`, [late.id]);
    const s4 = await buy(late.id, 'plus', '01C444AA');
    const n = (await pool.query('SELECT count(*) FROM commissions WHERE subscription_id = ANY($1)', [[s1, s2, s3, s4]])).rows[0].count;
    assert.equal(n, 0);
  });

  test('комиссия подтверждается после периода ожидания; отмена подписки отменяет начисление', async () => {
    const op = await dealerWithOperator();
    const c = await customer(); const d = await customer();
    await attributeCustomer(c.id, op.ref); await attributeCustomer(d.id, op.ref);
    const s1 = await buy(c.id, 'plus', '01C551AA');
    const s2 = await buy(d.id, 'plus', '01C552AA');
    await refreshStatuses();
    assert.equal((await pool.query('SELECT status FROM commissions WHERE subscription_id = $1', [s1])).rows[0].status, 'pending');
    await cancelSubscription(s2, true);
    assert.equal((await pool.query('SELECT status FROM commissions WHERE subscription_id = $1', [s2])).rows[0].status, 'cancelled');
    assert.equal((await pool.query(`SELECT status FROM payments WHERE id = (SELECT payment_id FROM subscriptions WHERE id = $1)`, [s2])).rows[0].status, 'refunded');
    await pool.query(`UPDATE commissions SET confirm_after = now() - interval '1 minute'`);
    await refreshStatuses();
    assert.equal((await pool.query('SELECT status FROM commissions WHERE subscription_id = $1', [s1])).rows[0].status, 'confirmed');
    assert.equal((await pool.query('SELECT status FROM commissions WHERE subscription_id = $1', [s2])).rows[0].status, 'cancelled');
  });
});

describe('клиенты', () => {
  test('телефон из звонка объединяется с Telegram-аккаунтом без потери истории', async () => {
    const byCall = await findOrCreateByPhone('90 123 45 67', 'Звонил');
    assert.equal(byCall.phone, '+998901234567');
    const tg = await customer();
    const merged = await linkPhone(tg.id, '+998 90 123-45-67');
    assert.equal(merged.id, byCall.id);
    assert.equal(merged.telegram_id, tg.telegram_id);
    assert.equal((await pool.query('SELECT count(*) FROM customers')).rows[0].count, 1);
  });

  test('чужой телефон занять нельзя', async () => {
    const a = await customer(); const b = await customer();
    await linkPhone(a.id, '+998901112233');
    await expectCode(linkPhone(b.id, '+998901112233'), 'phone_taken');
    await expectCode(linkPhone(b.id, '12345'), 'bad_phone');
  });
});
