// Проверка формата госномера и года выпуска (без базы).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { fmtPlate, normalizePlate, normalizeYear } from '../src/lib/util.js';

describe('госномер 00 X000XX', () => {
  test('принимает формат с пробелами, дефисами и в нижнем регистре', () => {
    for (const s of ['01A123BC', '01 A123BC', '01 a 123 bc', '01-A-123-BC']) assert.equal(normalizePlate(s), '01A123BC');
  });
  test('кириллица, похожая на латиницу, переводится в латиницу', () => {
    assert.equal(normalizePlate('01 а123вс'), '01A123BC');
    assert.equal(normalizePlate('90 Х777ОО'), '90X777OO');
  });
  test('другие форматы отклоняются', () => {
    for (const s of ['', '!!', '01123ABC', '1A123BC', '01A12BC', '01A1234BC', '01AB123C', '01A123BCD', '01Б123ВС', 'AA123456']) {
      assert.equal(normalizePlate(s), null, s);
    }
  });
  test('показ с пробелом после региона', () => {
    assert.equal(fmtPlate('01A123BC'), '01 A123BC');
    assert.equal(fmtPlate('OLD12345'), 'OLD12345');
    assert.equal(fmtPlate(null), '');
  });
});

describe('год выпуска', () => {
  test('границы и мусор', () => {
    assert.equal(normalizeYear('2019'), 2019);
    assert.equal(normalizeYear(1980), 1980);
    assert.equal(normalizeYear(new Date().getFullYear() + 1), new Date().getFullYear() + 1);
    for (const bad of [1979, new Date().getFullYear() + 2, '', 'abc', 2015.5, null, undefined]) assert.equal(normalizeYear(bad), null);
  });
});
