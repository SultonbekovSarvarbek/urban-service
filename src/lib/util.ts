import { config } from '../config.js';

/** Приводит номер к виду +998XXXXXXXXX. Возвращает null, если не похоже на узбекский номер. */
export function normalizePhone(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  if (digits.length === 9) return `+998${digits}`;
  if (digits.length === 12 && digits.startsWith('998')) return `+${digits}`;
  return null;
}

// Кириллические буквы, которые выглядят как латинские: люди часто набирают номер в русской раскладке.
const CYR_TO_LAT: Record<string, string> = {
  А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', У: 'Y', Х: 'X',
};

/**
 * Госномер формата 00 X000XX (регион, буква, три цифры, две буквы), например 01 A123BC.
 * Хранится без пробелов латиницей: 01A123BC. Возвращает null, если формат не подходит.
 */
export function normalizePlate(input: string): string | null {
  const plate = input.toUpperCase().replace(/[АВЕКМНОРСТУХ]/g, (ch) => CYR_TO_LAT[ch] ?? ch).replace(/[\s\-_.]/g, '');
  return /^\d{2}[A-Z]\d{3}[A-Z]{2}$/.test(plate) ? plate : null;
}

/** Госномер для показа: 01A123BC → 01 A123BC. Номера другого вида возвращаются как есть. */
export function fmtPlate(plate: string | null | undefined): string {
  if (!plate) return '';
  return /^\d{2}[A-Z]\d{3}[A-Z]{2}$/.test(plate) ? `${plate.slice(0, 2)} ${plate.slice(2)}` : plate;
}

/** Год выпуска авто: от 1980 до следующего года. Возвращает null, если не похоже на год. */
export function normalizeYear(input: unknown): number | null {
  const n = typeof input === 'number' ? input : Number(String(input ?? '').trim() || NaN);
  return Number.isInteger(n) && n >= 1980 && n <= new Date().getFullYear() + 1 ? n : null;
}

export function fmtMoney(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export function fmtDate(d: Date | string | null | undefined): string {
  if (!d) return '';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: config.timezone, day: '2-digit', month: '2-digit', year: 'numeric',
  }).format(new Date(d));
}

export function fmtDateTime(d: Date | string | null | undefined): string {
  if (!d) return '';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: config.timezone, day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }).format(new Date(d));
}

export function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
