import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { prisma } from './prisma.js';
import { config } from './config.js';

const COOKIE = 'rc_session';
const EIGHT_HOURS = 8 * 60 * 60 * 1000;
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const cookies = (request: Request) => Object.fromEntries((request.headers.cookie ?? '').split(';').map(value => value.trim().split('=').map(decodeURIComponent)).filter(pair => pair.length === 2));

export async function issueSession(request: Request, response: Response, userId: string, rememberMe: boolean) {
  const token = randomBytes(32).toString('base64url');
  const duration = rememberMe ? THIRTY_DAYS : EIGHT_HOURS;
  await prisma.session.create({ data: { userId, tokenHash: digest(token), rememberMe, expiresAt: new Date(Date.now() + duration), userAgent: request.get('user-agent')?.slice(0, 500), ipAddress: request.ip } });
  const attributes = [`${COOKIE}=${encodeURIComponent(token)}`, 'HttpOnly', 'SameSite=Lax', 'Path=/', `Max-Age=${Math.floor(duration / 1000)}`];
  if (config.NODE_ENV === 'production') attributes.push('Secure');
  response.setHeader('Set-Cookie', attributes.join('; '));
}

export async function readSession(request: Request) {
  const token = cookies(request)[COOKIE];
  if (!token) return null;
  return prisma.session.findFirst({ where: { tokenHash: digest(token), revokedAt: null, expiresAt: { gt: new Date() }, user: { status: 'ACTIVE' } }, include: { user: { include: { profile: true, roles: { include: { role: true } } } } } });
}

export async function revokeSession(request: Request, response: Response) {
  const token = cookies(request)[COOKIE];
  if (token) await prisma.session.updateMany({ where: { tokenHash: digest(token), revokedAt: null }, data: { revokedAt: new Date() } });
  response.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${config.NODE_ENV === 'production' ? '; Secure' : ''}`);
}
