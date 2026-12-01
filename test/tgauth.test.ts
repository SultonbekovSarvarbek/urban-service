// Проверка подписи initData из Telegram Mini App (без базы).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { signInitData, verifyInitData } from '../src/lib/tgauth.js';

const TOKEN = '123456:TEST-TOKEN';
const now = Date.now();
const fields = (over: Record<string, string> = {}) => ({
  auth_date: String(Math.floor(now / 1000)),
  query_id: 'AAE',
  user: JSON.stringify({ id: 42, first_name: 'Али', language_code: 'uz' }),
  ...over,
});

describe('initData Mini App', () => {
  test('верная подпись даёт пользователя и start_param', () => {
    const d = verifyInitData(signInitData(fields({ start_param: 'op_abc' }), TOKEN), TOKEN, 86400, now);
    assert.equal(d?.user.id, 42);
    assert.equal(d?.user.first_name, 'Али');
    assert.equal(d?.startParam, 'op_abc');
  });
  test('чужой токен, подмена данных и пустая строка отклоняются', () => {
    const good = signInitData(fields(), TOKEN);
    assert.equal(verifyInitData(good, '999:OTHER', 86400, now), null);
    const forged = new URLSearchParams(good);
    forged.set('user', JSON.stringify({ id: 43 }));
    assert.equal(verifyInitData(forged.toString(), TOKEN, 86400, now), null);
    assert.equal(verifyInitData('', TOKEN, 86400, now), null);
    assert.equal(verifyInitData('user=%7B%22id%22%3A42%7D', TOKEN, 86400, now), null);
  });
  test('устаревшие данные отклоняются', () => {
    const old = signInitData(fields({ auth_date: String(Math.floor(now / 1000) - 90000) }), TOKEN);
    assert.equal(verifyInitData(old, TOKEN, 86400, now), null);
  });
  test('без пользователя отклоняется', () => {
    const { user: _u, ...rest } = fields();
    assert.equal(verifyInitData(signInitData(rest, TOKEN), TOKEN, 86400, now), null);
  });
});
