import { esc } from '../lib/util.js';

export type Lang = 'ru' | 'uz';

type Dict = Record<string, string>;

// Сообщения бота отправляются с parse_mode=HTML: в текстах можно <b>, <i>, <code>.
// Без тегов должны оставаться: подписи кнопок (menu_*, *_btn, cancel, back, confirm_yes, plan_line)
// и тексты ошибок, которые Mini App показывает как обычный текст.

const ru: Dict = {
  choose_lang: 'Выберите язык / Tilni tanlang',
  welcome: '<b>Urban Service</b> — помощь на дороге по подписке в Ташкенте.\nЭвакуатор, запуск аккумулятора, подвоз топлива и другое.',
  share_phone: 'Поделитесь номером телефона, чтобы мы могли связаться с вами и найти вашу подписку.',
  share_phone_btn: '📱 Поделиться номером',
  phone_own_only: 'Нужен именно ваш номер. Нажмите кнопку «Поделиться номером».',
  phone_taken: 'Этот номер уже привязан к другому аккаунту. Напишите в поддержку.',
  phone_saved: 'Номер сохранён ✅',
  role_operator: '👔 Вы подключены как оператор дилера <b>«{dealer}»</b>.',
  role_executor: '🛠 Вы подключены как исполнитель.',
  menu_help: '🆘 Нужна помощь',
  menu_buy: '🛒 Купить подписку',
  menu_my: '📋 Моя подписка',
  menu_lang: '🌐 Язык',
  menu_op_link: '🔗 Моя ссылка и QR',
  menu_op_sales: '💰 Мои продажи',
  menu_ex_jobs: '🧰 Мои заказы',
  menu: 'Главное меню',
  back: '⬅️ Назад',
  cancel: '✖️ Отмена',
  choose_plan: '<b>Выберите тариф</b>',
  plan_line: '{name}: {months} мес., {price} сум',
  plan_pick: '<b>{name}</b>\n{months} мес. · <b>{price} сум</b>\n\n{services}\n\nВведите госномер автомобиля в формате <code>01 A123BC</code>:',
  svc_unlimited: '{name}: <b>без ограничений</b>',
  svc_limit: '{name}: <b>{n}</b>',
  bad_plate: 'Не похоже на госномер. Нужен формат 01 A123BC: регион, буква, три цифры, две буквы. Попробуйте ещё раз.',
  ask_year: 'Введите год выпуска автомобиля (например, 2019):',
  bad_year: 'Не похоже на год выпуска. Пример: 2019. Попробуйте ещё раз.',
  plate_taken: 'Этот автомобиль уже привязан к другому клиенту. Напишите в поддержку.',
  already_subscribed: 'На этот автомобиль уже есть действующая подписка.',
  pay_summary: '<b>Проверьте заказ</b>\n\nТариф: <b>{name}</b>\nАвто: <b>{plate}</b>, {year} г.\nК оплате: <b>{price} сум</b>',
  pay_test_btn: '💳 Оплатить (тест)',
  pay_unavailable: 'Онлайн-оплата скоро будет доступна.',
  paid_ok: '✅ <b>Подписка оформлена!</b>\n\n{name}, авто <b>{plate}</b>\nДействует до <b>{until}</b>.',
  paid_wait: '⏳ Услуги станут доступны с <b>{from}</b>.',
  my_none: 'У вас пока нет подписки. Нажмите «Купить подписку».',
  my_sub: '📋 <b>{name}</b> · авто <b>{plate}</b>\nСтатус: {status}\nДействует до: <b>{until}</b>\n\n<b>Осталось</b>\n{balances}',
  bal_unlimited: '• {name}: <b>без лимита</b> (использовано {used})',
  bal_limit: '• {name}: <b>{left}</b> из {limit}',
  st_pending: 'ожидает оплаты', st_waiting: 'период ожидания до {from}', st_active: 'активна',
  st_frozen: 'заморожена', st_expired: 'истекла', st_cancelled: 'отменена',
  help_pick: '<b>Что случилось?</b>',
  help_covered: '✅ <b>Входит в вашу подписку.</b> Осталось: {left}.',
  help_covered_unl: '✅ <b>Входит в вашу подписку.</b>',
  help_paid: '⚠️ <b>Услуга платная.</b> Она не входит в вашу подписку (лимит исчерпан или подписки нет).\nСтоимость: <b>{price} сум</b>, оплата исполнителю на месте.',
  help_send_location: 'Отправьте геолокацию кнопкой ниже. Так мы быстрее найдём вас.',
  send_location_btn: '📍 Отправить геолокацию',
  confirm_create: '<b>Вызвать помощь?</b>',
  confirm_yes: '✅ Вызвать',
  req_created: '🆘 <b>Заявка №{n} принята</b>\nИщем исполнителя, сообщим сразу, как найдём.',
  req_assigned: '🚗 <b>Заявка №{n}: исполнитель найден</b>\n\n{executor}\nТелефон: {phone}\n\nКод завершения: <code>{code}</code>\nНазовите его исполнителю только после выполнения работы.',
  req_en_route: '🚗 <b>Заявка №{n}</b>\nИсполнитель выехал к вам.',
  req_arrived: '📍 <b>Заявка №{n}</b>\nИсполнитель на месте.',
  req_completed: '✅ <b>Заявка №{n} выполнена</b>\nОцените, пожалуйста, работу:',
  req_cancelled: '<b>Заявка №{n} отменена.</b>',
  req_no_executor: '😔 <b>Заявка №{n}</b>\nПока не нашли свободного исполнителя. Оператор свяжется с вами.',
  req_searching: '🔍 <b>Заявка №{n}</b>\nИщем другого исполнителя.',
  cancel_req_btn: '✖️ Отменить заявку',
  cancel_done: 'Заявка отменена, лимит возвращён.',
  cancel_not_allowed: 'Сейчас отменить нельзя. Позвоните оператору.',
  thanks_rating: 'Спасибо за оценку! ⭐',
  no_active_req: 'Активных заявок нет.',
  have_active_req: 'У вас уже есть активная заявка №{n}.',
  phone_required: 'Сначала поделитесь номером телефона.',
  location_required: 'Нужна геолокация или адрес, чтобы найти вас.',
  service_not_found: 'Эта услуга сейчас недоступна.',
  plan_not_found: 'Этот тариф сейчас недоступен.',
  coverage_none: 'У вас нет активной подписки. Услуга платная.',
  op_link: '🔗 <b>Ваша ссылка для клиентов</b>\n{link}\n\nКлиенты, перешедшие по ней, закрепляются за вами на <b>{days} дней</b>.',
  op_sales_none: 'Продаж по вашей ссылке пока нет.',
  op_sales: '💰 <b>Ваши продажи: {count}</b>\n\nНачислено: <b>{accrued} сум</b>\nПодтверждено: <b>{confirmed} сум</b>\nВыплачено: <b>{paid} сум</b>',
  ex_no_jobs: 'Активных заказов нет.',
  ex_job: '🧰 <b>Заказ №{n}</b>\nУслуга: <b>{service}</b>\nКлиент: {customer}\nТелефон: {phone}\nСтатус: {status}\n{loc}',
  ex_new_job: '🆕 <b>Новый заказ №{n}</b>\nУслуга: <b>{service}</b>\nКлиент: {customer}\nТелефон: {phone}\n{loc}',
  ex_btn_go: '🚗 Выехал', ex_btn_arrived: '📍 На месте', ex_btn_done: '✅ Завершить',
  ex_enter_code: 'Введите 4-значный код завершения, который назовёт клиент:',
  ex_bad_code: 'Неверный код. Попробуйте ещё раз.',
  ex_done: '✅ <b>Заказ №{n} завершён.</b> Спасибо!',
  ex_cancelled: '❌ <b>Заказ №{n} отменён.</b>',
  ex_no_loc: 'Геолокация не передана, уточните у клиента.',
  ex_map: '🗺 Открыть на карте',
  dispatch_new: '🆕 <b>Заявка №{n}</b>\nУслуга: <b>{service}</b>\nКлиент: {customer}, {phone}\nПокрытие: {covered}\n{loc}\n{url}',
  yes: 'да', no: 'нет (платно)',
  lang_set: 'Язык переключён на русский.',
  error: 'Что-то пошло не так. Попробуйте ещё раз или позвоните оператору.',
  blocked: 'Ваш аккаунт заблокирован. Обратитесь в поддержку.',
  paid_notify_op: '🎉 <b>Продажа по вашей ссылке</b>\n{plan}, {price} сум.',
};

