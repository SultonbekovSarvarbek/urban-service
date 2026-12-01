-- Urban Service: схема базы данных (PostgreSQL 16)
-- Подписка на помощь на дороге + заявки + дилеры/операторы + комиссии.
-- Деньги везде в суммах (UZS), целые числа, без копеек.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

-- ---------------------------------------------------------------------------
-- Перечисления
-- ---------------------------------------------------------------------------
CREATE TYPE lang_code            AS ENUM ('ru', 'uz');
CREATE TYPE fuel_type            AS ENUM ('ice', 'ev', 'hybrid');
CREATE TYPE subscription_status  AS ENUM ('pending', 'waiting', 'active', 'frozen', 'expired', 'cancelled');
CREATE TYPE payment_provider     AS ENUM ('fake', 'payme', 'click');
CREATE TYPE payment_status       AS ENUM ('created', 'paid', 'failed', 'cancelled', 'refunded');
CREATE TYPE request_channel      AS ENUM ('bot', 'miniapp', 'call', 'manual');
CREATE TYPE request_status       AS ENUM (
    'new',            -- создана
    'searching',      -- ищем исполнителя
    'assigned',       -- исполнитель назначен
    'en_route',       -- исполнитель в пути
    'arrived',        -- на месте
    'completed',      -- выполнена
    'cancelled',      -- отменена
    'no_executor',    -- исполнитель не найден
    'disputed'        -- спор
);
CREATE TYPE ledger_kind          AS ENUM ('reserve', 'consume', 'release', 'adjust');
CREATE TYPE commission_status    AS ENUM ('pending', 'confirmed', 'paid', 'cancelled');
CREATE TYPE executor_type        AS ENUM ('own', 'partner');
CREATE TYPE payout_status        AS ENUM ('accrued', 'approved', 'paid', 'cancelled');
CREATE TYPE staff_role           AS ENUM ('admin', 'dispatcher', 'finance');
CREATE TYPE actor_type           AS ENUM ('customer', 'staff', 'executor', 'system');

