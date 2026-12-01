import cookie from '@fastify/cookie';
import formbody from '@fastify/formbody';
import Fastify from 'fastify';
import { createBot } from './bot/bot.js';
import { config } from './config.js';
import { pool } from './db.js';
import { refreshStatuses } from './services/subscriptions.js';
import { registerAdmin } from './web/admin.js';
import { bootstrapAdmin } from './web/auth.js';
import { registerMiniApp } from './web/miniapp.js';
import { registerPublic } from './web/public.js';

/** Кнопка меню в чате открывает Mini App. Telegram принимает только https-адреса. */
async function setupMiniAppButton(bot: ReturnType<typeof createBot>): Promise<void> {
  const url = `${config.publicUrl}/app`;
  if (!url.startsWith('https://')) {
    console.warn(`[bot] PUBLIC_URL не https (${config.publicUrl}): кнопка Mini App в боте не включена, страница доступна по ${url}`);
    return;
  }
  try {
    await bot.api.setChatMenuButton({ menu_button: { type: 'web_app', text: 'Urban Service', web_app: { url } } });
    console.log(`[bot] кнопка Mini App: ${url}`);
  } catch (e) {
    console.error('[bot] не удалось включить кнопку Mini App', (e as Error).message);
  }
}

async function main(): Promise<void> {
  await pool.query('SELECT 1'); // быстро падаем, если база недоступна
  await bootstrapAdmin();

  const app = Fastify({ logger: { level: 'info' }, trustProxy: true });
  await app.register(formbody);
  await app.register(cookie, { secret: config.sessionSecret });
  app.decorateRequest('user', null);
  registerPublic(app);
  registerMiniApp(app);
  registerAdmin(app);

  let bot: ReturnType<typeof createBot> | null = null;
  if (config.botToken) {
    bot = createBot(config.botToken);
    await bot.init();
    await setupMiniAppButton(bot);
    void bot.start({ onStart: (me) => console.log(`[bot] @${me.username} запущен`) }).catch((e) => console.error('[bot] остановлен', e));
  } else {
    console.warn('[bot] BOT_TOKEN не задан: Telegram-бот не запущен, работают админка и API');
  }

  const tick = () => refreshStatuses().catch((e) => console.error('[refreshStatuses]', e));
  void tick();
  const timer = setInterval(tick, 60_000);

  await app.listen({ port: config.port, host: '0.0.0.0' });
  console.log(`[web] ${config.publicUrl}/admin`);

  const stop = async () => {
    clearInterval(timer);
    await bot?.stop().catch(() => undefined);
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e) => { console.error(e); process.exit(1); });
