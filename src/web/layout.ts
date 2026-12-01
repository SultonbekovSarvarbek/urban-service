import { esc } from '../lib/util.js';

export type Area = 'requests' | 'customers' | 'subscriptions' | 'dealers' | 'commissions' | 'executors' | 'catalog' | 'settings' | 'staff';
export const ROLE_AREAS: Record<string, Area[] | 'all'> = {
  admin: 'all',
  dispatcher: ['requests', 'customers', 'subscriptions', 'executors'],
  finance: ['customers', 'subscriptions', 'dealers', 'commissions', 'executors'],
};
export const can = (role: string, area: Area): boolean => {
  const a = ROLE_AREAS[role];
  return a === 'all' || (Array.isArray(a) && a.includes(area));
};

export interface User { id: number; login: string; full_name: string; role: string }

const NAV: { href: string; label: string; area: Area | null }[] = [
  { href: '/admin', label: 'Обзор', area: null },
  { href: '/admin/requests', label: 'Заявки', area: 'requests' },
  { href: '/admin/customers', label: 'Клиенты', area: 'customers' },
  { href: '/admin/subscriptions', label: 'Подписки', area: 'subscriptions' },
  { href: '/admin/dealers', label: 'Дилеры', area: 'dealers' },
  { href: '/admin/commissions', label: 'Комиссии', area: 'commissions' },
  { href: '/admin/executors', label: 'Исполнители', area: 'executors' },
  { href: '/admin/catalog', label: 'Тарифы и услуги', area: 'catalog' },
  { href: '/admin/settings', label: 'Настройки', area: 'settings' },
  { href: '/admin/staff', label: 'Сотрудники', area: 'staff' },
];

const CSS = `
*{box-sizing:border-box}body{font:14px/1.45 system-ui,sans-serif;margin:0;background:#f4f5f7;color:#1c2330}
header{background:#1c2330;color:#fff;padding:0 16px;display:flex;gap:4px;align-items:center;flex-wrap:wrap}
header a{color:#cfd6e4;text-decoration:none;padding:12px 10px}header a:hover,header a.on{color:#fff;background:#2c3750}
header .sp{flex:1}main{max-width:1200px;margin:0 auto;padding:16px}
h1{font-size:22px;margin:8px 0 16px}h2{font-size:17px;margin:24px 0 8px}
table{border-collapse:collapse;width:100%;background:#fff;border-radius:6px;overflow:hidden}
th,td{padding:7px 10px;border-bottom:1px solid #e8eaee;text-align:left;vertical-align:top}th{background:#eef0f4;font-weight:600;white-space:nowrap}
.card{background:#fff;border-radius:6px;padding:14px 16px;margin-bottom:12px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}.stat b{display:block;font-size:26px}
form.inline{display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap;margin:2px 0}
input,select,textarea,button{font:inherit;padding:6px 8px;border:1px solid #c5cad3;border-radius:4px;background:#fff}
button{background:#2b6cf6;color:#fff;border-color:#2b6cf6;cursor:pointer}button.sec{background:#fff;color:#1c2330;border-color:#c5cad3}button.danger{background:#d6334a;border-color:#d6334a}
label{display:block;margin:6px 0 2px;color:#556}
.badge{display:inline-block;padding:1px 8px;border-radius:10px;background:#e3e7ee;font-size:12px}
.b-ok{background:#d7f2de}.b-warn{background:#fdecc8}.b-bad{background:#fbd9de}.b-info{background:#d9e6fd}
.flash{padding:9px 12px;border-radius:6px;margin-bottom:12px}.ok{background:#d7f2de}.err{background:#fbd9de}
.muted{color:#778}.row{display:flex;gap:16px;flex-wrap:wrap}.row>*{flex:1;min-width:280px}code{background:#eef0f4;padding:1px 5px;border-radius:3px}
`;

export function page(title: string, body: string, user: User | null, flash?: { ok?: string; err?: string }, current = ''): string {
  const nav = user ? NAV.filter((n) => !n.area || can(user.role, n.area))
    .map((n) => `<a href="${n.href}" class="${current === n.href ? 'on' : ''}">${n.label}</a>`).join('') : '';
  const fl = flash?.ok ? `<div class="flash ok">${esc(flash.ok)}</div>` : flash?.err ? `<div class="flash err">${esc(flash.err)}</div>` : '';
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Urban Service</title><style>${CSS}</style></head><body>
<header><strong style="margin-right:12px">Urban Service</strong>${nav}<span class="sp"></span>${user
    ? `<span class="muted" style="color:#9fb">${esc(user.full_name)} (${esc(user.role)})</span>
<form method="post" action="/admin/logout" style="margin:0 0 0 10px"><button class="sec">Выйти</button></form>` : ''}</header>
<main>${fl}<h1>${esc(title)}</h1>${body}</main></body></html>`;
}

/** Ячейки передаются как готовый HTML: данные из БД нужно экранировать через esc() на месте вызова. */
export function table(headers: string[], rows: string[][], empty = 'Пусто'): string {
  if (!rows.length) return `<div class="card muted">${esc(empty)}</div>`;
  return `<div style="overflow-x:auto"><table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${
    rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

const BADGE: Record<string, [string, string]> = {
  new: ['новая', 'b-info'], searching: ['поиск', 'b-warn'], assigned: ['назначена', 'b-info'], en_route: ['в пути', 'b-info'],
  arrived: ['на месте', 'b-info'], completed: ['выполнена', 'b-ok'], cancelled: ['отменена', 'b-bad'],
  no_executor: ['нет исполнителя', 'b-bad'], disputed: ['спор', 'b-warn'],
  pending: ['ожидает', 'b-warn'], waiting: ['ожидание', 'b-warn'], active: ['активна', 'b-ok'], frozen: ['заморожена', 'b-info'],
  expired: ['истекла', ''], confirmed: ['подтверждена', 'b-info'], paid: ['выплачена', 'b-ok'],
  accrued: ['начислено', 'b-warn'], approved: ['одобрено', 'b-info'],
};
export const badge = (s: string): string => {
  const [l, c] = BADGE[s] ?? [s, ''];
  return `<span class="badge ${c}">${esc(l)}</span>`;
};
export const statusLabel = (s: string): string => (BADGE[s]?.[0] ?? s);

export const opt = (value: string | number, label: string, selected = false): string =>
  `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;

export const link = (href: string, label: string): string => `<a href="${esc(href)}">${esc(label)}</a>`;

/** POST-форма с кнопкой. fields: готовый HTML полей. */
export const postForm = (action: string, inner: string, btn: string, cls = '', confirmText = ''): string =>
  `<form class="inline" method="post" action="${esc(action)}"${confirmText ? ` onsubmit="return confirm('${esc(confirmText)}')"` : ''}>${inner}<button class="${cls}">${esc(btn)}</button></form>`;
