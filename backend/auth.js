import { randomBytes, scryptSync, timingSafeEqual, randomUUID } from 'node:crypto';
import { q, STORE_ID } from './db.js';

const SESSION_COOKIE = 'ds_session';
const SESSION_DAYS = 30;

/** Perfis com acesso administrativo completo: administrador e gestor. */
export const MANAGER_ROLES = ['admin', 'gestor'];
export const isManager = (role) => MANAGER_ROLES.includes(role);

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const candidate = scryptSync(String(password), salt, 64);
  const expected = Buffer.from(hash, 'hex');
  if (expected.length !== candidate.length) return false;
  return timingSafeEqual(candidate, expected);
}

export async function createSession(userId) {
  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await q('INSERT INTO sessions (token, user_id, expires_at) VALUES ($1,$2,$3)', [token, userId, expires]);
  return { token, expires };
}

export function sessionCookie(token, expires) {
  // httpOnly impede leitura por JavaScript; sameSite=lax protege contra CSRF simples.
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Expires=${expires.toUTCString()}`;
}

export function clearCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

export async function currentUser(req) {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const { rows } = await q(
    `SELECT u.id, u.name, u.email, u.role, u.active, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token = $1`,
    [token],
  );
  const row = rows[0];
  if (!row) return null;
  if (new Date(row.expires_at) < new Date()) {
    await q('DELETE FROM sessions WHERE token = $1', [token]);
    return null;
  }
  if (!row.active) return null;
  return { id: row.id, name: row.name, email: row.email, role: row.role };
}

export async function requireAuth(req, res, next) {
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: 'Não autenticado' });
    req.user = user;
    return next();
  } catch (err) {
    return next(err);
  }
}

export function requireManager(req, res, next) {
  if (!req.user || !isManager(req.user.role)) {
    return res.status(403).json({ error: 'Ação permitida apenas ao administrador ou gestor' });
  }
  return next();
}

export async function countUsers() {
  const { rows } = await q('SELECT count(*)::int AS n FROM users WHERE store_id = $1', [STORE_ID]);
  return rows[0].n;
}

export async function createUser({ name, email, password, role = 'staff' }) {
  const id = randomUUID();
  await q(
    `INSERT INTO users (id, store_id, name, email, password_hash, role)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [id, STORE_ID, name, String(email).toLowerCase(), hashPassword(password), role],
  );
  return { id, name, email: String(email).toLowerCase(), role };
}

export function newId() {
  return randomUUID();
}
