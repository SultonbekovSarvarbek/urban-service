import '@fastify/cookie';
import bcrypt from 'bcryptjs';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { pool } from '../db.js';
import { can, type Area, type User } from './layout.js';

declare module 'fastify' { interface FastifyRequest { user: User | null } }

export async function bootstrapAdmin(): Promise<void> {
  if (!config.adminLogin || !config.adminPassword) {
    const n = (await pool.query('SELECT count(*)::int AS n FROM staff')).rows[0].n;
    if (!n) console.warn('[auth] нет сотрудников и не заданы ADMIN_LOGIN/ADMIN_PASSWORD: войти в админку нельзя');
    return;
  }
  const hash = await bcrypt.hash(config.adminPassword, 10);
  await pool.query(
    `INSERT INTO staff (login, password_hash, full_name, role) VALUES ($1, $2, 'Администратор', 'admin')
     ON CONFLICT (login) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'admin', is_active = true`,
    [config.adminLogin, hash]);
}

export async function checkLogin(login: string, password: string): Promise<User | null> {
  const r = (await pool.query('SELECT * FROM staff WHERE login = $1 AND is_active', [login])).rows[0];
  if (!r || !(await bcrypt.compare(password, r.password_hash))) return null;
  return { id: r.id, login: r.login, full_name: r.full_name, role: r.role };
}

export async function loadUser(req: FastifyRequest): Promise<void> {
  req.user = null;
  const raw = req.cookies.sid;
  if (!raw) return;
  const v = req.unsignCookie(raw);
  if (!v.valid || !v.value) return;
  const r = (await pool.query('SELECT id, login, full_name, role FROM staff WHERE id = $1 AND is_active', [Number(v.value)])).rows[0];
  req.user = r ?? null;
}

export const hashPassword = (p: string): Promise<string> => bcrypt.hash(p, 10);

/** Возвращает true, если доступ запрещён и ответ уже отправлен. */
export function deny(req: FastifyRequest, reply: FastifyReply, area: Area | null): boolean {
  if (!req.user) { void reply.redirect('/admin/login'); return true; }
  if (area && !can(req.user.role, area)) { void reply.code(403).type('text/html').send('Нет доступа'); return true; }
  return false;
}
