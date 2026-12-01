# urban-service

Подписка на помощь на дороге (Ташкент): Telegram-бот и Mini App для клиентов, админка, кабинет дилеров, комиссии.

## Что здесь сейчас

- `db/schema.sql`: схема PostgreSQL (клиенты, авто, тарифы, подписки, лимиты, заявки, исполнители, дилеры, операторы, комиссии, платежи).
- `db/seed.sql`: стартовые услуги и тарифы с urbanservice.uz (часть цифр помечена как плейсхолдер).
- `docs/LOGIC.md`: логика системы и открытые вопросы, которые нужно решить до запуска продаж.
- `docker-compose.yml`: Postgres для сервера.

## Запуск базы на сервере

```bash
git clone https://github.com/SultonbekovSarvarbek/urban-service
cd urban-service
cp .env.example .env
# впишите надёжный POSTGRES_PASSWORD в .env
docker compose up -d
docker compose exec db psql -U urban -d urban_service -c "select code, price from plans;"
```

Схема и сиды применяются один раз при создании пустой базы. Чтобы пересоздать базу с нуля (данные будут удалены): `docker compose down -v && docker compose up -d`.

Секреты (пароль базы, токен бота, ключи Payme и Click) хранятся только в `.env` на сервере и не коммитятся.

## Дальше

1. Бэкенд (API, правила подписок и заявок) и Telegram-бот на двух языках.
2. Оплата через заглушку, затем Payme и Click.
3. Админка и кабинет дилера.