const uz: Dict = {
  choose_lang: 'Выберите язык / Tilni tanlang',
  welcome: '<b>Urban Service</b> — Toshkentda obuna asosida yo‘l yordami.\nEvakuator, akkumulyatorni yurgizish, yoqilg‘i yetkazish va boshqalar.',
  share_phone: 'Siz bilan bog‘lanishimiz va obunangizni topishimiz uchun telefon raqamingizni yuboring.',
  share_phone_btn: '📱 Raqamni yuborish',
  phone_own_only: 'Aynan o‘zingizning raqamingiz kerak. «Raqamni yuborish» tugmasini bosing.',
  phone_taken: 'Bu raqam boshqa akkauntga bog‘langan. Qo‘llab-quvvatlashga yozing.',
  phone_saved: 'Raqam saqlandi ✅',
  role_operator: '👔 Siz <b>«{dealer}»</b> dileri operatori sifatida ulandingiz.',
  role_executor: '🛠 Siz ijrochi sifatida ulandingiz.',
  menu_help: '🆘 Yordam kerak',
  menu_buy: '🛒 Obuna sotib olish',
  menu_my: '📋 Mening obunam',
  menu_lang: '🌐 Til',
  menu_op_link: '🔗 Mening havolam va QR',
  menu_op_sales: '💰 Mening sotuvlarim',
  menu_ex_jobs: '🧰 Mening buyurtmalarim',
  menu: 'Asosiy menyu',
  back: '⬅️ Orqaga',
  cancel: '✖️ Bekor qilish',
  choose_plan: '<b>Tarifni tanlang</b>',
  plan_line: '{name}: {months} oy, {price} so‘m',
  plan_pick: '<b>{name}</b>\n{months} oy · <b>{price} so‘m</b>\n\n{services}\n\nAvtomobil davlat raqamini <code>01 A123BC</code> formatida kiriting:',
  svc_unlimited: '{name}: <b>cheklovsiz</b>',
  svc_limit: '{name}: <b>{n}</b>',
  bad_plate: 'Davlat raqamiga o‘xshamaydi. Format: 01 A123BC (hudud, harf, uchta raqam, ikkita harf). Qayta urinib ko‘ring.',
  ask_year: 'Avtomobil ishlab chiqarilgan yilni kiriting (masalan, 2019):',
  bad_year: 'Ishlab chiqarilgan yilga o‘xshamaydi. Namuna: 2019. Qayta urinib ko‘ring.',
  plate_taken: 'Bu avtomobil boshqa mijozga bog‘langan. Qo‘llab-quvvatlashga yozing.',
  already_subscribed: 'Bu avtomobil uchun amaldagi obuna allaqachon mavjud.',
  pay_summary: '<b>Buyurtmani tekshiring</b>\n\nTarif: <b>{name}</b>\nAvto: <b>{plate}</b>, {year}-yil\nTo‘lov: <b>{price} so‘m</b>',
  pay_test_btn: '💳 To‘lash (test)',
  pay_unavailable: 'Onlayn to‘lov tez orada ishga tushadi.',
  paid_ok: '✅ <b>Obuna rasmiylashtirildi!</b>\n\n{name}, avto <b>{plate}</b>\n<b>{until}</b> gacha amal qiladi.',
  paid_wait: '⏳ Xizmatlar <b>{from}</b> dan boshlab mavjud bo‘ladi.',
  my_none: 'Sizda hozircha obuna yo‘q. «Obuna sotib olish» tugmasini bosing.',
  my_sub: '📋 <b>{name}</b> · avto <b>{plate}</b>\nHolat: {status}\n<b>{until}</b> gacha amal qiladi\n\n<b>Qoldi</b>\n{balances}',
  bal_unlimited: '• {name}: <b>limitsiz</b> (ishlatilgan {used})',
  bal_limit: '• {name}: <b>{left}</b> / {limit}',
  st_pending: 'to‘lov kutilmoqda', st_waiting: '{from} gacha kutish davri', st_active: 'faol',
  st_frozen: 'muzlatilgan', st_expired: 'muddati tugagan', st_cancelled: 'bekor qilingan',
  help_pick: '<b>Nima bo‘ldi?</b>',
  help_covered: '✅ <b>Obunangizga kiradi.</b> Qoldi: {left}.',
  help_covered_unl: '✅ <b>Obunangizga kiradi.</b>',
  help_paid: '⚠️ <b>Xizmat pullik.</b> U obunangizga kirmaydi (limit tugagan yoki obuna yo‘q).\nNarxi: <b>{price} so‘m</b>, ijrochiga joyida to‘lanadi.',
  help_send_location: 'Quyidagi tugma bilan geolokatsiyani yuboring. Shunda sizni tezroq topamiz.',
  send_location_btn: '📍 Geolokatsiyani yuborish',
  confirm_create: '<b>Yordam chaqiraymi?</b>',
  confirm_yes: '✅ Chaqirish',
  req_created: '🆘 <b>№{n} ariza qabul qilindi</b>\nIjrochi qidirilmoqda, topilishi bilan xabar beramiz.',
  req_assigned: '🚗 <b>№{n} ariza: ijrochi topildi</b>\n\n{executor}\nTelefon: {phone}\n\nYakunlash kodi: <code>{code}</code>\nUni ijrochiga faqat ish bajarilgandan keyin ayting.',
  req_en_route: '🚗 <b>№{n} ariza</b>\nIjrochi yo‘lga chiqdi.',
  req_arrived: '📍 <b>№{n} ariza</b>\nIjrochi yetib keldi.',
  req_completed: '✅ <b>№{n} ariza bajarildi</b>\nIltimos, ishni baholang:',
  req_cancelled: '<b>№{n} ariza bekor qilindi.</b>',
  req_no_executor: '😔 <b>№{n} ariza</b>\nBo‘sh ijrochi topilmadi. Operator siz bilan bog‘lanadi.',
  req_searching: '🔍 <b>№{n} ariza</b>\nBoshqa ijrochi qidirilmoqda.',
  cancel_req_btn: '✖️ Arizani bekor qilish',
  cancel_done: 'Ariza bekor qilindi, limit qaytarildi.',
  cancel_not_allowed: 'Hozir bekor qilib bo‘lmaydi. Operatorga qo‘ng‘iroq qiling.',
  thanks_rating: 'Bahoyingiz uchun rahmat! ⭐',
  no_active_req: 'Faol arizalar yo‘q.',
  have_active_req: 'Sizda allaqachon faol №{n} ariza bor.',
  phone_required: 'Avval telefon raqamingizni yuboring.',
  location_required: 'Sizni topishimiz uchun geolokatsiya yoki manzil kerak.',
  service_not_found: 'Bu xizmat hozir mavjud emas.',
  plan_not_found: 'Bu tarif hozir mavjud emas.',
  coverage_none: 'Sizda faol obuna yo‘q. Xizmat pullik.',
  op_link: '🔗 <b>Mijozlar uchun havolangiz</b>\n{link}\n\nUshbu havola orqali kelgan mijozlar <b>{days} kunga</b> sizga biriktiriladi.',
  op_sales_none: 'Havolangiz orqali hozircha sotuv yo‘q.',
  op_sales: '💰 <b>Sotuvlaringiz: {count}</b>\n\nHisoblangan: <b>{accrued} so‘m</b>\nTasdiqlangan: <b>{confirmed} so‘m</b>\nTo‘langan: <b>{paid} so‘m</b>',
  ex_no_jobs: 'Faol buyurtmalar yo‘q.',
  ex_job: '🧰 <b>№{n} buyurtma</b>\nXizmat: <b>{service}</b>\nMijoz: {customer}\nTelefon: {phone}\nHolat: {status}\n{loc}',
  ex_new_job: '🆕 <b>Yangi №{n} buyurtma</b>\nXizmat: <b>{service}</b>\nMijoz: {customer}\nTelefon: {phone}\n{loc}',
  ex_btn_go: '🚗 Yo‘lga chiqdim', ex_btn_arrived: '📍 Yetib keldim', ex_btn_done: '✅ Yakunlash',
  ex_enter_code: 'Mijoz aytadigan 4 xonali yakunlash kodini kiriting:',
  ex_bad_code: 'Kod noto‘g‘ri. Qayta urinib ko‘ring.',
  ex_done: '✅ <b>№{n} buyurtma yakunlandi.</b> Rahmat!',
  ex_cancelled: '❌ <b>№{n} buyurtma bekor qilindi.</b>',
  ex_no_loc: 'Geolokatsiya yuborilmagan, mijozdan so‘rang.',
  ex_map: '🗺 Xaritada ochish',
  dispatch_new: '🆕 <b>№{n} ariza</b>\nXizmat: <b>{service}</b>\nMijoz: {customer}, {phone}\nQoplanadi: {covered}\n{loc}\n{url}',
  yes: 'ha', no: 'yo‘q (pullik)',
  lang_set: 'Til o‘zbekchaga o‘zgartirildi.',
  error: 'Nimadir xato ketdi. Qayta urinib ko‘ring yoki operatorga qo‘ng‘iroq qiling.',
  blocked: 'Akkauntingiz bloklangan. Qo‘llab-quvvatlashga murojaat qiling.',
  paid_notify_op: '🎉 <b>Havolangiz orqali sotuv</b>\n{plan}, {price} so‘m.',
};

