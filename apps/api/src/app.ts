import cors from 'cors';
import express, { type ErrorRequestHandler, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { config } from './config.js';
import { prisma } from './prisma.js';
import { issueSession, readSession, revokeSession } from './auth.js';
import { hashPassword, verifyPassword } from './password.js';
import { sendVerificationCode } from './email.js';
import { createPayMongoCheckout, createPayPalCheckout, createStripeCheckout, verifyHostedPayment } from './payments.js';
import { renderSaleReceipt } from './receipt.js';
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
  const registerSchema = z.object({ displayName: z.string().trim().min(2).max(100), email: z.string().email().transform(value => value.toLowerCase()), password: z.string().min(10).max(128).regex(/[A-Z]/).regex(/[a-z]/).regex(/[0-9]/), confirmPassword: z.string() }).refine(value => value.password === value.confirmPassword, { message: 'Passwords do not match.' });
  app.post('/api/v1/auth/register', loginLimiter, async (request, response) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Use a valid email and a 10+ character password with upper, lower, and numeric characters.' } });
    if (await prisma.user.findUnique({ where: { email: parsed.data.email } })) return response.status(409).json({ error: { code: 'EMAIL_IN_USE', message: 'An account with this email already exists.' } });
    const customerRole = await prisma.role.upsert({ where: { name: 'Customer' }, update: {}, create: { name: 'Customer' } });
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const user = await prisma.$transaction(async tx => {
      const created = await tx.user.create({ data: { displayName: parsed.data.displayName, email: parsed.data.email, passwordHash: await hashPassword(parsed.data.password), status: 'PENDING_VERIFICATION', profile: { create: { preferredSports: [] } }, roles: { create: { roleId: customerRole.id } } } });
      await tx.emailVerificationCode.create({ data: { userId: created.id, codeHash: createHash('sha256').update(code).digest('hex'), expiresAt: new Date(Date.now() + 15 * 60_000) } });
      return created;
    });
    const emailSent = await sendVerificationCode(user.email, user.displayName, code).catch(error => { request.log.error({ error }, 'Verification email delivery failed'); return false; });
    return response.status(201).json({ user: { id: user.id, email: user.email, displayName: user.displayName }, requiresVerification: true, emailSent, ...(config.NODE_ENV === 'development' && !emailSent ? { developmentVerificationCode: code } : {}) });
  });
  const verificationSchema = z.object({ email: z.string().email().transform(value => value.toLowerCase()), code: z.string().regex(/^\d{6}$/) });
  app.post('/api/v1/auth/verify-email', loginLimiter, async (request, response) => {
    const parsed = verificationSchema.safeParse(request.body); if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_CODE', message: 'Enter the six-digit verification code.' } });
    const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
    if (!user) return response.status(400).json({ error: { code: 'INVALID_CODE', message: 'The verification code is invalid or expired.' } });
    const verification = await prisma.emailVerificationCode.findFirst({ where: { userId: user.id, usedAt: null, expiresAt: { gt: new Date() }, attempts: { lt: 5 } }, orderBy: { createdAt: 'desc' } });
    if (!verification || verification.codeHash !== createHash('sha256').update(parsed.data.code).digest('hex')) { if (verification) await prisma.emailVerificationCode.update({ where: { id: verification.id }, data: { attempts: { increment: 1 } } }); return response.status(400).json({ error: { code: 'INVALID_CODE', message: 'The verification code is invalid or expired.' } }); }
    await prisma.$transaction([prisma.emailVerificationCode.update({ where: { id: verification.id }, data: { usedAt: new Date() } }), prisma.user.update({ where: { id: user.id }, data: { status: 'ACTIVE', emailVerified: new Date() } })]);
    return response.json({ message: 'Email verified. You can now sign in.' });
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
    return response.json({ user: { id: session.user.id, email: session.user.email, displayName: session.user.displayName, roles: session.user.roles.map(item => item.role.name), profile: session.user.profile }, rememberMe: session.rememberMe });
  });
  app.post('/api/v1/auth/logout', async (request, response) => { await revokeSession(request, response); return response.status(204).send(); });

  const requireUser = async (request: Request, response: Response) => {
    const session = await readSession(request);
    if (!session) response.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in required.' } });
    return session;
  };
  const profileSchema = z.object({ displayName: z.string().trim().min(2).max(100), phone: z.string().trim().max(30).optional().default(''), address: z.string().trim().max(250).optional().default(''), bio: z.string().trim().max(500).optional().default(''), birthDate: z.union([z.string().date(), z.literal('')]).optional().default(''), avatarUrl: z.union([z.string().url(), z.string().regex(/^data:image\/(png|jpeg|webp);base64,/), z.literal('')]).optional().default('') });
  app.patch('/api/v1/profile', async (request, response) => {
    const session = await requireUser(request, response); if (!session) return; const parsed = profileSchema.safeParse(request.body); if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_PROFILE', message: 'Review the profile information and image.' } });
    const user = await prisma.user.update({ where: { id: session.user.id }, data: { displayName: parsed.data.displayName, profile: { upsert: { create: { phone: parsed.data.phone, address: parsed.data.address, bio: parsed.data.bio, birthDate: parsed.data.birthDate ? new Date(parsed.data.birthDate) : null, avatarUrl: parsed.data.avatarUrl, preferredSports: [] }, update: { phone: parsed.data.phone, address: parsed.data.address, bio: parsed.data.bio, birthDate: parsed.data.birthDate ? new Date(parsed.data.birthDate) : null, avatarUrl: parsed.data.avatarUrl } } } }, include: { profile: true, roles: { include: { role: true } } } });
    return response.json({ data: { id: user.id, name: user.displayName, email: user.email, role: user.roles[0]?.role.name ?? 'Customer', status: user.status, phone: user.profile?.phone ?? '', address: user.profile?.address ?? '', bio: user.profile?.bio ?? '', birthDate: user.profile?.birthDate, avatarUrl: user.profile?.avatarUrl ?? '' } });
  });
  const money = z.coerce.number().finite().nonnegative().transform(value => Math.round(value * 100));

  app.get('/api/v1/customers', async (request, response) => {
    if (!await requireUser(request, response)) return;
    const customers = await prisma.user.findMany({ where: { profile: { isNot: null } }, include: { profile: true, reservations: true, sales: true }, orderBy: { createdAt: 'desc' } });
    return response.json({ data: customers.map(customer => ({ id: customer.id, name: customer.displayName, email: customer.email, phone: customer.profile?.phone ?? '', classification: customer.profile?.classification ?? 'NEW', reservations: customer.reservations.length, totalSpentMinor: customer.sales.reduce((sum, sale) => sum + sale.totalMinor, 0), status: customer.status })) });
  });
  const customerSchema = z.object({ name: z.string().trim().min(2).max(100), email: z.string().email().transform(value => value.toLowerCase()), phone: z.string().trim().max(30).optional().default('') });
  app.post('/api/v1/customers', async (request, response) => {
    const session = await requireUser(request, response); if (!session) return;
    const parsed = customerSchema.safeParse(request.body); if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_CUSTOMER', message: 'Enter a valid name and email.' } });
    if (await prisma.user.findUnique({ where: { email: parsed.data.email } })) return response.status(409).json({ error: { code: 'EMAIL_IN_USE', message: 'That email is already registered.' } });
    const role = await prisma.role.upsert({ where: { name: 'Customer' }, update: {}, create: { name: 'Customer' } });
    const customer = await prisma.$transaction(async tx => {
      const created = await tx.user.create({ data: { displayName: parsed.data.name, email: parsed.data.email, status: 'ACTIVE', emailVerified: new Date(), profile: { create: { phone: parsed.data.phone, preferredSports: [] } }, roles: { create: { roleId: role.id } } } });
      await tx.auditLog.create({ data: { actorId: session.user.id, action: 'CUSTOMER_CREATED', entityType: 'User', entityId: created.id } }); return created;
    });
    return response.status(201).json({ data: customer });
  });

  app.get('/api/v1/users', async (request, response) => {
    if (!await requireUser(request, response)) return;
    const users = await prisma.user.findMany({ include: { profile: true, roles: { include: { role: true } }, reservations: true, sales: true }, orderBy: { createdAt: 'desc' } });
    return response.json({ data: users.map(user => ({ id: user.id, name: user.displayName, email: user.email, phone: user.profile?.phone ?? '', classification: user.profile?.classification ?? 'STAFF', role: user.roles[0]?.role.name ?? 'Customer', status: user.status, reservations: user.reservations.length, totalSpentMinor: user.sales.reduce((sum, sale) => sum + sale.totalMinor, 0), joinedAt: user.createdAt })) });
  });
  const inviteSchema = z.object({ name: z.string().trim().min(2), email: z.string().email().transform(value => value.toLowerCase()), role: z.string().trim().min(2) });
  app.post('/api/v1/users/invitations', async (request, response) => {
    const session = await requireUser(request, response); if (!session) return;
    const parsed = inviteSchema.safeParse(request.body); if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_INVITATION', message: 'Enter a valid name, email, and role.' } });
    if (await prisma.user.findUnique({ where: { email: parsed.data.email } })) return response.status(409).json({ error: { code: 'EMAIL_IN_USE', message: 'That email is already registered.' } });
    const role = await prisma.role.upsert({ where: { name: parsed.data.role }, update: {}, create: { name: parsed.data.role } });
    const user = await prisma.$transaction(async tx => { const created = await tx.user.create({ data: { displayName: parsed.data.name, email: parsed.data.email, status: 'PENDING_VERIFICATION', roles: { create: { roleId: role.id } } } }); await tx.auditLog.create({ data: { actorId: session.user.id, action: 'USER_INVITED', entityType: 'User', entityId: created.id, metadata: { role: role.name } } }); return created; });
    return response.status(201).json({ data: user, message: 'Invitation created. Email delivery will be enabled with Brevo configuration.' });
  });

  app.get('/api/v1/courts', async (request, response) => { if (!await requireUser(request, response)) return; return response.json({ data: await prisma.court.findMany({ orderBy: { name: 'asc' } }) }); });
  const courtSchema = z.object({ name: z.string().trim().min(2), type: z.enum(['PICKLEBALL','BADMINTON','TENNIS','BASKETBALL']), hourlyRate: money, status: z.enum(['AVAILABLE','MAINTENANCE','INACTIVE']).default('AVAILABLE') });
  app.post('/api/v1/courts', async (request, response) => {
    const session = await requireUser(request, response); if (!session) return;
    const parsed = courtSchema.safeParse(request.body); if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_COURT', message: 'Enter a valid court name, type, and hourly rate.' } });
    const court = await prisma.$transaction(async tx => { const created = await tx.court.create({ data: { name: parsed.data.name, type: parsed.data.type, baseRateMinor: parsed.data.hourlyRate, status: parsed.data.status, amenities: [] } }); await tx.auditLog.create({ data: { actorId: session.user.id, action: 'COURT_CREATED', entityType: 'Court', entityId: created.id } }); return created; });
    return response.status(201).json({ data: court });
  });

  app.get('/api/v1/products', async (request, response) => { if (!await requireUser(request, response)) return; return response.json({ data: await prisma.product.findMany({ orderBy: { createdAt: 'desc' } }) }); });
  const productSchema = z.object({ name: z.string().trim().min(2), category: z.string().trim().min(2), sku: z.string().trim().min(2).transform(value => value.toUpperCase()), price: money, stock: z.coerce.number().int().nonnegative().default(0) });
  app.post('/api/v1/products', async (request, response) => {
    const session = await requireUser(request, response); if (!session) return;
    const parsed = productSchema.safeParse(request.body); if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_PRODUCT', message: 'Enter valid product details.' } });
    try { const product = await prisma.$transaction(async tx => { const created = await tx.product.create({ data: { name: parsed.data.name, category: parsed.data.category, sku: parsed.data.sku, priceMinor: parsed.data.price, stockQuantity: parsed.data.stock } }); await tx.auditLog.create({ data: { actorId: session.user.id, action: 'PRODUCT_CREATED', entityType: 'Product', entityId: created.id } }); return created; }); return response.status(201).json({ data: product }); } catch { return response.status(409).json({ error: { code: 'SKU_IN_USE', message: 'That SKU already exists.' } }); }
  });

  app.get('/api/v1/reservations', async (request, response) => { if (!await requireUser(request, response)) return; const data = await prisma.reservation.findMany({ include: { user: true, court: true }, orderBy: { startsAt: 'desc' } }); return response.json({ data }); });
  const reservationSchema = z.object({ customerEmail: z.string().email().transform(value => value.toLowerCase()), courtName: z.string().trim().min(2), startsAt: z.coerce.date(), endsAt: z.coerce.date() }).refine(value => value.endsAt > value.startsAt, { message: 'End time must be after start time.' });
  app.post('/api/v1/reservations', async (request, response) => {
    const session = await requireUser(request, response); if (!session) return;
    const parsed = reservationSchema.safeParse(request.body); if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_RESERVATION', message: 'Enter a valid customer, court, start, and end time.' } });
    const customer = await prisma.user.findUnique({ where: { email: parsed.data.customerEmail } }); const court = await prisma.court.findFirst({ where: { name: { equals: parsed.data.courtName, mode: 'insensitive' }, status: 'AVAILABLE' } });
    if (!customer || !court) return response.status(404).json({ error: { code: 'CUSTOMER_OR_COURT_NOT_FOUND', message: 'Customer email or available court was not found.' } });
    try { const reservation = await prisma.$transaction(async tx => { const conflict = await tx.reservation.findFirst({ where: { courtId: court.id, status: { notIn: ['CANCELLED','REFUNDED','FAILED','EXPIRED'] }, startsAt: { lt: parsed.data.endsAt }, endsAt: { gt: parsed.data.startsAt } } }); if (conflict) throw new Error('OVERLAP'); const minutes = Math.ceil((parsed.data.endsAt.getTime() - parsed.data.startsAt.getTime()) / 60000); const totalMinor = Math.ceil(minutes * court.baseRateMinor / 60); const created = await tx.reservation.create({ data: { reference: `RC-${Date.now()}-${randomBytes(2).toString('hex').toUpperCase()}`, userId: customer.id, courtId: court.id, startsAt: parsed.data.startsAt, endsAt: parsed.data.endsAt, status: 'CONFIRMED', subtotalMinor: totalMinor, totalMinor } }); await tx.auditLog.create({ data: { actorId: session.user.id, action: 'RESERVATION_CREATED', entityType: 'Reservation', entityId: created.id } }); return created; }, { isolationLevel: 'Serializable' }); return response.status(201).json({ data: reservation }); } catch (error) { return response.status(409).json({ error: { code: 'COURT_UNAVAILABLE', message: error instanceof Error && error.message === 'OVERLAP' ? 'That court is already reserved during this time.' : 'The reservation could not be saved. Please retry.' } }); }
  });

  app.get('/api/v1/sales', async (request, response) => { if (!await requireUser(request, response)) return; const data = await prisma.sale.findMany({ include: { items: { include: { product: true } }, customer: true }, orderBy: { createdAt: 'desc' } }); return response.json({ data }); });
  app.post('/api/v1/sales/:saleId/demo-payment', async (request,response)=>{
    const session=await requireUser(request,response);if(!session)return;if(config.PAYMENT_MODE!=='demo')return response.status(404).json({error:{code:'NOT_FOUND',message:'Resource not found.'}});
    const saleId=String(request.params.saleId??'');const payment=await prisma.payment.findFirst({where:{saleId,status:'PENDING'},orderBy:{createdAt:'desc'}});if(!payment)return response.status(409).json({error:{code:'PAYMENT_NOT_PENDING',message:'This demo payment is no longer pending.'}});
    const completed=await prisma.$transaction(async tx=>{await tx.payment.update({where:{id:payment.id},data:{status:'SUCCEEDED',providerReference:payment.providerReference??`DEMO-${Date.now()}`}});const sale=await tx.sale.update({where:{id:saleId},data:{status:'COMPLETED'}});await tx.auditLog.create({data:{actorId:session.user.id,action:'DEMO_PAYMENT_COMPLETED',entityType:'Sale',entityId:saleId,metadata:{provider:payment.provider}}});return sale;});
    return response.json({data:completed,payment:{status:'SUCCEEDED'},receiptUrl:`/api/v1/sales/${encodeURIComponent(saleId)}/receipt`});
  });
  app.get('/api/v1/sales/:saleId/receipt',async(request,response)=>{if(!await requireUser(request,response))return;const saleId=String(request.params.saleId??'');const sale=await prisma.sale.findUnique({where:{id:saleId},include:{items:{include:{product:true}},payments:true}});if(!sale)return response.status(404).send('Receipt not found.');if(sale.status!=='COMPLETED')return response.status(409).send('A receipt is available after successful payment.');response.type('html').send(renderSaleReceipt(sale));});
  app.post('/api/v1/sales/:saleId/verify-payment', async (request,response)=>{
    const session=await requireUser(request,response);if(!session)return;
    const saleId=String(request.params.saleId??'');if(!saleId)return response.status(400).json({error:{code:'SALE_REQUIRED',message:'Sale ID is required.'}});
    const sale=await prisma.sale.findUnique({where:{id:saleId},include:{payments:true}});if(!sale)return response.status(404).json({error:{code:'SALE_NOT_FOUND',message:'Sale not found.'}});
    if(sale.status==='COMPLETED')return response.json({data:sale,payment:{status:'SUCCEEDED'}});
    const payment=sale.payments.at(-1);if(!payment?.providerReference)return response.status(409).json({error:{code:'PAYMENT_NOT_VERIFIABLE',message:'This payment requires manual confirmation.'}});
    const verification=await verifyHostedPayment(payment.provider,payment.providerReference);if(!verification.paid)return response.status(202).json({data:sale,payment:{status:'PENDING',providerStatus:verification.providerStatus}});
    const updated=await prisma.$transaction(async tx=>{await tx.payment.update({where:{id:payment.id},data:{status:'SUCCEEDED',metadata:{providerStatus:verification.providerStatus}}});const completed=await tx.sale.update({where:{id:sale.id},data:{status:'COMPLETED'}});await tx.auditLog.create({data:{actorId:session.user.id,action:'PAYMENT_VERIFIED',entityType:'Sale',entityId:sale.id,metadata:{provider:payment.provider}}});return completed;});
    return response.json({data:updated,payment:{status:'SUCCEEDED'}});
  });
  const saleSchema = z.object({
    customerEmail: z.union([z.string().email(), z.literal('')]).default(''),
    items: z.array(z.object({ productId: z.string().min(1), quantity: z.coerce.number().int().positive().max(999) })).min(1).max(50),
    paymentMethod: z.enum(['Cash', 'GCash', 'Stripe', 'Card', 'PayPal', 'Bank Transfer'])
  });
  app.post('/api/v1/sales', async (request, response) => {
    const session = await requireUser(request, response); if (!session) return; const parsed = saleSchema.safeParse(request.body); if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_SALE', message: 'Add at least one valid product and payment method.' } });
    const customer = parsed.data.customerEmail ? await prisma.user.findUnique({ where: { email: parsed.data.customerEmail.toLowerCase() } }) : null;
    try {
      const sale = await prisma.$transaction(async tx => {
        const quantities = new Map<string, number>();
        for (const item of parsed.data.items) quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
        const requestedItems = [...quantities].map(([productId, quantity]) => ({ productId, quantity }));
        const products = await tx.product.findMany({ where: { id: { in: requestedItems.map(item => item.productId) }, status: 'ACTIVE' } });
        if (products.length !== requestedItems.length) throw new Error('PRODUCT_NOT_FOUND');
        const productById = new Map(products.map(product => [product.id, product]));
        for (const item of requestedItems) {
          const updated = await tx.product.updateMany({ where: { id: item.productId, stockQuantity: { gte: item.quantity } }, data: { stockQuantity: { decrement: item.quantity } } });
          if (!updated.count) throw new Error('INSUFFICIENT_STOCK');
        }
        const lines = requestedItems.map(item => { const product = productById.get(item.productId)!; return { productId: product.id, quantity: item.quantity, unitPriceMinor: product.priceMinor, lineTotalMinor: product.priceMinor * item.quantity }; });
        const totalMinor = lines.reduce((sum, line) => sum + line.lineTotalMinor, 0);
        const isCash = parsed.data.paymentMethod === 'Cash';
        const created = await tx.sale.create({ data: { invoiceNumber: `INV-${Date.now()}`, customerId: customer?.id, customerName: customer?.displayName, paymentMethod: parsed.data.paymentMethod, totalMinor, status: isCash ? 'COMPLETED' : 'PENDING_PAYMENT', items: { create: lines } } });
        await tx.auditLog.create({ data: { actorId: session.user.id, action: isCash ? 'SALE_COMPLETED' : 'SALE_AWAITING_PAYMENT', entityType: 'Sale', entityId: created.id, metadata: { totalMinor, itemCount: lines.length, paymentMethod: parsed.data.paymentMethod } } });
        return created;
      }, { isolationLevel: 'Serializable' });
      if (parsed.data.paymentMethod === 'Cash') return response.status(201).json({ data: sale, receiptUrl: `/api/v1/sales/${encodeURIComponent(sale.id)}/receipt` });
      if (config.PAYMENT_MODE === 'demo') {
        const reference=`DEMO-${parsed.data.paymentMethod.replace(/\W/g,'').toUpperCase()}-${Date.now()}`;
        await prisma.payment.create({data:{saleId:sale.id,provider:`DEMO_${parsed.data.paymentMethod.toUpperCase().replace(/\W/g,'_')}`,providerReference:reference,idempotencyKey:`sale:${sale.id}:demo`,amountMinor:sale.totalMinor,status:'PENDING',metadata:{invoiceNumber:sale.invoiceNumber,demo:true}}});
        return response.status(201).json({data:sale,payment:{status:'PENDING',demo:true,saleId:sale.id,provider:parsed.data.paymentMethod,reference,amountMinor:sale.totalMinor}});
      }
      if (parsed.data.paymentMethod === 'Bank Transfer') {
        await prisma.payment.create({ data: { saleId: sale.id, provider: 'BANK_TRANSFER', idempotencyKey: `sale:${sale.id}:bank`, amountMinor: sale.totalMinor, status: 'PENDING', metadata: { invoiceNumber: sale.invoiceNumber } } });
        return response.status(201).json({ data: sale, payment: { status: 'PENDING', reference: sale.invoiceNumber, instructions: config.BANK_TRANSFER_INSTRUCTIONS } });
      }
      try {
        const checkoutInput = { saleId: sale.id, invoiceNumber: sale.invoiceNumber, amountMinor: sale.totalMinor, customerEmail: customer?.email, description: `Rally Court sale ${sale.invoiceNumber}` };
        const checkout = parsed.data.paymentMethod === 'GCash' ? await createPayMongoCheckout(checkoutInput) : parsed.data.paymentMethod === 'PayPal' ? await createPayPalCheckout(checkoutInput) : await createStripeCheckout(checkoutInput);
        await prisma.payment.create({ data: { saleId: sale.id, provider: checkout.provider, providerReference: checkout.providerReference, idempotencyKey: `sale:${sale.id}:${checkout.provider}`, amountMinor: sale.totalMinor, status: 'PENDING', metadata: { invoiceNumber: sale.invoiceNumber } } });
        return response.status(201).json({ data: sale, payment: { status: 'PENDING', checkoutUrl: checkout.checkoutUrl, provider: checkout.provider } });
      } catch (providerError) {
        await prisma.$transaction(async tx => {
          const lines = await tx.saleItem.findMany({ where: { saleId: sale.id } });
          for (const line of lines) await tx.product.update({ where: { id: line.productId }, data: { stockQuantity: { increment: line.quantity } } });
          await tx.sale.update({ where: { id: sale.id }, data: { status: 'PAYMENT_FAILED' } });
          await tx.auditLog.create({ data: { actorId: session.user.id, action: 'PAYMENT_INITIALIZATION_FAILED', entityType: 'Sale', entityId: sale.id } });
        });
        return response.status(503).json({ error: { code: 'PAYMENT_PROVIDER_UNAVAILABLE', message: providerError instanceof Error ? providerError.message : 'Unable to initialize payment.' } });
      }
    } catch (error) {
      const message = error instanceof Error && error.message === 'INSUFFICIENT_STOCK' ? 'There is not enough stock for one or more products.' : 'One or more selected products were not found.';
      return response.status(409).json({ error: { code: 'SALE_REJECTED', message } });
    }
  });

  app.use((_request, response) => response.status(404).json({ error: { code: 'NOT_FOUND', message: 'Resource not found.' } }));
  const onError: ErrorRequestHandler = (error, request, response, _next) => {
    request.log.error({ error }, 'Unhandled request error');
    response.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' } });
  };
  app.use(onError);
  return app;
};