-- ---------------------------------------------------------------------------
-- Настройки (глобальные параметры, меняются из админки)
-- ---------------------------------------------------------------------------
CREATE TABLE settings (
    key         text PRIMARY KEY,
    value       text NOT NULL,
    description text,
    updated_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Сотрудники (админка)
-- ---------------------------------------------------------------------------
CREATE TABLE staff (
    id            bigserial PRIMARY KEY,
    login         citext NOT NULL UNIQUE,
    password_hash text   NOT NULL,
    full_name     text   NOT NULL,
    role          staff_role NOT NULL,
    is_active     boolean NOT NULL DEFAULT true,
    created_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Дилеры и их операторы
-- ---------------------------------------------------------------------------
CREATE TABLE dealers (
    id          bigserial PRIMARY KEY,
    name        text NOT NULL,
    code        text NOT NULL UNIQUE,            -- короткий код для ссылок и отчётов
    contact     text,
    is_active   boolean NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE dealer_operators (
    id           bigserial PRIMARY KEY,
    dealer_id    bigint NOT NULL REFERENCES dealers(id),
    full_name    text   NOT NULL,
    phone        text,
    telegram_id  bigint UNIQUE,                  -- заполняется, когда оператор входит в бот
    ref_code     text   NOT NULL UNIQUE,         -- t.me/<bot>?start=op_<ref_code>
    is_active    boolean NOT NULL DEFAULT true,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON dealer_operators (dealer_id);

-- ---------------------------------------------------------------------------
-- Клиенты и автомобили
-- ---------------------------------------------------------------------------
CREATE TABLE customers (
    id                 bigserial PRIMARY KEY,
    telegram_id        bigint UNIQUE,
    phone              text UNIQUE,              -- формат +998XXXXXXXXX, ключ для поиска по звонку
    full_name          text,
    lang               lang_code NOT NULL DEFAULT 'ru',
    -- первая привязка к оператору дилера (атрибуция)
    attributed_operator_id bigint REFERENCES dealer_operators(id),
    attributed_at          timestamptz,
    is_blocked         boolean NOT NULL DEFAULT false,
    created_at         timestamptz NOT NULL DEFAULT now(),
    CHECK (telegram_id IS NOT NULL OR phone IS NOT NULL)
);

CREATE TABLE vehicles (
    id           bigserial PRIMARY KEY,
    customer_id  bigint NOT NULL REFERENCES customers(id),
    plate        text   NOT NULL,                -- госномер, хранится в верхнем регистре без пробелов
    make         text,
    model        text,
    year         smallint CHECK (year BETWEEN 1980 AND 2100),
    fuel         fuel_type NOT NULL DEFAULT 'ice',
    created_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (plate)
);
CREATE INDEX ON vehicles (customer_id);

-- ---------------------------------------------------------------------------
-- Услуги, тарифы, состав тарифов
-- ---------------------------------------------------------------------------
CREATE TABLE services (
    id            bigserial PRIMARY KEY,
    code          text NOT NULL UNIQUE,
    name_ru       text NOT NULL,
    name_uz       text NOT NULL,
    category      text NOT NULL DEFAULT 'roadside',
    list_price    integer NOT NULL DEFAULT 0 CHECK (list_price >= 0),     -- разовая цена вне подписки
    executor_cost integer NOT NULL DEFAULT 0 CHECK (executor_cost >= 0), -- сколько платим исполнителю
    is_active     boolean NOT NULL DEFAULT true,
    sort_order    integer NOT NULL DEFAULT 0
);

CREATE TABLE plans (
    id              bigserial PRIMARY KEY,
    code            text NOT NULL UNIQUE,
    name_ru         text NOT NULL,
    name_uz         text NOT NULL,
    duration_months smallint NOT NULL CHECK (duration_months > 0),
    price           integer  NOT NULL CHECK (price >= 0),
    wait_days       smallint NOT NULL DEFAULT 0 CHECK (wait_days >= 0),   -- период ожидания до первого использования
    max_freeze_days smallint NOT NULL DEFAULT 0 CHECK (max_freeze_days >= 0),
    is_active       boolean NOT NULL DEFAULT true,
    sort_order      integer NOT NULL DEFAULT 0
);

-- limit_count NULL = без лимита; per_year_cap = защитный потолок для «безлимита» (fair use)
CREATE TABLE plan_services (
    plan_id      bigint NOT NULL REFERENCES plans(id),
    service_id   bigint NOT NULL REFERENCES services(id),
    limit_count  integer CHECK (limit_count IS NULL OR limit_count >= 0),
    per_year_cap integer CHECK (per_year_cap IS NULL OR per_year_cap >= 0),
    PRIMARY KEY (plan_id, service_id)
);

-- ---------------------------------------------------------------------------
-- Платежи (провайдер fake — заглушка, потом payme и click)
-- ---------------------------------------------------------------------------
CREATE TABLE payments (
    id               bigserial PRIMARY KEY,
    customer_id      bigint NOT NULL REFERENCES customers(id),
    provider         payment_provider NOT NULL,
    provider_txn_id  text,
    amount           integer NOT NULL CHECK (amount >= 0),
    status           payment_status NOT NULL DEFAULT 'created',
    raw              jsonb,
    created_at       timestamptz NOT NULL DEFAULT now(),
    paid_at          timestamptz,
    UNIQUE (provider, provider_txn_id)
);
CREATE INDEX ON payments (customer_id);

-- ---------------------------------------------------------------------------
-- Подписки
-- ---------------------------------------------------------------------------
CREATE TABLE subscriptions (
    id             bigserial PRIMARY KEY,
    customer_id    bigint NOT NULL REFERENCES customers(id),
    vehicle_id     bigint REFERENCES vehicles(id),
    plan_id        bigint NOT NULL REFERENCES plans(id),
    status         subscription_status NOT NULL DEFAULT 'pending',
    price_paid     integer NOT NULL CHECK (price_paid >= 0),
    payment_id     bigint UNIQUE REFERENCES payments(id),
    -- подарок: покупатель и получатель могут различаться
    gifted_by_customer_id bigint REFERENCES customers(id),
    -- откуда продана (снимок на момент покупки)
    sold_by_operator_id bigint REFERENCES dealer_operators(id),
    sold_by_dealer_id   bigint REFERENCES dealers(id),
    purchased_at   timestamptz,
    usable_from    timestamptz,    -- конец периода ожидания
    starts_at      timestamptz,
    ends_at        timestamptz,
    frozen_days_used smallint NOT NULL DEFAULT 0 CHECK (frozen_days_used >= 0),
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON subscriptions (customer_id, status);
CREATE INDEX ON subscriptions (sold_by_dealer_id);
CREATE INDEX ON subscriptions (sold_by_operator_id);
CREATE INDEX ON subscriptions (vehicle_id);

CREATE TABLE subscription_freezes (
    id              bigserial PRIMARY KEY,
    subscription_id bigint NOT NULL REFERENCES subscriptions(id),
    starts_on       date NOT NULL,
    ends_on         date NOT NULL,
    created_by      actor_type NOT NULL DEFAULT 'customer',
    created_at      timestamptz NOT NULL DEFAULT now(),
    CHECK (ends_on >= starts_on)
);

-- Снимок лимитов на момент покупки: изменение тарифа не трогает уже купленные подписки.
CREATE TABLE subscription_balances (
    subscription_id bigint NOT NULL REFERENCES subscriptions(id),
    service_id      bigint NOT NULL REFERENCES services(id),
    limit_count     integer CHECK (limit_count IS NULL OR limit_count >= 0),
    per_year_cap    integer CHECK (per_year_cap IS NULL OR per_year_cap >= 0),
    reserved        integer NOT NULL DEFAULT 0 CHECK (reserved >= 0),
    used            integer NOT NULL DEFAULT 0 CHECK (used >= 0),
    PRIMARY KEY (subscription_id, service_id),
    CHECK (limit_count IS NULL OR reserved + used <= limit_count)
);

-- ---------------------------------------------------------------------------
-- Исполнители
-- ---------------------------------------------------------------------------
CREATE TABLE executors (
    id           bigserial PRIMARY KEY,
    type         executor_type NOT NULL DEFAULT 'partner',
    full_name    text NOT NULL,
    company      text,
    phone        text NOT NULL,
    telegram_id  bigint UNIQUE,
    is_online    boolean NOT NULL DEFAULT false,
    is_active    boolean NOT NULL DEFAULT true,
    rating       numeric(3,2),
    created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE executor_services (
    executor_id bigint NOT NULL REFERENCES executors(id),
    service_id  bigint NOT NULL REFERENCES services(id),
    PRIMARY KEY (executor_id, service_id)
);

-- ---------------------------------------------------------------------------
-- Заявки
-- ---------------------------------------------------------------------------
CREATE SEQUENCE request_number_seq START 1001;

CREATE TABLE service_requests (
    id               bigserial PRIMARY KEY,
    number           bigint NOT NULL UNIQUE DEFAULT nextval('request_number_seq'),
    customer_id      bigint NOT NULL REFERENCES customers(id),
    subscription_id  bigint REFERENCES subscriptions(id),   -- NULL = разовая платная услуга
    vehicle_id       bigint REFERENCES vehicles(id),
    service_id       bigint NOT NULL REFERENCES services(id),
    channel          request_channel NOT NULL,
    status           request_status NOT NULL DEFAULT 'new',
    covered          boolean NOT NULL DEFAULT false,         -- покрыта подпиской
    extra_charge     integer NOT NULL DEFAULT 0 CHECK (extra_charge >= 0),
    lat              double precision CHECK (lat BETWEEN -90 AND 90),
    lng              double precision CHECK (lng BETWEEN -180 AND 180),
    address          text,
    description      text,
    executor_id      bigint REFERENCES executors(id),
    created_by_staff bigint REFERENCES staff(id),             -- если создал оператор по звонку
    promised_eta_min smallint,
    finish_code      text,                                    -- код, который клиент называет мастеру при завершении
    cancel_reason    text,
    rating           smallint CHECK (rating BETWEEN 1 AND 5),
    created_at       timestamptz NOT NULL DEFAULT now(),
    assigned_at      timestamptz,
    arrived_at       timestamptz,
    completed_at     timestamptz,
    cancelled_at     timestamptz
);
CREATE INDEX ON service_requests (status, created_at);
CREATE INDEX ON service_requests (customer_id);
CREATE INDEX ON service_requests (subscription_id);
CREATE INDEX ON service_requests (executor_id);

-- Журнал каждого перехода: для споров и разбора.
CREATE TABLE request_events (
    id          bigserial PRIMARY KEY,
    request_id  bigint NOT NULL REFERENCES service_requests(id),
    from_status request_status,
    to_status   request_status NOT NULL,
    actor       actor_type NOT NULL,
    actor_id    bigint,
    note        text,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON request_events (request_id, created_at);

-- Ссылка, которую оператор по звонку отправляет клиенту, чтобы он поделился геолокацией.
CREATE TABLE location_links (
    token       text PRIMARY KEY,
    request_id  bigint NOT NULL REFERENCES service_requests(id),
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz
);

-- Журнал списаний лимитов (резерв → списание / возврат).
CREATE TABLE usage_ledger (
    id              bigserial PRIMARY KEY,
    subscription_id bigint NOT NULL REFERENCES subscriptions(id),
    service_id      bigint NOT NULL REFERENCES services(id),
    request_id      bigint REFERENCES service_requests(id),
    kind            ledger_kind NOT NULL,
    amount          integer NOT NULL DEFAULT 1,
    note            text,
    created_by      actor_type NOT NULL DEFAULT 'system',
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON usage_ledger (subscription_id);
CREATE INDEX ON usage_ledger (request_id);

-- Расчёты с исполнителями (по факту выполненных заявок).
CREATE TABLE executor_payouts (
    id          bigserial PRIMARY KEY,
    executor_id bigint NOT NULL REFERENCES executors(id),
    request_id  bigint NOT NULL UNIQUE REFERENCES service_requests(id),
    amount      integer NOT NULL CHECK (amount >= 0),
    status      payout_status NOT NULL DEFAULT 'accrued',
    created_at  timestamptz NOT NULL DEFAULT now(),
    paid_at     timestamptz
);
CREATE INDEX ON executor_payouts (executor_id, status);

-- ---------------------------------------------------------------------------
-- Комиссии дилеров
-- ---------------------------------------------------------------------------
-- Ставка берётся из settings.dealer_commission_percent в момент продажи и фиксируется здесь.
CREATE TABLE commissions (
    id               bigserial PRIMARY KEY,
    subscription_id  bigint NOT NULL UNIQUE REFERENCES subscriptions(id),
    dealer_id        bigint NOT NULL REFERENCES dealers(id),
    operator_id      bigint REFERENCES dealer_operators(id),
    base_amount      integer NOT NULL CHECK (base_amount >= 0),
    dealer_percent   numeric(5,2) NOT NULL CHECK (dealer_percent BETWEEN 0 AND 100),
    dealer_amount    integer NOT NULL CHECK (dealer_amount >= 0),
    -- доля оператора считается внутри комиссии дилера; 0 по умолчанию
    operator_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (operator_percent BETWEEN 0 AND 100),
    operator_amount  integer NOT NULL DEFAULT 0 CHECK (operator_amount >= 0),
    status           commission_status NOT NULL DEFAULT 'pending',
    confirm_after    timestamptz NOT NULL,       -- конец периода возврата
    confirmed_at     timestamptz,
    paid_at          timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    CHECK (operator_amount <= dealer_amount)
);
CREATE INDEX ON commissions (dealer_id, status);
CREATE INDEX ON commissions (operator_id, status);

-- ---------------------------------------------------------------------------
-- Начальные настройки
-- ---------------------------------------------------------------------------
INSERT INTO settings (key, value, description) VALUES
 ('dealer_commission_percent',  '10', 'Комиссия дилера, % от цены подписки (ПЛЕЙСХОЛДЕР: уточнить реальную ставку)'),
 ('operator_share_percent',      '0', 'Доля оператора внутри комиссии дилера, %'),
 ('commission_hold_days',       '14', 'Через сколько дней после оплаты комиссия подтверждается'),
 ('attribution_window_days',    '30', 'Сколько дней первая привязка к оператору остаётся в силе'),
 ('location_link_ttl_minutes',  '30', 'Срок жизни ссылки на геолокацию, мин'),
 ('request_search_timeout_min',  '3', 'Через сколько минут без исполнителя заявка подсвечивается красным');

COMMIT;
