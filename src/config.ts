import { randomBytes } from 'node:crypto';

const env = process.env;
const port = Number(env.PORT ?? 3000);

let sessionSecret = env.SESSION_SECRET ?? '';
if (sessionSecret.length < 16) {
  sessionSecret = randomBytes(32).toString('hex');
  console.warn('[config] SESSION_SECRET не задан или короткий: сгенерирован временный, сессии сбросятся при перезапуске');
}

export const config = {
  databaseUrl: env.DATABASE_URL ?? 'postgres://urban:urban@localhost:5432/urban_service',
  port,
  publicUrl: (env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, ''),
  botToken: env.BOT_TOKEN ?? '',
  botUsername: (env.BOT_USERNAME ?? '').replace(/^@/, ''),
  dispatchChatId: env.DISPATCH_CHAT_ID ? Number(env.DISPATCH_CHAT_ID) : null,
  sessionSecret,
  adminLogin: env.ADMIN_LOGIN ?? '',
  adminPassword: env.ADMIN_PASSWORD ?? '',
  paymentProvider: (env.PAYMENT_PROVIDER ?? 'fake') as 'fake' | 'payme' | 'click',
  timezone: 'Asia/Tashkent',
};
