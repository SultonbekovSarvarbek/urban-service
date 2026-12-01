-- Начальные данные. Тарифы и лимиты взяты с urbanservice.uz.
-- ВСЁ, ЧТО ПОМЕЧЕНО "ПЛЕЙСХОЛДЕР", нужно заменить реальными цифрами в админке.

BEGIN;

-- Услуги (ядро для старта). list_price: цена разовой услуги вне подписки, ПЛЕЙСХОЛДЕР.
-- executor_cost: сколько платим исполнителю за заявку, пока 0 (нужны реальные договорённости).
INSERT INTO services (code, name_ru, name_uz, list_price, executor_cost, sort_order) VALUES
 ('support',     'Техническая поддержка 24/7', 'Texnik yordam 24/7',        60000, 0, 10),
 ('tow',         'Эвакуатор',                  'Evakuator',                400000, 0, 20),
 ('jump_start',  'Запуск двигателя',           'Dvigatelni ishga tushirish',130000, 0, 30),
 ('fuel',        'Доставка топлива',           'Yoqilg''i yetkazish',       130000, 0, 40),
 ('wheel',       'Замена/ремонт колеса',       'G''ildirakni almashtirish/ta''mirlash', 140000, 0, 50),
 ('fluids',      'Антифриз и масло',           'Antifriz va moy',           100000, 0, 60);

-- Тарифы с urbanservice.uz. wait_days = 0 (период ожидания пока не решён).
INSERT INTO plans (code, name_ru, name_uz, duration_months, price, wait_days, max_freeze_days, sort_order) VALUES
 ('standart', 'Standart', 'Standart',  3,  300000, 0,  0, 10),
 ('plus',     'Plus',     'Plus',      6,  500000, 0, 14, 20),
 ('pro',      'Pro',      'Pro',      12, 1200000, 0, 30, 30);

-- Лимиты: Standart 5/1/5/5/5/5, Plus 8/1/8/8/8/8, Pro без лимита (NULL).
-- per_year_cap для Pro не задан: нужно решить, нужен ли fair-use потолок на эвакуатор.
INSERT INTO plan_services (plan_id, service_id, limit_count)
SELECT p.id, s.id,
       CASE
         WHEN p.code = 'pro' THEN NULL
         WHEN s.code = 'tow' THEN 1
         WHEN p.code = 'standart' THEN 5
         WHEN p.code = 'plus' THEN 8
       END
FROM plans p CROSS JOIN services s;

COMMIT;
