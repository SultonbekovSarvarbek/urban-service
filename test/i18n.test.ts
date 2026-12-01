// Тексты бота уходят в Telegram как HTML: незакрытый тег или «голый» < ломает отправку сообщения.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { allT, allTexts, safe, t, th } from '../src/bot/i18n.js';

const PLAIN = /^(menu_|ex_btn_)|_btn$|^(cancel|back|confirm_yes|plan_line|error|blocked|bad_plate|bad_year|plate_taken|already_subscribed|phone_required|location_required|have_active_req|cancel_not_allowed|pay_unavailable|service_not_found|plan_not_found|phone_taken)$/;

describe('тексты бота', () => {
  test('HTML корректен: только b/i/code, теги закрыты, нет голых < и &', () => {
    for (const { lang, key, text } of allTexts()) {
      const stack: string[] = [];
      const rest = text.replace(/<(\/?)(b|i|code)>/g, (_m, close: string, tag: string) => {
        if (close) assert.equal(stack.pop(), tag, `${lang}.${key}: лишний </${tag}>`);
        else stack.push(tag);
        return '';
      });
      assert.deepEqual(stack, [], `${lang}.${key}: незакрытый тег`);
      assert.ok(!/[<>&]/.test(rest), `${lang}.${key}: символ <, > или & вне тега`);
    }
  });
  test('подписи кнопок и ошибки для Mini App остаются без тегов', () => {
    for (const { lang, key, text } of allTexts()) {
      if (PLAIN.test(key)) assert.ok(!/[<>]/.test(text), `${lang}.${key}`);
    }
  });
  test('в русском и узбекском одинаковые ключи и параметры', () => {
    const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    const by = (l: string) => new Map(allTexts().filter((x) => x.lang === l).map((x) => [x.key, x.text]));
    const ru = by('ru'), uz = by('uz');
    assert.deepEqual([...ru.keys()].sort(), [...uz.keys()].sort());
    for (const [key, text] of ru) assert.equal(params(text), params(uz.get(key)!), key);
  });
  test('th экранирует значения, safe пропускает готовый HTML', () => {
    const s = th('ru', 'role_operator', { dealer: 'A&B <script>' });
    assert.ok(s.includes('A&amp;B &lt;script&gt;'));
    assert.ok(s.includes('<b>'));
    assert.ok(th('ru', 'my_sub', { name: 'Plus', plate: 'X', status: 's', until: 'd', balances: safe('• <b>1</b>') }).includes('• <b>1</b>'));
    assert.equal(t('ru', 'menu_help'), allT('menu_help')[0]);
  });
});
