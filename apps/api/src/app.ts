import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { config } from './config.js';
import { prisma } from './prisma.js';
import { issueSession, readSession, revokeSession } from './auth.js';
import { hashPassword, verifyPassword } from './password.js';
import { z } from 'zod';

export const createApp = () => {
  const app = express();
  app.disable('x-powered-by');
  app.use((request, response, next) => {
    const requestId = request.header('x-request-id') ?? randomUUID();
    response.setHeader('x-request-id', requestId);
    next();
  });
  app.use(pinoHttp());
  app.use(helmet());
  app.use(cors({ origin: config.WEB_ORIGIN, credentials: true, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] }));
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false }));

  app.get('/api/v1/health', (_request, response) => response.json({ status: 'ok', service: 'rally-court-api' }));
  app.get('/api/v1/version', (_request, response) => response.json({ api: '0.1.0', release: '0.1.0' }));

  const loginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 5, standardHeaders: 'draft-8', legacyHeaders: false });
  const loginSchema = z.object({ email: z.string().email().transform(value => value.toLowerCase()), password: z.string().min(8).max(128), rememberMe: z.boolean().default(false) });
  app.post('/api/v1/auth/login', loginLimiter, async (request, response) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Enter a valid email and password.' } });
    const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
    const valid = user?.passwordHash ? await verifyPassword(parsed.data.password, user.passwordHash) : false;
    if (!user || !valid || user.status !== 'ACTIVE') return response.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' } });
    await issueSession(request, response, user.id, parsed.data.rememberMe);
    return response.json({ user: { id: user.id, email: user.email, displayName: user.displayName }, rememberMe: parsed.data.rememberMe });
  });
  const registerSchema = z.object({ displayName: z.string().trim().min(2).max(100), email: z.string().email().transform(value => value.toLowerCase()), password: z.string().min(10).max(128).regex(/[A-Z]/).regex(/[a-z]/).regex(/[0-9]/) });
  app.post('/api/v1/auth/register', loginLimiter, async (request, response) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Use a valid email and a 10+ character password with upper, lower, and numeric characters.' } });
    if (await prisma.user.findUnique({ where: { email: parsed.data.email } })) return response.status(409).json({ error: { code: 'EMAIL_IN_USE', message: 'An account with this email already exists.' } });
    const customerRole = await prisma.role.upsert({ where: { name: 'Customer' }, update: {}, create: { name: 'Customer' } });
    const user = await prisma.user.create({ data: { displayName: parsed.data.displayName, email: parsed.data.email, passwordHash: await hashPassword(parsed.data.password), status: config.NODE_ENV === 'development' ? 'ACTIVE' : 'PENDING_VERIFICATION', emailVerified: config.NODE_ENV === 'development' ? new Date() : null, roles: { create: { roleId: customerRole.id } } } });
    return response.status(201).json({ user: { id: user.id, email: user.email, displayName: user.displayName }, requiresVerification: config.NODE_ENV !== 'development' });
  });
  const forgotSchema = z.object({ email: z.string().email().transform(value => value.toLowerCase()) });
  app.post('/api/v1/auth/forgot-password', loginLimiter, async (request, response) => {
    const parsed = forgotSchema.safeParse(request.body);
    const generic = { message: 'If that email is registered, password-reset instructions will be sent.' };
    if (!parsed.success) return response.json(generic);
    const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
    if (!user) return response.json(generic);
    const token = randomBytes(32).toString('base64url');
    await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 15 * 60_000) } });
    return response.json({ ...generic, ...(config.NODE_ENV === 'development' ? { developmentResetToken: token } : {}) });
  });
  const resetSchema = z.object({ token: z.string().min(32), password: z.string().min(10).max(128).regex(/[A-Z]/).regex(/[a-z]/).regex(/[0-9]/) });
  app.post('/api/v1/auth/reset-password', loginLimiter, async (request, response) => {
    const parsed = resetSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'The reset request is invalid.' } });
    const tokenHash = createHash('sha256').update(parsed.data.token).digest('hex');
    const reset = await prisma.passwordResetToken.findFirst({ where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } } });
    if (!reset) return response.status(400).json({ error: { code: 'INVALID_TOKEN', message: 'This reset link is invalid or expired.' } });
    await prisma.$transaction([prisma.user.update({ where: { id: reset.userId }, data: { passwordHash: await hashPassword(parsed.data.password) } }), prisma.passwordResetToken.update({ where: { id: reset.id }, data: { usedAt: new Date() } }), prisma.session.updateMany({ where: { userId: reset.userId, revokedAt: null }, data: { revokedAt: new Date() } })]);
    return response.json({ message: 'Password updated. You can now sign in.' });
  });
  app.get('/api/v1/auth/me', async (request, response) => {
    const session = await readSession(request);
    if (!session) return response.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in required.' } });
    return response.json({ user: { id: session.user.id, email: session.user.email, displayName: session.user.displayName, roles: session.user.roles.map(item => item.role.name) }, rememberMe: session.rememberMe });
  });
  app.post('/api/v1/auth/logout', async (request, response) => { await revokeSession(request, response); return response.status(204).send(); });

  app.use((_request, response) => response.status(404).json({ error: { code: 'NOT_FOUND', message: 'Resource not found.' } }));
  const onError: ErrorRequestHandler = (error, request, response, _next) => {
    request.log.error({ error }, 'Unhandled request error');
    response.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' } });
  };
  app.use(onError);
  return app;
};

