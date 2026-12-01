// Страница Telegram Mini App. Один HTML-файл без сборки: стили и скрипт встроены.
// Внутри String.raw нельзя использовать обратные кавычки и ${...}.
export const MINIAPP_PAGE = String.raw`<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no">
<title>Urban Service</title>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<!-- Шрифт грузится в фоне и не задерживает открытие: до загрузки текст показывается системным шрифтом. -->
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@400..800&display=swap" media="print" onload="this.media='all'">
<style>
:root{
  --bg:var(--tg-theme-secondary-bg-color,#f1f2f5);
  --card:var(--tg-theme-section-bg-color,var(--tg-theme-bg-color,#fff));
  --text:var(--tg-theme-text-color,#141a24);
  --hint:var(--tg-theme-hint-color,#7b8494);
  --accent:var(--tg-theme-button-color,#2b6cf6);
  --on-accent:var(--tg-theme-button-text-color,#fff);
  --line:rgba(128,136,150,.22);
  --ok:#1f9d55; --warn:#c77700; --bad:#d64545;
}
@media (prefers-color-scheme:dark){
  :root{--bg:var(--tg-theme-secondary-bg-color,#11151c);--card:var(--tg-theme-section-bg-color,var(--tg-theme-bg-color,#1b212b));--text:var(--tg-theme-text-color,#eef1f6);--ok:#4cc38a;--warn:#f0a93b;--bad:#f07171}
}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0}
body{font:500 16px/1.45 Manrope,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--text);
  -webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;font-variant-numeric:tabular-nums;
  padding:0 16px calc(24px + env(safe-area-inset-bottom));overflow-x:hidden}
#root{max-width:520px;margin:0 auto}
header{display:flex;align-items:center;justify-content:space-between;padding:14px 0 10px}
header b{font-size:20px;font-weight:800;letter-spacing:-.3px}
.lang{display:flex;border:1px solid var(--line);border-radius:9px;overflow:hidden}
.lang button{font:inherit;font-size:13px;font-weight:600;padding:5px 10px;border:0;background:transparent;color:var(--hint)}
.lang button.on{background:var(--accent);color:var(--on-accent)}
.tabs{display:flex;background:var(--card);border-radius:12px;padding:4px;margin-bottom:14px}
.tabs button{flex:1;font:inherit;font-weight:700;padding:10px 6px;border:0;border-radius:9px;background:transparent;color:var(--hint)}
.tabs button.on{background:var(--accent);color:var(--on-accent)}
.card{background:var(--card);border-radius:14px;padding:16px;margin-bottom:12px}
h2{font-size:19px;font-weight:800;letter-spacing:-.2px;margin:0 0 10px}
h3{font-size:13px;margin:18px 4px 8px;color:var(--hint);font-weight:700;text-transform:uppercase;letter-spacing:.8px}
p{margin:0 0 10px}
.hint{color:var(--hint);font-size:14px}
.btn{display:block;width:100%;font:inherit;font-size:17px;font-weight:700;padding:14px 16px;border:0;border-radius:12px;
  background:var(--accent);color:var(--on-accent);text-align:center;text-decoration:none}
.btn[disabled]{opacity:.55}
.btn.ghost{background:transparent;color:var(--accent);border:1px solid var(--line)}
.btn.danger{background:transparent;color:var(--bad);border:1px solid var(--line)}
.btn+.btn{margin-top:10px}
.list{background:var(--card);border-radius:14px;overflow:hidden;margin-bottom:12px}
.row{display:flex;align-items:center;gap:12px;width:100%;font:inherit;color:inherit;text-align:left;padding:14px 16px;border:0;
  border-bottom:1px solid var(--line);background:transparent}
.row:last-child{border-bottom:0}
.row .ico{font-size:24px;width:30px;text-align:center;flex:none}
.row .nm{flex:1;min-width:0;font-weight:600}
.row .meta{flex:none;text-align:right;font-size:13px;color:var(--hint);white-space:nowrap}
.row .meta.in{color:var(--ok);font-weight:600}
.sub{display:flex;justify-content:space-between;gap:10px;align-items:baseline}
.sub b{font-size:16px}
.note{border-radius:12px;padding:12px 14px;margin-bottom:12px;font-size:15px;background:var(--card);border-left:4px solid var(--ok)}
.note.paid{border-left-color:var(--warn)}
.note.bad{border-left-color:var(--bad)}
label{display:block;font-size:14px;color:var(--hint);margin:12px 2px 6px}
input,textarea{width:100%;font:inherit;color:var(--text);background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:12px}
textarea{resize:none}
input:focus,textarea:focus{outline:2px solid var(--accent);outline-offset:-1px}
input.plate{font-size:22px;font-weight:700;letter-spacing:2px;text-transform:uppercase;text-align:center}
.loc{display:flex;align-items:center;gap:10px;font-size:15px}
.loc .dot{width:10px;height:10px;border-radius:50%;background:var(--hint);flex:none}
.loc.ok .dot{background:var(--ok)} .loc.fail .dot{background:var(--bad)}
.loc.wait .dot{animation:pulse 1s infinite}
.loc button{margin-left:auto;font:inherit;font-size:14px;font-weight:600;border:0;background:transparent;color:var(--accent);padding:4px}
@keyframes pulse{50%{opacity:.25}}
.plan .top{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
.plan .nm{font-size:22px;font-weight:800;letter-spacing:-.3px}
.plan .price{font-size:18px;font-weight:800;white-space:nowrap}
.plan ul{list-style:none;margin:10px 0 14px;padding:0}
.plan li{display:flex;justify-content:space-between;gap:12px;padding:5px 0;font-size:15px;border-bottom:1px dashed var(--line)}
.plan li:last-child{border-bottom:0}
.plan li span:last-child{color:var(--hint);white-space:nowrap}
.kv{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid var(--line)}
.kv:last-of-type{border-bottom:0}
.kv span:first-child{color:var(--hint)}
.kv span:last-child{font-weight:600;text-align:right}
.status{font-size:20px;font-weight:800;letter-spacing:-.2px;margin:2px 0 12px}
.steps{display:flex;gap:6px;margin-bottom:14px}
.steps i{flex:1;height:5px;border-radius:3px;background:var(--line)}
.steps i.on{background:var(--accent)}
.code{font-size:34px;font-weight:800;letter-spacing:8px;text-align:center;padding:6px 0 2px}
.center{text-align:center}
.big{font-size:44px;line-height:1.1;margin:6px 0 10px}
.back{font:inherit;font-weight:600;border:0;background:transparent;color:var(--accent);padding:6px 2px 12px}
#toast{position:fixed;left:16px;right:16px;bottom:calc(18px + env(safe-area-inset-bottom));max-width:488px;margin:0 auto;padding:12px 14px;
  border-radius:12px;background:#20262f;color:#fff;font-size:15px;opacity:0;transform:translateY(8px);transition:.2s;pointer-events:none;z-index:9}
#toast.on{opacity:1;transform:none}
.spin{width:28px;height:28px;border:3px solid var(--line);border-top-color:var(--accent);border-radius:50%;margin:30vh auto 0;animation:sp .8s linear infinite}
@keyframes sp{to{transform:rotate(360deg)}}
</style>
</head>
<body>
<div id="root"><div class="spin"></div></div>
<div id="toast"></div>
<script>
(function(){
'use strict';
var tg = window.Telegram && window.Telegram.WebApp;
var initData = (tg && tg.initData) || '';
var root = document.getElementById('root');
var S = null, lang = 'ru';
var view = 'help', sel = null, purchase = null, trackId = null, busy = false, pollTimer = null;
var form = { lat: null, lng: null, loc: 'idle', address: '', description: '' };
var plate = '', carYear = '', locSeq = 0, phoneWait = false;

var I18N = {
ru: {
  tab_help:'Помощь', tab_plans:'Тарифы',
  need_tg:'Откройте приложение через Telegram-бота.',
  phone_title:'Нужен номер телефона', phone_text:'Чтобы мы могли связаться с вами и найти вашу подписку.',
  phone_btn:'Поделиться номером', phone_wait:'Ждём номер…',
  no_sub:'У вас нет активной подписки. Услуги будут платными.', choose_plan:'Выбрать тариф',
  my_subs:'Ваша подписка', until:'до {until}', st_waiting:'услуги доступны с {from}', st_frozen:'заморожена',
  help_pick:'Что случилось?', covered:'Входит', left:'осталось {n}', sum:'сум', back:'‹ Назад',
  cov_ok:'Входит в вашу подписку.', cov_ok_left:'Входит в вашу подписку. Осталось: {n}.',
  cov_paid:'Не входит в подписку. Стоимость: {price} сум, оплата исполнителю на месте.',
  loc_finding:'Определяем, где вы находитесь…', loc_ok:'Геолокация получена',
  loc_fail:'Геолокация не получена. Напишите адрес.', loc_retry:'Повторить',
  addr_label:'Адрес или ориентир', addr_label_opt:'Адрес или ориентир (необязательно)', addr_ph:'Улица, дом, что рядом',
  desc_label:'Что случилось (необязательно)', call_btn:'Вызвать помощь', sending:'Отправляем…',
  addr_needed:'Напишите адрес: геолокация не получена.', loc_wait:'Подождите, определяем геолокацию…',
  req_title:'Заявка №{n}',
  rs_new:'Заявка принята', rs_searching:'Ищем исполнителя', rs_assigned:'Исполнитель найден', rs_en_route:'Исполнитель выехал к вам',
  rs_arrived:'Исполнитель на месте', rs_completed:'Заявка выполнена', rs_cancelled:'Заявка отменена',
  rs_no_executor:'Пока не нашли свободного исполнителя. Оператор свяжется с вами.', rs_disputed:'Заявка на разборе у оператора',
  searching_hint:'Сообщим сразу, как найдём. Это окно можно закрыть: уведомление придёт в чат.',
  executor:'Исполнитель', call_exec:'Позвонить исполнителю', code_label:'Код завершения',
  code_hint:'Назовите его исполнителю только после выполнения работы.',
  paid_note:'Услуга платная: {price} сум, оплата исполнителю на месте.',
  cancel_req:'Отменить заявку', cancel_confirm:'Отменить заявку?', ok:'Понятно',
  months:'{n} мес.', unlimited:'без ограничений', times:'{n} раз', buy:'Оформить',
  plate_label:'Госномер автомобиля', year_label:'Год выпуска', plate_hint:'Подписка действует на один автомобиль.', cont:'Продолжить',
  plate_needed:'Введите госномер в формате 01 A123BC.', year_needed:'Введите год выпуска, например 2019.',
  sum_plan:'Тариф', sum_term:'Срок', sum_car:'Авто', sum_total:'К оплате',
  pay_test:'Оплатить (тест)', pay_soon:'Онлайн-оплата скоро будет доступна.',
  paid_title:'Подписка оформлена', done:'Готово',
  err:'Что-то пошло не так. Попробуйте ещё раз.', net:'Нет связи с сервером.'
},
uz: {
  tab_help:'Yordam', tab_plans:'Tariflar',
  need_tg:'Ilovani Telegram-bot orqali oching.',
  phone_title:'Telefon raqami kerak', phone_text:'Siz bilan bog‘lanishimiz va obunangizni topishimiz uchun.',
  phone_btn:'Raqamni yuborish', phone_wait:'Raqam kutilmoqda…',
  no_sub:'Sizda faol obuna yo‘q. Xizmatlar pullik bo‘ladi.', choose_plan:'Tarifni tanlash',
  my_subs:'Obunangiz', until:'{until} gacha', st_waiting:'xizmatlar {from} dan mavjud', st_frozen:'muzlatilgan',
  help_pick:'Nima bo‘ldi?', covered:'Kiradi', left:'qoldi: {n}', sum:'so‘m', back:'‹ Orqaga',
  cov_ok:'Obunangizga kiradi.', cov_ok_left:'Obunangizga kiradi. Qoldi: {n}.',
  cov_paid:'Obunangizga kirmaydi. Narxi: {price} so‘m, ijrochiga joyida to‘lanadi.',
  loc_finding:'Joylashuvingiz aniqlanmoqda…', loc_ok:'Geolokatsiya olindi',
  loc_fail:'Geolokatsiya olinmadi. Manzilni yozing.', loc_retry:'Qayta urinish',
  addr_label:'Manzil yoki mo‘ljal', addr_label_opt:'Manzil yoki mo‘ljal (ixtiyoriy)', addr_ph:'Ko‘cha, uy, yaqin atrofda nima bor',
  desc_label:'Nima bo‘ldi (ixtiyoriy)', call_btn:'Yordam chaqirish', sending:'Yuborilmoqda…',
  addr_needed:'Manzilni yozing: geolokatsiya olinmadi.', loc_wait:'Kuting, geolokatsiya aniqlanmoqda…',
  req_title:'№{n} ariza',
  rs_new:'Ariza qabul qilindi', rs_searching:'Ijrochi qidirilmoqda', rs_assigned:'Ijrochi topildi', rs_en_route:'Ijrochi yo‘lga chiqdi',
  rs_arrived:'Ijrochi yetib keldi', rs_completed:'Ariza bajarildi', rs_cancelled:'Ariza bekor qilindi',
  rs_no_executor:'Bo‘sh ijrochi topilmadi. Operator siz bilan bog‘lanadi.', rs_disputed:'Ariza operator tomonidan ko‘rib chiqilmoqda',
  searching_hint:'Topilishi bilan xabar beramiz. Bu oynani yopish mumkin: xabar chatga keladi.',
  executor:'Ijrochi', call_exec:'Ijrochiga qo‘ng‘iroq qilish', code_label:'Yakunlash kodi',
  code_hint:'Uni ijrochiga faqat ish bajarilgandan keyin ayting.',
  paid_note:'Xizmat pullik: {price} so‘m, ijrochiga joyida to‘lanadi.',
  cancel_req:'Arizani bekor qilish', cancel_confirm:'Ariza bekor qilinsinmi?', ok:'Tushunarli',
  months:'{n} oy', unlimited:'cheklovsiz', times:'{n} marta', buy:'Rasmiylashtirish',
  plate_label:'Avtomobil davlat raqami', year_label:'Ishlab chiqarilgan yili', plate_hint:'Obuna bitta avtomobil uchun amal qiladi.', cont:'Davom etish',
  plate_needed:'Davlat raqamini 01 A123BC formatida kiriting.', year_needed:'Ishlab chiqarilgan yilni kiriting, masalan 2019.',
  sum_plan:'Tarif', sum_term:'Muddat', sum_car:'Avto', sum_total:'To‘lov',
  pay_test:'To‘lash (test)', pay_soon:'Onlayn to‘lov tez orada ishga tushadi.',
  paid_title:'Obuna rasmiylashtirildi', done:'Tayyor',
  err:'Nimadir xato ketdi. Qayta urinib ko‘ring.', net:'Server bilan aloqa yo‘q.'
}};
var ICONS = { support:'🎧', tow:'🚛', jump_start:'🔋', fuel:'⛽', wheel:'🛞', fluids:'🛢️' };
var STEP = { new:1, searching:1, assigned:2, en_route:3, arrived:4, completed:5 };

function T(key, p){
  var s = (I18N[lang] && I18N[lang][key]) || I18N.ru[key] || key;
  return s.replace(/\{(\w+)\}/g, function(_, k){ return p && p[k] != null ? p[k] : ''; });
}
function nm(o){ return lang === 'uz' ? o.name_uz : o.name_ru; }
var CYR = { 'А':'A','В':'B','Е':'E','К':'K','М':'M','Н':'H','О':'O','Р':'P','С':'C','Т':'T','У':'Y','Х':'X' };
// Госномер 00 X000XX: оставляем только подходящие по позиции символы и ставим пробел после региона.
function plateRaw(v){
  var src = String(v || '').toUpperCase().replace(/[АВЕКМНОРСТУХ]/g, function(ch){ return CYR[ch]; }).replace(/[^0-9A-Z]/g, '');
  var out = '', i, ch, digit;
  for (i = 0; i < src.length && out.length < 8; i++) {
    ch = src.charAt(i); digit = ch >= '0' && ch <= '9';
    if ((out.length === 2 || out.length >= 6) ? !digit : digit) out += ch;
  }
  return out;
}
function plateFmt(v){ var r = plateRaw(v); return r.length > 2 ? r.slice(0, 2) + ' ' + r.slice(2) : r; }
function plateShow(p){ return /^\d{2}[A-Z]\d{3}[A-Z]{2}$/.test(p || '') ? p.slice(0, 2) + ' ' + p.slice(2) : (p || ''); }
function money(n){ return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }

function h(tag, attrs){
  var el = document.createElement(tag), k, i;
  if (attrs) for (k in attrs) {
    var v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (i = 2; i < arguments.length; i++) add(el, arguments[i]);
  return el;
}
function add(el, c){
  if (c == null || c === false) return;
  if (Array.isArray(c)) { c.forEach(function(x){ add(el, x); }); return; }
  el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
}

var toastTimer = null;
function toast(msg){
  var el = document.getElementById('toast');
  el.textContent = msg; el.className = 'on';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function(){ el.className = ''; }, 3500);
}
function haptic(kind){ try { tg.HapticFeedback.notificationOccurred(kind); } catch (e) {} }

function api(path, body){
  var opt = { headers: { 'x-tg-init-data': initData } };
  if (body !== undefined) { opt.method = 'POST'; opt.headers['content-type'] = 'application/json'; opt.body = JSON.stringify(body); }
  return fetch('/app/api/' + path, opt).then(function(r){
    return r.json().catch(function(){ return {}; }).then(function(j){
      if (!r.ok) { var e = new Error(j.message || T('err')); e.code = j.error; throw e; }
      return j;
    });
  }, function(){ throw new Error(T('net')); });
}

function refresh(first){
  return api('state' + (first ? '?init=1' : '')).then(function(s){
    S = s;
    if (first) lang = s.me.lang === 'uz' ? 'uz' : 'ru';
    schedulePoll();
    return s;
  });
}
function schedulePoll(){
  clearTimeout(pollTimer);
  if (!S || !S.request || !S.request.active) return;
  pollTimer = setTimeout(function(){
    if (document.hidden) { schedulePoll(); return; }
    refresh().then(function(){ if (view === 'help') render(); }, function(){ schedulePoll(); });
  }, 5000);
}
document.addEventListener('visibilitychange', function(){
  if (!document.hidden && S && view === 'help') refresh().then(render, function(){});
});

// ---------- геолокация ----------
function getLocation(cb){
  var done = false;
  function fin(lat, lng){ if (done) return; done = true; cb(lat, lng); }
  function browser(){
    if (!navigator.geolocation) return fin(null);
    navigator.geolocation.getCurrentPosition(
      function(p){ fin(p.coords.latitude, p.coords.longitude); },
      function(){ fin(null); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }
  var lm = tg && tg.LocationManager;
  try {
    if (lm && tg.isVersionAtLeast && tg.isVersionAtLeast('8.0')) {
      var go = function(){
        if (!lm.isLocationAvailable) return browser();
        lm.getLocation(function(d){ if (d) fin(d.latitude, d.longitude); else browser(); });
      };
      if (lm.isInited) go(); else lm.init(go);
    } else browser();
  } catch (e) { browser(); }
  setTimeout(function(){ fin(null); }, 25000);
}
function startLocation(){
  var seq = ++locSeq;
  form.loc = 'wait'; form.lat = form.lng = null;
  getLocation(function(lat, lng){
    if (seq !== locSeq) return;
    if (lat == null) form.loc = 'fail'; else { form.loc = 'ok'; form.lat = lat; form.lng = lng; }
    if (view === 'service') render();
  });
}

// ---------- навигация ----------
function go(v){ view = v; render(); window.scrollTo(0, 0); }
function back(){
  if (view === 'service') go('help');
  else if (view === 'plate') go('plans');
  else if (view === 'summary') go('plate');
  else if (view === 'paid') go('help');
}
function syncBackButton(){
  if (!tg || !tg.BackButton) return;
  try {
    if (view === 'service' || view === 'plate' || view === 'summary') tg.BackButton.show(); else tg.BackButton.hide();
  } catch (e) {}
}
function setLang(l){
  if (l === lang) return;
  lang = l; render();
  api('lang', { lang: l }).catch(function(){});
}

// ---------- экраны ----------
function header(){
  return h('header', null,
    h('b', { text: 'Urban Service' }),
    h('div', { class: 'lang' },
      h('button', { class: lang === 'ru' ? 'on' : '', text: 'RU', onclick: function(){ setLang('ru'); } }),
      h('button', { class: lang === 'uz' ? 'on' : '', text: 'UZ', onclick: function(){ setLang('uz'); } })));
}
function tabs(){
  var helpOn = view === 'help' || view === 'service';
  return h('div', { class: 'tabs' },
    h('button', { class: helpOn ? 'on' : '', text: '🆘 ' + T('tab_help'), onclick: function(){ go('help'); } }),
    h('button', { class: helpOn ? '' : 'on', text: '🛒 ' + T('tab_plans'), onclick: function(){ go('plans'); } }));
}
function backLink(){ return h('button', { class: 'back', text: T('back'), onclick: back }); }

function viewPhone(){
  var can = tg && tg.requestContact && tg.isVersionAtLeast && tg.isVersionAtLeast('6.9');
  return h('div', { class: 'card center' },
    h('div', { class: 'big', text: '📱' }),
    h('h2', { text: T('phone_title') }),
    h('p', { class: 'hint', text: T('phone_text') }),
    can
      ? h('button', { class: 'btn', disabled: phoneWait, text: phoneWait ? T('phone_wait') : T('phone_btn'), onclick: askPhone })
      : h('p', { text: T('need_tg') }));
}
function askPhone(){
  tg.requestContact(function(ok){
    if (!ok) return;
    phoneWait = true; render();
    var tries = 0;
    (function poll(){
      refresh().then(function(){
        if (S.me.phone || ++tries > 12) { phoneWait = false; render(); return; }
        setTimeout(poll, 1500);
      }, function(){ phoneWait = false; render(); });
    })();
  });
}

function subsBlock(){
  if (!S.subs.length) {
    return h('div', { class: 'card' },
      h('p', { text: T('no_sub') }),
      h('button', { class: 'btn ghost', text: T('choose_plan'), onclick: function(){ go('plans'); } }));
  }
  return h('div', { class: 'card' }, S.subs.map(function(s, i){
    var extra = s.status === 'waiting' ? T('st_waiting', { from: s.usable_from }) : s.status === 'frozen' ? T('st_frozen') : T('until', { until: s.until });
    return h('div', { class: 'sub', style: i ? 'margin-top:8px' : null },
      h('b', { text: (lang === 'uz' ? s.plan_uz : s.plan_ru) + (s.plate ? ' · ' + plateShow(s.plate) : '') + (s.year ? ' · ' + s.year : '') }),
      h('span', { class: 'hint', text: extra }));
  }));
}

function requestCard(r){
  var step = STEP[r.status] || 0;
  var bars = [1, 2, 3, 4].map(function(n){ return h('i', { class: step >= n ? 'on' : '' }); });
  var canCancel = ['new', 'searching', 'assigned', 'en_route'].indexOf(r.status) >= 0;
  return h('div', { class: 'card' },
    h('div', { class: 'hint', text: T('req_title', { n: r.number }) + ' · ' + nm(r) }),
    h('div', { class: 'status', text: T('rs_' + r.status) }),
    r.active && h('div', { class: 'steps' }, bars),
    r.active && !r.executor && h('p', { class: 'hint', text: T('searching_hint') }),
    r.executor && h('div', { class: 'kv' }, h('span', { text: T('executor') }), h('span', { text: r.executor.name || '' })),
    r.executor && r.executor.phone && h('a', { class: 'btn ghost', href: 'tel:' + r.executor.phone, style: 'margin:10px 0', text: '📞 ' + r.executor.phone }),
    r.code && h('div', { class: 'center', style: 'margin-top:8px' },
      h('div', { class: 'hint', text: T('code_label') }),
      h('div', { class: 'code', text: r.code }),
      h('p', { class: 'hint', text: T('code_hint') })),
    r.active && !r.covered && h('p', { class: 'hint', text: T('paid_note', { price: money(r.price) }) }),
    canCancel && h('button', { class: 'btn danger', disabled: busy, text: T('cancel_req'), onclick: function(){ cancelRequest(r.id); } }),
    !r.active && h('button', { class: 'btn', text: T('ok'), onclick: function(){ trackId = null; render(); } }));
}
function cancelRequest(id){
  function run(){
    busy = true; render();
    api('request/cancel', { id: id }).then(function(){ return refresh(); }).then(function(){ busy = false; render(); },
      function(e){ busy = false; toast(e.message); refresh().then(render, render); });
  }
  if (tg && tg.showConfirm && tg.isVersionAtLeast && tg.isVersionAtLeast('6.2')) tg.showConfirm(T('cancel_confirm'), function(ok){ if (ok) run(); });
  else if (window.confirm(T('cancel_confirm'))) run();
}

function viewHelp(){
  var r = S.request;
  if (r && r.active) { trackId = r.id; return [requestCard(r)]; }
  if (r && trackId === r.id) return [requestCard(r)];
  return [
    subsBlock(),
    h('h3', { text: T('help_pick') }),
    h('div', { class: 'list' }, S.services.map(function(s){
      var meta = s.covered
        ? h('span', { class: 'meta in', text: T('covered') + (s.unlimited || s.left == null ? '' : ' · ' + T('left', { n: s.left })) })
        : h('span', { class: 'meta', text: money(s.price) + ' ' + T('sum') });
      return h('button', { class: 'row', onclick: function(){ openService(s.code); } },
        h('span', { class: 'ico', text: ICONS[s.code] || '🛠️' }), h('span', { class: 'nm', text: nm(s) }), meta);
    }))
  ];
}
function openService(code){
  sel = code;
  form.address = ''; form.description = '';
  startLocation();
  go('service');
}
function viewService(){
  var s = S.services.filter(function(x){ return x.code === sel; })[0];
  if (!s) { view = 'help'; return viewHelp(); }
  var cov = s.covered
    ? h('div', { class: 'note', text: s.unlimited || s.left == null ? T('cov_ok') : T('cov_ok_left', { n: s.left }) })
    : h('div', { class: 'note paid', text: T('cov_paid', { price: money(s.price) }) });
  var locText = form.loc === 'ok' ? T('loc_ok') : form.loc === 'fail' ? T('loc_fail') : T('loc_finding');
  var addr = h('textarea', { rows: 2, maxlength: 300, placeholder: T('addr_ph'), oninput: function(e){ form.address = e.target.value; } });
  addr.value = form.address;
  var desc = h('textarea', { rows: 2, maxlength: 500, oninput: function(e){ form.description = e.target.value; } });
  desc.value = form.description;
  return [
    backLink(),
    h('div', { class: 'card' },
      h('h2', { text: (ICONS[s.code] || '🛠️') + ' ' + nm(s) }),
      h('div', { class: 'loc ' + form.loc },
        h('span', { class: 'dot' }), h('span', { text: locText }),
        form.loc === 'fail' && h('button', { text: T('loc_retry'), onclick: function(){ startLocation(); render(); } })),
      h('label', { text: form.loc === 'ok' ? T('addr_label_opt') : T('addr_label') }), addr,
      h('label', { text: T('desc_label') }), desc),
    cov,
    h('button', { class: 'btn', disabled: busy, text: busy ? T('sending') : '🆘 ' + T('call_btn'), onclick: submitRequest })
  ];
}
function submitRequest(){
  if (busy) return;
  var address = form.address.trim();
  if (form.loc === 'wait' && address.length < 5) { toast(T('loc_wait')); return; }
  if (form.loc !== 'ok' && address.length < 5) { toast(T('addr_needed')); return; }
  busy = true; render();
  api('request', { service: sel, lat: form.lat, lng: form.lng, address: address, description: form.description.trim() })
    .then(function(r){ trackId = r.id; haptic('success'); return refresh(); })
    .then(function(){ busy = false; go('help'); },
      function(e){ busy = false; haptic('error'); toast(e.message); refresh().then(render, render); });
}

function viewPlans(){
  return S.plans.map(function(p){
    return h('div', { class: 'card plan' },
      h('div', { class: 'top' },
        h('span', { class: 'nm', text: nm(p) }),
        h('span', { class: 'price', text: money(p.price) + ' ' + T('sum') })),
      h('div', { class: 'hint', text: T('months', { n: p.months }) }),
      h('ul', null, p.services.map(function(s){
        return h('li', null, h('span', { text: nm(s) }), h('span', { text: s.limit == null ? T('unlimited') : T('times', { n: s.limit }) }));
      })),
      h('button', { class: 'btn', text: T('buy'), onclick: function(){ sel = p.code; purchase = null; go('plate'); } }));
  });
}
function selPlan(){ return S.plans.filter(function(x){ return x.code === sel; })[0]; }
function viewPlate(){
  var p = selPlan();
  if (!p) { view = 'plans'; return viewPlans(); }
  var inp = h('input', { class: 'plate', maxlength: 9, placeholder: '01 A123BC', autocapitalize: 'characters', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false',
    oninput: function(e){ plate = e.target.value = plateFmt(e.target.value); } });
  inp.value = plate;
  var yr = h('input', { class: 'plate', maxlength: 4, placeholder: '2019', inputmode: 'numeric', pattern: '[0-9]*', autocomplete: 'off',
    oninput: function(e){ carYear = e.target.value = e.target.value.replace(/\D/g, ''); } });
  yr.value = carYear;
  return [
    backLink(),
    h('div', { class: 'card' },
      h('h2', { text: nm(p) + ' · ' + T('months', { n: p.months }) }),
      h('label', { text: T('plate_label') }), inp,
      h('label', { text: T('year_label') }), yr,
      h('p', { class: 'hint', style: 'margin-top:8px', text: T('plate_hint') })),
    h('button', { class: 'btn', disabled: busy, text: T('cont'), onclick: submitPlate })
  ];
}
function submitPlate(){
  if (busy) return;
  if (plateRaw(plate).length !== 8) { toast(T('plate_needed')); return; }
  var y = Number(carYear);
  if (carYear.length !== 4 || y < 1980 || y > new Date().getFullYear() + 1) { toast(T('year_needed')); return; }
  busy = true; render();
  api('purchase', { plan: sel, plate: plateRaw(plate), year: y }).then(function(r){ busy = false; purchase = r; go('summary'); },
    function(e){ busy = false; haptic('error'); render(); toast(e.message); });
}
function viewSummary(){
  var p = selPlan();
  if (!p || !purchase) { view = 'plans'; return viewPlans(); }
  var fake = S.payment === 'fake';
  return [
    backLink(),
    h('div', { class: 'card' },
      h('div', { class: 'kv' }, h('span', { text: T('sum_plan') }), h('span', { text: nm(p) })),
      h('div', { class: 'kv' }, h('span', { text: T('sum_term') }), h('span', { text: T('months', { n: p.months }) })),
      h('div', { class: 'kv' }, h('span', { text: T('sum_car') }), h('span', { text: plateShow(purchase.plate) + (purchase.year ? ', ' + purchase.year : '') })),
      h('div', { class: 'kv' }, h('span', { text: T('sum_total') }), h('span', { text: money(purchase.amount) + ' ' + T('sum') }))),
    fake
      ? h('button', { class: 'btn', disabled: busy, text: '💳 ' + T('pay_test'), onclick: pay })
      : h('div', { class: 'note paid', text: T('pay_soon') })
  ];
}
function pay(){
  if (busy) return;
  busy = true; render();
  api('pay', { paymentId: purchase.paymentId }).then(function(){ haptic('success'); return refresh(); })
    .then(function(){ busy = false; plate = ''; carYear = ''; go('paid'); },
      function(e){ busy = false; haptic('error'); render(); toast(e.message); });
}
function viewPaid(){
  var p = selPlan();
  return h('div', { class: 'card center' },
    h('div', { class: 'big', text: '✅' }),
    h('h2', { text: T('paid_title') }),
    h('p', { class: 'hint', text: (p ? nm(p) : '') + (purchase ? ' · ' + plateShow(purchase.plate) : '') }),
    h('button', { class: 'btn', text: T('done'), onclick: function(){ purchase = null; go('help'); } }));
}

function render(){
  var body;
  if (!S) body = h('div', { class: 'card center' }, h('p', { text: T('need_tg') }));
  else if (!S.me.phone) body = [header(), viewPhone()];
  else {
    var v = view === 'service' ? viewService() : view === 'plans' ? viewPlans() : view === 'plate' ? viewPlate()
      : view === 'summary' ? viewSummary() : view === 'paid' ? viewPaid() : viewHelp();
    body = [header(), tabs(), v];
  }
  var idx = Array.prototype.indexOf.call(root.querySelectorAll('input,textarea'), document.activeElement);
  root.textContent = '';
  add(root, body);
  document.documentElement.lang = lang;
  syncBackButton();
  if (idx >= 0) { var f = root.querySelectorAll('input,textarea')[idx]; if (f) f.focus(); }
}

// ---------- запуск ----------
if (tg) {
  try { tg.ready(); tg.expand(); if (tg.BackButton) tg.BackButton.onClick(back); } catch (e) {}
}
if (!initData) { render(); return; }
refresh(true).then(render, function(e){
  root.textContent = '';
  add(root, h('div', { class: 'card center' }, h('p', { text: e.message })));
});
})();
</script>
</body>
</html>`;