const dicts: Record<Lang, Dict> = { ru, uz };

export function t(lang: Lang, key: string, params: Record<string, string | number> = {}): string {
  const s = dicts[lang][key] ?? dicts.ru[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? ''));
}

/** Значение, которое уже является готовым HTML (например, собранный список строк) и не экранируется в th(). */
export class Safe { constructor(readonly html: string) {} }
export const safe = (html: string): Safe => new Safe(html);

/** Перевод для сообщений бота: подставляемые значения экранируются, чтобы имена и адреса не ломали HTML. */
export function th(lang: Lang, key: string, params: Record<string, string | number | Safe> = {}): string {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) out[k] = v instanceof Safe ? v.html : esc(v);
  return t(lang, key, out);
}

/** Все тексты всех языков (для тестов). */
export const allTexts = (): { lang: Lang; key: string; text: string }[] =>
  (Object.keys(dicts) as Lang[]).flatMap((lang) => Object.entries(dicts[lang]).map(([key, text]) => ({ lang, key, text })));

export const name = (lang: Lang, o: { name_ru: string; name_uz: string }): string => (lang === 'uz' ? o.name_uz : o.name_ru);

/** Сообщение может быть показано на любом из двух языков: список всех переводов ключа (для сопоставления нажатий кнопок). */
export const allT = (key: string): string[] => [ru[key], uz[key]].filter(Boolean);
