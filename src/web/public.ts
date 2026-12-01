import type { FastifyInstance } from 'fastify';
import { AppError } from '../lib/errors.js';
import { isLocationLinkValid, useLocationLink } from '../services/requests.js';

const PAGE = (state: 'ok' | 'bad') => `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Urban Service</title>
<style>body{font:17px/1.4 system-ui,sans-serif;margin:0;padding:24px;background:#f4f5f7;color:#1c2330;text-align:center}
.box{max-width:420px;margin:8vh auto;background:#fff;border-radius:14px;padding:28px 20px}
button{font:inherit;font-size:19px;padding:16px 22px;border:0;border-radius:10px;background:#2b6cf6;color:#fff;width:100%}
button[disabled]{opacity:.6}small{color:#667;display:block;margin-top:14px}#msg{margin-top:16px;font-weight:600}</style></head><body><div class="box">
<h2>Urban Service</h2>${state === 'bad'
    ? '<p>Ссылка недействительна или уже использована.<br>Havola yaroqsiz yoki allaqachon ishlatilgan.</p>'
    : `<p>Нажмите кнопку, чтобы отправить диспетчеру, где вы находитесь.<br>
Dispetcherga qayerdaligingizni yuborish uchun tugmani bosing.</p>
<button id="b">📍 Отправить геолокацию / Yuborish</button><div id="msg"></div>
<small>Разрешите доступ к геолокации в браузере.<br>Brauzerda geolokatsiyaga ruxsat bering.</small>
<script>
const b=document.getElementById('b'),m=document.getElementById('msg');
b.onclick=()=>{b.disabled=true;m.textContent='...';
navigator.geolocation.getCurrentPosition(async p=>{
 try{const r=await fetch(location.pathname,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({lat:p.coords.latitude,lng:p.coords.longitude})});
 if(r.ok){m.textContent='✅ Готово, помощь уже в пути / Tayyor, yordam yo‘lda';b.style.display='none';}
 else{m.textContent='❌ Ссылка недействительна / Havola yaroqsiz';}}catch(e){m.textContent='❌ Ошибка сети / Tarmoq xatosi';b.disabled=false;}
},()=>{m.textContent='❌ Нет доступа к геолокации / Geolokatsiyaga ruxsat yo‘q';b.disabled=false;},{enableHighAccuracy:true,timeout:20000});};
</script>`}</div></body></html>`;

export function registerPublic(app: FastifyInstance): void {
  app.get('/healthz', async () => ({ ok: true }));
  app.get('/', async (_req, reply) => reply.redirect('/admin'));

  app.get<{ Params: { token: string } }>('/loc/:token', async (req, reply) => {
    const ok = /^[0-9a-f]{32}$/.test(req.params.token) && await isLocationLinkValid(req.params.token);
    return reply.type('text/html').send(PAGE(ok ? 'ok' : 'bad'));
  });
  app.post<{ Params: { token: string }; Body: { lat?: number; lng?: number } }>('/loc/:token', async (req, reply) => {
    const { lat, lng } = req.body ?? {};
    if (typeof lat !== 'number' || typeof lng !== 'number') return reply.code(400).send({ ok: false });
    try {
      await useLocationLink(req.params.token, lat, lng);
      return { ok: true };
    } catch (e) {
      if (e instanceof AppError) return reply.code(410).send({ ok: false });
      throw e;
    }
  });
}
