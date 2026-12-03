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
import { sendReservationConfirmation, sendUserInvitation, sendVerificationCode } from './email.js';
import { reportCatalog, runReport } from './reports.js';
import { createPayMongoCheckout, createPayPalCheckout, createStripeCheckout, verifyHostedPayment } from './payments.js';
import { renderSaleReceipt } from './receipt.js';
import { renderReservationReceipt } from './reservation-receipt.js';
import { z } from 'zod';

type NagerHoliday={date:string;name:string;countryCode:string;localName?:string;global?:boolean;nationalHoliday?:boolean;subdivisionCodes?:string[]|null;types?:string[];holidayTypes?:string[]};
const validTimezone=(value:string)=>{try{new Intl.DateTimeFormat('en',{timeZone:value}).format();return true;}catch{return false;}};
const dateKeyInTimezone=(date:Date,timeZone:string)=>{const parts=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);const value=(type:string)=>parts.find(item=>item.type===type)?.value??'';return `${value('year')}-${value('month')}-${value('day')}`;};
const syncHolidays=async(countryCode:string,subdivisionCode:string|undefined,years:number[])=>{let imported=0;for(const year of years){const response=await fetch(`https://nagerholidays.com/api/v4/Holidays/${encodeURIComponent(countryCode)}/${year}`,{headers:{accept:'application/json'}});if(!response.ok)throw new Error(`Holiday provider returned ${response.status} for ${countryCode} ${year}.`);const source=await response.json() as NagerHoliday[];const applicable=source.filter(item=>(item.nationalHoliday??item.global??!item.subdivisionCodes?.length)||Boolean(subdivisionCode&&item.subdivisionCodes?.includes(subdivisionCode)));await prisma.holiday.updateMany({where:{countryCode,date:{gte:new Date(`${year}-01-01T00:00:00.000Z`),lt:new Date(`${year+1}-01-01T00:00:00.000Z`)},source:'NAGER_DATE'},data:{active:false}});for(const item of applicable){const national=item.nationalHoliday??item.global??!item.subdivisionCodes?.length;const subdivision=national?undefined:subdivisionCode;const externalKey=`${countryCode}:${subdivision??'GLOBAL'}:${item.date}:${item.name}`;const localName=item.localName?.trim()||item.name;const holidayTypes=item.holidayTypes??item.types??['Public'];const existing=await prisma.holiday.findUnique({where:{externalKey}});await prisma.holiday.upsert({where:{externalKey},update:{date:new Date(`${item.date}T00:00:00.000Z`),localName,name:item.name,global:national,subdivisionCode:subdivision,holidayTypes,active:true,...(!existing?.adminManaged?{classification:'PUBLIC_HOLIDAY',closed:false}: {})},create:{externalKey,countryCode,subdivisionCode:subdivision,date:new Date(`${item.date}T00:00:00.000Z`),localName,name:item.name,global:national,holidayTypes,classification:'PUBLIC_HOLIDAY',active:true,closed:false,adminManaged:false}});imported++;}}return imported;};
const normalizeUnmanagedHolidays=()=>prisma.holiday.updateMany({where:{source:'NAGER_DATE',adminManaged:false,closed:true},data:{classification:'PUBLIC_HOLIDAY',closed:false}});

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
  app.get('/api/v1/auth/invitations/:token',async(request,response)=>{const tokenHash=createHash('sha256').update(request.params.token).digest('hex');const invitation=await prisma.userInvitation.findFirst({where:{tokenHash,acceptedAt:null,expiresAt:{gt:new Date()}}});if(!invitation)return response.status(404).json({error:{code:'INVALID_INVITATION',message:'This invitation is invalid or expired.'}});return response.json({data:{name:invitation.displayName,email:invitation.email,role:invitation.roleName,expiresAt:invitation.expiresAt}});});
  const registerSchema = z.object({ displayName: z.string().trim().min(2).max(100), email: z.string().email().transform(value => value.toLowerCase()), password: z.string().min(10).max(128).regex(/[A-Z]/).regex(/[a-z]/).regex(/[0-9]/), confirmPassword: z.string(),inviteToken:z.string().optional().default('') }).refine(value => value.password === value.confirmPassword, { message: 'Passwords do not match.' });
  app.post('/api/v1/auth/register', loginLimiter, async (request, response) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Use a valid email and a 10+ character password with upper, lower, and numeric characters.' } });
    if (await prisma.user.findUnique({ where: { email: parsed.data.email } })) return response.status(409).json({ error: { code: 'EMAIL_IN_USE', message: 'An account with this email already exists.' } });
    const invitation=parsed.data.inviteToken?await prisma.userInvitation.findFirst({where:{tokenHash:createHash('sha256').update(parsed.data.inviteToken).digest('hex'),acceptedAt:null,expiresAt:{gt:new Date()}}}):null;
    if(parsed.data.inviteToken&&(!invitation||invitation.email!==parsed.data.email))return response.status(400).json({error:{code:'INVALID_INVITATION',message:'This invitation does not match the email address or has expired.'}});
    const assignedRole = await prisma.role.upsert({ where: { name: invitation?.roleName??'Customer' }, update: {}, create: { name: invitation?.roleName??'Customer' } });
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const user = await prisma.$transaction(async tx => {
      const created = await tx.user.create({ data: { displayName: parsed.data.displayName, email: parsed.data.email, passwordHash: await hashPassword(parsed.data.password), status: 'PENDING_VERIFICATION', profile: { create: { preferredSports: [] } }, roles: { create: { roleId: assignedRole.id } } } });
      await tx.emailVerificationCode.create({ data: { userId: created.id, codeHash: createHash('sha256').update(code).digest('hex'), expiresAt: new Date(Date.now() + 15 * 60_000) } });
      if(invitation)await tx.userInvitation.update({where:{id:invitation.id},data:{acceptedAt:new Date()}});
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
  const ADMIN_ROLES = ['Super Administrator', 'Administrator'] as const;
  const hasRole = (session: NonNullable<Awaited<ReturnType<typeof readSession>>>, allowed: readonly string[]) =>
    session.user.roles.some(item => allowed.includes(item.role.name));
  const requireRoles = async (request: Request, response: Response, allowed: readonly string[]) => {
    const session = await requireUser(request, response);
    if (!session) return null;
    if (!hasRole(session, allowed)) {
      response.status(403).json({ error: { code: 'FORBIDDEN', message: 'Your role does not allow this action.' } });
      return null;
    }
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
    if (!await requireRoles(request, response, [...ADMIN_ROLES, 'Court Manager', 'Cashier'])) return;
    const customers = await prisma.user.findMany({ where: { roles: { some: { role: { name: 'Customer' } } } }, include: { profile: true, reservations: true, sales: true }, orderBy: { createdAt: 'desc' } });
    return response.json({ data: customers.map(customer => ({ id: customer.id, name: customer.displayName, email: customer.email, phone: customer.profile?.phone ?? '', avatarUrl:customer.profile?.avatarUrl??'', classification: customer.profile?.classification ?? 'NEW', reservations: customer.reservations.length, totalSpentMinor: customer.sales.reduce((sum, sale) => sum + sale.totalMinor, 0), status: customer.status })) });
  });
  const customerSchema = z.object({ name: z.string().trim().min(2).max(100), email: z.string().email().transform(value => value.toLowerCase()), phone: z.string().trim().max(30).optional().default('') });
  app.post('/api/v1/customers', async (request, response) => {
    const session = await requireRoles(request, response, [...ADMIN_ROLES, 'Court Manager', 'Cashier']); if (!session) return;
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
    if (!await requireRoles(request, response, ADMIN_ROLES)) return;
    const users = await prisma.user.findMany({ include: { profile: true, roles: { include: { role: true } }, reservations: true, sales: true }, orderBy: { createdAt: 'desc' } });
    return response.json({ data: users.map(user => ({ id: user.id, name: user.displayName, email: user.email, phone: user.profile?.phone ?? '', avatarUrl:user.profile?.avatarUrl??'', classification: user.profile?.classification ?? 'STAFF', roles: user.roles.map(item => item.role.name), status: user.status, reservations: user.reservations.length, totalSpentMinor: user.sales.reduce((sum, sale) => sum + sale.totalMinor, 0), joinedAt: user.createdAt })) });
  });
  app.get('/api/v1/roles', async (request, response) => {
    if (!await requireRoles(request, response, ADMIN_ROLES)) return;
    const definitions = [
      ['Super Administrator', 'Full system access, including roles and security.'], ['Administrator', 'Administrative access without ownership-level controls.'],
      ['Court Manager', 'Manages courts, schedules, promotions, and reservations.'], ['Cashier', 'Processes point-of-sale transactions and customer purchases.'],
      ['Inventory Staff', 'Maintains products, stock, and reorder information.'], ['Customer', 'Books courts, purchases products, and manages their own profile.']
    ] as const;
    await Promise.all(definitions.map(([name, description]) => prisma.role.upsert({ where: { name }, update: { description }, create: { name, description } })));
    const roles = await prisma.role.findMany({ orderBy: { name: 'asc' } });
    return response.json({ data: roles });
  });
  const assignableRoleSchema = z.enum(['Super Administrator','Administrator','Court Manager','Cashier','Inventory Staff','Customer']);
  const userAccessSchema = z.object({ roles: z.array(assignableRoleSchema).min(1), status: z.enum(['ACTIVE', 'SUSPENDED']).optional() });
  app.patch('/api/v1/users/:userId/access', async (request, response) => {
    const session = await requireRoles(request, response, ADMIN_ROLES); if (!session) return;
    const parsed = userAccessSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_ACCESS', message: 'Select at least one valid role.' } });
    const userId = String(request.params.userId ?? '');
    if (userId === session.user.id && (!parsed.data.roles.includes('Super Administrator') || parsed.data.status === 'SUSPENDED')) return response.status(409).json({ error: { code: 'SELF_LOCKOUT', message: 'You cannot remove your own super administrator access or suspend yourself.' } });
    const roles = await prisma.role.findMany({ where: { name: { in: parsed.data.roles } } });
    if (roles.length !== new Set(parsed.data.roles).size) return response.status(400).json({ error: { code: 'UNKNOWN_ROLE', message: 'One or more selected roles are invalid.' } });
    const user = await prisma.$transaction(async tx => {
      await tx.userRole.deleteMany({ where: { userId } });
      await tx.userRole.createMany({ data: roles.map(role => ({ userId, roleId: role.id })) });
      const updated = await tx.user.update({ where: { id: userId }, data: parsed.data.status ? { status: parsed.data.status } : {}, include: { roles: { include: { role: true } } } });
      await tx.auditLog.create({ data: { actorId: session.user.id, action: 'USER_ACCESS_UPDATED', entityType: 'User', entityId: userId, metadata: { roles: parsed.data.roles, status: parsed.data.status } } });
      return updated;
    });
    return response.json({ data: { id: user.id, roles: user.roles.map(item => item.role.name), status: user.status } });
  });
  const inviteSchema = z.object({ name: z.string().trim().min(2), email: z.string().email().transform(value => value.toLowerCase()), role: z.enum(['Super Administrator','Administrator','Court Manager','Cashier','Inventory Staff','Customer']) });
  app.post('/api/v1/users/invitations', async (request, response) => {
    const session = await requireRoles(request, response, ADMIN_ROLES); if (!session) return;
    const parsed = inviteSchema.safeParse(request.body); if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_INVITATION', message: 'Enter a valid name, email, and role.' } });
    if (await prisma.user.findUnique({ where: { email: parsed.data.email } })) return response.status(409).json({ error: { code: 'EMAIL_IN_USE', message: 'That email is already registered.' } });
    const token=randomBytes(32).toString('base64url');const invitationUrl=`${config.WEB_ORIGIN}/register?invite=${encodeURIComponent(token)}`;
    const invitation=await prisma.$transaction(async tx=>{await tx.userInvitation.updateMany({where:{email:parsed.data.email,acceptedAt:null},data:{acceptedAt:new Date()}});const created=await tx.userInvitation.create({data:{email:parsed.data.email,displayName:parsed.data.name,roleName:parsed.data.role,tokenHash:createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+72*60*60_000),invitedById:session.user.id}});await tx.auditLog.create({data:{actorId:session.user.id,action:'USER_INVITED',entityType:'UserInvitation',entityId:created.id,metadata:{email:parsed.data.email,role:parsed.data.role}}});return created;});
    const emailSent=await sendUserInvitation(parsed.data.email,parsed.data.name,parsed.data.role,invitationUrl,session.user.displayName).catch(error=>{request.log.error({error},'Invitation email delivery failed');return false;});
    return response.status(201).json({data:{id:invitation.id,email:invitation.email,role:invitation.roleName,expiresAt:invitation.expiresAt},emailSent,message:emailSent?'Invitation email sent.':'Invitation created, but email delivery is not configured.',...(config.NODE_ENV==='development'&&!emailSent?{developmentInvitationUrl:invitationUrl}:{})});
  });

  app.get('/api/v1/courts', async (request, response) => { if (!await requireUser(request, response)) return; if(await prisma.court.count()===0)await prisma.court.createMany({data:[{name:'Pickleball Court',type:'PICKLEBALL',baseRateMinor:50000,status:'AVAILABLE',description:'Competition-ready pickleball court.',location:'Rally Court SportsHub',amenities:['LED lighting','Equipment rental','Seating']},{name:'Badminton Court',type:'BADMINTON',baseRateMinor:45000,status:'AVAILABLE',description:'Indoor badminton court with tournament markings.',location:'Rally Court SportsHub',amenities:['Indoor court','LED lighting','Changing room']},{name:'Tennis Court',type:'TENNIS',baseRateMinor:70000,status:'AVAILABLE',description:'Full-size tennis court for singles and doubles.',location:'Rally Court SportsHub',amenities:['Night lighting','Ball rental','Spectator seating']},{name:'Basketball Court',type:'BASKETBALL',baseRateMinor:90000,status:'AVAILABLE',description:'Regulation basketball court for teams and training.',location:'Rally Court SportsHub',amenities:['Scoreboard','Team benches','Changing room']}]}); const courts=await prisma.court.findMany({ include:{availability:true,closures:{where:{endsAt:{gte:new Date()}},orderBy:{startsAt:'asc'}}}, orderBy: { name: 'asc' } });return response.json({data:courts.map(court=>({...court,availability:court.availability.length?court.availability:Array.from({length:7},(_,dayOfWeek)=>({id:`default-${court.id}-${dayOfWeek}`,courtId:court.id,dayOfWeek,openTime:'09:00',closeTime:'21:00',active:true}))}))}); });
  const courtSchema = z.object({ name: z.string().trim().min(2), type: z.enum(['PICKLEBALL','BADMINTON','TENNIS','BASKETBALL']), hourlyRate: money, status: z.enum(['AVAILABLE','MAINTENANCE','INACTIVE']).default('AVAILABLE'),description:z.string().trim().optional().default(''),location:z.string().trim().optional().default(''),imageUrl:z.union([z.string().url(),z.literal('')]).optional().default(''),amenities:z.string().optional().default('') });
  app.post('/api/v1/courts', async (request, response) => {
    const session = await requireRoles(request, response, [...ADMIN_ROLES, 'Court Manager']); if (!session) return;
    const parsed = courtSchema.safeParse(request.body); if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_COURT', message: 'Enter a valid court name, type, and hourly rate.' } });
    const court = await prisma.$transaction(async tx => { const created = await tx.court.create({ data: { name: parsed.data.name, type: parsed.data.type, baseRateMinor: parsed.data.hourlyRate, status: parsed.data.status,description:parsed.data.description,location:parsed.data.location,imageUrl:parsed.data.imageUrl||null, amenities: parsed.data.amenities.split(',').map(item=>item.trim()).filter(Boolean) } }); await tx.auditLog.create({ data: { actorId: session.user.id, action: 'COURT_CREATED', entityType: 'Court', entityId: created.id } }); return created; });
    return response.status(201).json({ data: court });
  });

  app.get('/api/v1/products', async (request, response) => { if (!await requireUser(request, response)) return; return response.json({ data: await prisma.product.findMany({ orderBy: { createdAt: 'desc' } }) }); });
  const productSchema = z.object({ name: z.string().trim().min(2), category: z.string().trim().min(2), sku: z.string().trim().min(2).transform(value => value.toUpperCase()), barcode:z.string().trim().min(4).max(64),imageUrl:z.union([z.string().url(),z.literal('')]).optional().default(''),description:z.string().trim().optional().default(''), price: money, stock: z.coerce.number().int().nonnegative().default(0) });
  app.post('/api/v1/products', async (request, response) => {
    const session = await requireRoles(request, response, [...ADMIN_ROLES, 'Inventory Staff']); if (!session) return;
    const parsed = productSchema.safeParse(request.body); if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_PRODUCT', message: 'Enter valid product details.' } });
    try { const product = await prisma.$transaction(async tx => { const created = await tx.product.create({ data: { name: parsed.data.name, category: parsed.data.category, sku: parsed.data.sku,barcode:parsed.data.barcode,imageUrl:parsed.data.imageUrl||null,description:parsed.data.description, priceMinor: parsed.data.price, stockQuantity: parsed.data.stock } }); await tx.auditLog.create({ data: { actorId: session.user.id, action: 'PRODUCT_CREATED', entityType: 'Product', entityId: created.id } }); return created; }); return response.status(201).json({ data: product,qrValue:`rallycourt://product/${product.id}`,labelUrl:`/inventory?product=${encodeURIComponent(product.id)}` }); } catch { return response.status(409).json({ error: { code: 'PRODUCT_IDENTIFIER_IN_USE', message: 'That SKU or barcode already exists.' } }); }
  });

  app.get('/api/v1/reports/summary',async(request,response)=>{if(!await requireRoles(request,response,ADMIN_ROLES))return;const [products,sales,reservations,revenue]=await Promise.all([prisma.product.count({where:{status:'ACTIVE'}}),prisma.sale.count({where:{status:'COMPLETED'}}),prisma.reservation.count({where:{status:{in:['CONFIRMED','COMPLETED','CHECKED_IN']}}}),prisma.sale.aggregate({where:{status:'COMPLETED'},_sum:{totalMinor:true}})]);return response.json({data:{products,totalSales:sales,totalBookings:reservations,totalRevenueMinor:revenue._sum.totalMinor??0}});});
  app.get('/api/v1/reports/catalog',async(request,response)=>{if(!await requireRoles(request,response,ADMIN_ROLES))return;return response.json({data:reportCatalog});});
  app.get('/api/v1/reports/:reportId/run',async(request,response)=>{if(!await requireRoles(request,response,ADMIN_ROLES))return;try{return response.json({data:await runReport(request.params.reportId,request.query)});}catch(error){return response.status(400).json({error:{code:'INVALID_REPORT_PARAMETERS',message:error instanceof Error?error.message:'Unable to run report.'}});}});
  app.get('/api/v1/dashboard/summary',async(request,response)=>{
    const session=await requireUser(request,response);if(!session)return;
    const staff=hasRole(session,[...ADMIN_ROLES,'Court Manager','Cashier','Inventory Staff']);
    const now=new Date();const todayStart=new Date(now.getFullYear(),now.getMonth(),now.getDate());const tomorrow=new Date(todayStart);tomorrow.setDate(tomorrow.getDate()+1);
    const monthStart=new Date(now.getFullYear(),now.getMonth(),1);const previousMonthStart=new Date(now.getFullYear(),now.getMonth()-1,1);
    const saleScope=staff?{}:{customerId:session.user.id};const reservationScope=staff?{}:{userId:session.user.id};
    const [todayBookings,totalReservations,availableCourts,currentRevenue,previousRevenue,recentSales,upcoming]=await Promise.all([
      prisma.reservation.count({where:{...reservationScope,startsAt:{gte:todayStart,lt:tomorrow},status:{notIn:['CANCELLED','FAILED','EXPIRED']}}}),
      prisma.reservation.count({where:{...reservationScope,status:{notIn:['CANCELLED','FAILED','EXPIRED']}}}),
      prisma.court.count({where:{status:'AVAILABLE'}}),
      prisma.sale.aggregate({where:{...saleScope,status:'COMPLETED',createdAt:{gte:monthStart}},_sum:{totalMinor:true}}),
      prisma.sale.aggregate({where:{...saleScope,status:'COMPLETED',createdAt:{gte:previousMonthStart,lt:monthStart}},_sum:{totalMinor:true}}),
      prisma.sale.findMany({where:{...saleScope,status:'COMPLETED',createdAt:{gte:new Date(todayStart.getTime()-6*86400000)}},select:{createdAt:true,totalMinor:true}}),
      prisma.reservation.findMany({where:{...reservationScope,startsAt:{gte:now},status:{in:['AWAITING_PAYMENT','CONFIRMED','CHECKED_IN']}},include:{court:true,user:true},orderBy:{startsAt:'asc'},take:5})
    ]);
    const current=currentRevenue._sum.totalMinor??0;const previous=previousRevenue._sum.totalMinor??0;const changePercent=previous?Math.round(((current-previous)/previous)*100):current?100:0;
    const trend=Array.from({length:7},(_,index)=>{const date=new Date(todayStart);date.setDate(date.getDate()-6+index);const next=new Date(date);next.setDate(next.getDate()+1);return{date:date.toISOString(),totalMinor:recentSales.filter(item=>item.createdAt>=date&&item.createdAt<next).reduce((sum,item)=>sum+item.totalMinor,0)};});
    return response.json({data:{staff,todayBookings,totalReservations,availableCourts,currentRevenueMinor:current,changePercent,trend,upcoming}});
  });
  app.get('/api/v1/notifications',async(request,response)=>{const session=await requireUser(request,response);if(!session)return;const admin=session.user.roles.some(item=>['Super Administrator','Administrator','Court Manager'].includes(item.role.name));const [reservations,lowStock]=await Promise.all([prisma.reservation.findMany({where:admin?{}:{userId:session.user.id},include:{user:true,court:true},orderBy:{createdAt:'desc'},take:8}),admin?prisma.product.findMany({where:{status:'ACTIVE',stockQuantity:{lte:10}},take:5}):Promise.resolve([])]);const data=[...reservations.map(item=>({id:`reservation-${item.id}`,title:'Reservation update',message:`${item.user.displayName} - ${item.court.name} (${item.status})`,path:'/reservations',createdAt:item.createdAt})),...lowStock.map(item=>({id:`inventory-${item.id}`,title:'Low inventory',message:`${item.name} has ${item.stockQuantity} remaining.`,path:'/inventory',createdAt:item.updatedAt}))].sort((a,b)=>b.createdAt.getTime()-a.createdAt.getTime());return response.json({data});});
  app.get('/api/v1/promotions',async(request,response)=>{if(!await requireUser(request,response))return;return response.json({data:await prisma.promotion.findMany({orderBy:{validFrom:'desc'}})});});
  const promotionSchema=z.object({name:z.string().trim().min(2),code:z.string().trim().min(2).transform(value=>value.toUpperCase()),discountPercent:z.coerce.number().int().min(1).max(100),validFrom:z.coerce.date(),validUntil:z.coerce.date(),active:z.boolean().default(true)}).refine(value=>value.validUntil>value.validFrom,{message:'Promotion end must be after its start.'});
  app.post('/api/v1/promotions',async(request,response)=>{const session=await requireRoles(request,response,[...ADMIN_ROLES,'Court Manager']);if(!session)return;const parsed=promotionSchema.safeParse(request.body);if(!parsed.success)return response.status(400).json({error:{code:'INVALID_PROMOTION',message:'Enter a valid promotion, discount, and validity period.'}});const data=await prisma.promotion.create({data:parsed.data});await prisma.auditLog.create({data:{actorId:session.user.id,action:'PROMOTION_CREATED',entityType:'Promotion',entityId:data.id}});return response.status(201).json({data});});
  const holidaySettingsSchema=z.object({countryCode:z.string().trim().length(2).transform(value=>value.toUpperCase()),subdivisionCode:z.string().trim().max(12).optional().default(''),timezone:z.string().trim().min(3)}).refine(value=>validTimezone(value.timezone),{message:'Enter a valid IANA timezone such as Asia/Manila.'});
  const holidayRange=()=>{const year=new Date().getUTCFullYear();return{year,from:new Date(`${year-1}-01-01T00:00:00.000Z`),to:new Date(`${year+2}-01-01T00:00:00.000Z`)}};
  app.get('/api/v1/holiday-settings',async(request,response)=>{if(!await requireUser(request,response))return;await normalizeUnmanagedHolidays();const range=holidayRange();const settings=await prisma.globalSetting.upsert({where:{id:'global'},update:{},create:{id:'global'}});let syncError:string|undefined;if(settings.holidaySyncYear!==range.year){try{await syncHolidays(settings.countryCode,settings.subdivisionCode??undefined,[range.year,range.year+1]);await prisma.globalSetting.update({where:{id:'global'},data:{holidaySyncYear:range.year}});}catch(error){syncError='Holiday synchronization is temporarily unavailable. Saved holiday records are still shown.';request.log.error({error},'Automatic holiday synchronization failed');}}const holidays=await prisma.holiday.findMany({where:{countryCode:settings.countryCode,active:true,date:{gte:range.from,lt:range.to}},orderBy:{date:'asc'}});return response.json({settings,holidays,syncError});});
  app.post('/api/v1/holiday-settings',async(request,response)=>{const session=await requireRoles(request,response,[...ADMIN_ROLES,'Court Manager']);if(!session)return;const parsed=holidaySettingsSchema.safeParse(request.body);if(!parsed.success)return response.status(400).json({error:{code:'INVALID_HOLIDAY_SETTINGS',message:'Enter a valid ISO country code and IANA timezone.'}});try{const range=holidayRange();const subdivisionCode=parsed.data.subdivisionCode||undefined;const imported=await syncHolidays(parsed.data.countryCode,subdivisionCode,[range.year-1,range.year,range.year+1]);const settings=await prisma.globalSetting.upsert({where:{id:'global'},update:{countryCode:parsed.data.countryCode,subdivisionCode,timezone:parsed.data.timezone,holidaySyncYear:range.year},create:{id:'global',countryCode:parsed.data.countryCode,subdivisionCode,timezone:parsed.data.timezone,holidaySyncYear:range.year}});const holidays=await prisma.holiday.findMany({where:{countryCode:settings.countryCode,active:true,date:{gte:range.from,lt:range.to}},orderBy:{date:'asc'}});return response.json({settings,holidays,imported});}catch(error){return response.status(502).json({error:{code:'HOLIDAY_PROVIDER_UNAVAILABLE',message:'Unable to synchronize holidays right now. Verify the country/subdivision codes and try again.'}});}});
  const holidayClassifications=['PUBLIC_HOLIDAY','REGULAR_HOLIDAY','SPECIAL_NON_WORKING','SPECIAL_WORKING','OBSERVANCE'] as const;
  const manualHolidaySchema=z.object({date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),name:z.string().trim().min(2),localName:z.string().trim().optional().default(''),holidayType:z.string().trim().optional().default('Special'),classification:z.enum(holidayClassifications).default('PUBLIC_HOLIDAY'),closed:z.boolean().default(false)});
  app.post('/api/v1/holidays',async(request,response)=>{const session=await requireRoles(request,response,[...ADMIN_ROLES,'Court Manager']);if(!session)return;const parsed=manualHolidaySchema.safeParse(request.body);if(!parsed.success)return response.status(400).json({error:{code:'INVALID_HOLIDAY',message:'Enter a date and holiday or special-event name.'}});const settings=await prisma.globalSetting.upsert({where:{id:'global'},update:{},create:{id:'global'}});const externalKey=`MANUAL:${settings.countryCode}:${parsed.data.date}:${parsed.data.name.toUpperCase()}`;const data=await prisma.holiday.upsert({where:{externalKey},update:{name:parsed.data.name,localName:parsed.data.localName||parsed.data.name,holidayTypes:[parsed.data.holidayType],classification:parsed.data.classification,closed:parsed.data.closed,adminManaged:true,active:true},create:{externalKey,countryCode:settings.countryCode,subdivisionCode:settings.subdivisionCode,date:new Date(`${parsed.data.date}T00:00:00.000Z`),name:parsed.data.name,localName:parsed.data.localName||parsed.data.name,global:false,holidayTypes:[parsed.data.holidayType],classification:parsed.data.classification,source:'MANUAL',closed:parsed.data.closed,adminManaged:true,active:true}});await prisma.auditLog.create({data:{actorId:session.user.id,action:'HOLIDAY_CREATED',entityType:'Holiday',entityId:data.id}});return response.status(201).json({data});});
  const updateHolidaySchema=z.object({classification:z.enum(holidayClassifications),closed:z.boolean()});
  app.patch('/api/v1/holidays/:holidayId',async(request,response)=>{const session=await requireRoles(request,response,[...ADMIN_ROLES,'Court Manager']);if(!session)return;const parsed=updateHolidaySchema.safeParse(request.body);if(!parsed.success)return response.status(400).json({error:{code:'INVALID_HOLIDAY_POLICY',message:'Choose a valid holiday classification and booking status.'}});const existing=await prisma.holiday.findUnique({where:{id:String(request.params.holidayId??'')}});if(!existing)return response.status(404).json({error:{code:'HOLIDAY_NOT_FOUND',message:'Holiday not found.'}});const data=await prisma.holiday.update({where:{id:existing.id},data:{classification:parsed.data.classification,closed:parsed.data.closed,adminManaged:true}});await prisma.auditLog.create({data:{actorId:session.user.id,action:'HOLIDAY_POLICY_UPDATED',entityType:'Holiday',entityId:data.id,metadata:{classification:data.classification,closed:data.closed}}});return response.json({data});});
  const availabilitySchema=z.object({courtId:z.string().min(1),dayOfWeek:z.coerce.number().int().min(0).max(6),openTime:z.string().regex(/^\d{2}:\d{2}$/),closeTime:z.string().regex(/^\d{2}:\d{2}$/)});
  app.post('/api/v1/court-availability',async(request,response)=>{const session=await requireRoles(request,response,[...ADMIN_ROLES,'Court Manager']);if(!session)return;const parsed=availabilitySchema.safeParse(request.body);if(!parsed.success||parsed.data.closeTime<=parsed.data.openTime)return response.status(400).json({error:{code:'INVALID_AVAILABILITY',message:'Enter a court, day, and valid opening hours.'}});const data=await prisma.courtAvailability.upsert({where:{courtId_dayOfWeek:{courtId:parsed.data.courtId,dayOfWeek:parsed.data.dayOfWeek}},update:{openTime:parsed.data.openTime,closeTime:parsed.data.closeTime,active:true},create:{...parsed.data,active:true}});return response.status(201).json({data});});
  const closureSchema=z.object({courtId:z.string().min(1),startsAt:z.coerce.date(),endsAt:z.coerce.date(),reason:z.string().trim().min(2)}).refine(value=>value.endsAt>value.startsAt,{message:'Closure end must be after start.'});
  app.post('/api/v1/court-closures',async(request,response)=>{const session=await requireRoles(request,response,[...ADMIN_ROLES,'Court Manager']);if(!session)return;const parsed=closureSchema.safeParse(request.body);if(!parsed.success)return response.status(400).json({error:{code:'INVALID_CLOSURE',message:'Enter a court, closure period, and reason.'}});const data=await prisma.courtClosure.create({data:parsed.data});return response.status(201).json({data});});

  app.get('/api/v1/reservations', async (request, response) => { const session=await requireUser(request,response);if(!session)return;const staff=hasRole(session,[...ADMIN_ROLES,'Court Manager','Cashier']); const data = await prisma.reservation.findMany({where:staff?{}:{userId:session.user.id}, include: { user: true, court: true,courts:{include:{court:true}},items:{include:{product:true}},payments:true }, orderBy: { startsAt: 'desc' } }); return response.json({ data:data.map(item=>{const paidMinor=item.payments.filter(payment=>payment.status==='SUCCEEDED').reduce((sum,payment)=>sum+payment.amountMinor,0);const locked=item.endsAt.getTime()<=Date.now()||['COMPLETED','CANCELLED','REFUNDED','EXPIRED'].includes(item.status);return {...item,paidMinor,balanceMinor:Math.max(0,item.totalMinor-paidMinor),fullyPaid:paidMinor>=item.totalMinor,locked,displayStatus:item.endsAt.getTime()<=Date.now()?'CONSUMED':item.status};}) }); });
  app.get('/api/v1/reservations/calendar',async(request,response)=>{const session=await requireUser(request,response);if(!session)return;await normalizeUnmanagedHolidays();const admin=hasRole(session,[...ADMIN_ROLES,'Court Manager']);const range=holidayRange();const settings=await prisma.globalSetting.upsert({where:{id:'global'},update:{},create:{id:'global'}});if(settings.holidaySyncYear!==range.year){try{await syncHolidays(settings.countryCode,settings.subdivisionCode??undefined,[range.year,range.year+1]);await prisma.globalSetting.update({where:{id:'global'},data:{holidaySyncYear:range.year}});}catch(error){request.log.error({error},'Calendar holiday synchronization failed');}}const [data,holidays]=await Promise.all([prisma.reservation.findMany({where:{status:{notIn:['CANCELLED','REFUNDED','FAILED','EXPIRED']}},include:{user:true,court:true,courts:{include:{court:true}}},orderBy:{startsAt:'asc'}}),prisma.holiday.findMany({where:{countryCode:settings.countryCode,active:true,date:{gte:range.from,lt:range.to}},orderBy:{date:'asc'}})]);return response.json({data:data.flatMap(item=>{const selected=item.courts.length?item.courts.map(line=>line.court):[item.court];return selected.map(court=>({...item,id:`${item.id}:${court.id}`,reservationId:item.id,court,user:{displayName:admin||item.userId===session.user.id?item.user.displayName:'Reserved'}}));}),holidays,settings:{countryCode:settings.countryCode,subdivisionCode:settings.subdivisionCode,timezone:settings.timezone}});});
  app.use('/api/v1/reservations/:reservationId',async(request,response,next)=>{const session=await requireUser(request,response);if(!session)return;const reservation=await prisma.reservation.findUnique({where:{id:String(request.params.reservationId??'')},select:{userId:true}});if(!reservation)return response.status(404).json({error:{code:'RESERVATION_NOT_FOUND',message:'Reservation not found.'}});if(!hasRole(session,[...ADMIN_ROLES,'Court Manager','Cashier'])&&reservation.userId!==session.user.id)return response.status(403).json({error:{code:'FORBIDDEN',message:'You cannot access this reservation.'}});next();});
  app.use('/api/v1/reservations/:reservationId',async(request,response,next)=>{if(!['POST','PUT','PATCH','DELETE'].includes(request.method))return next();const reservation=await prisma.reservation.findUnique({where:{id:String(request.params.reservationId??'')},select:{endsAt:true,status:true}});if(!reservation)return response.status(404).json({error:{code:'RESERVATION_NOT_FOUND',message:'Reservation not found.'}});const consumed=reservation.endsAt.getTime()<=Date.now()||['COMPLETED','CONSUMED','CANCELLED','REFUNDED','EXPIRED'].includes(reservation.status);if(consumed)return response.status(409).json({error:{code:'RESERVATION_LOCKED',message:'Past, consumed, cancelled, or refunded reservations are locked and cannot be modified.'}});next();});
  app.use('/api/v1/sales/:saleId',async(request,response,next)=>{const session=await requireUser(request,response);if(!session)return;const sale=await prisma.sale.findUnique({where:{id:String(request.params.saleId??'')},select:{customerId:true}});if(!sale)return response.status(404).json({error:{code:'SALE_NOT_FOUND',message:'Sale not found.'}});if(!hasRole(session,[...ADMIN_ROLES,'Cashier'])&&sale.customerId!==session.user.id)return response.status(403).json({error:{code:'FORBIDDEN',message:'You cannot access this sale.'}});next();});
  const reservationSchema = z.object({ customerEmail: z.string().email().optional(), courtIds:z.array(z.string().min(1)).min(1).max(8), startsAt: z.coerce.date(), endsAt: z.coerce.date(), promoCode:z.string().trim().optional().default(''),paymentMethod:z.enum(['Cash','GCash','Stripe','Card','PayPal','Bank Transfer']).default('GCash'),items:z.array(z.object({productId:z.string().min(1),quantity:z.coerce.number().int().positive().max(99)})).max(20).default([]) }).refine(value => value.endsAt > value.startsAt, { message: 'End time must be after start time.' });
  app.post('/api/v1/reservations', async (request, response) => {
    const session = await requireUser(request, response); if (!session) return;
    const parsed = reservationSchema.safeParse(request.body); if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_RESERVATION', message: 'Enter a valid customer, court, start, and end time.' } });
    if(parsed.data.startsAt.getTime()<=Date.now())return response.status(409).json({error:{code:'PAST_RESERVATION_DATE',message:'The selected reservation date and time has already passed. Choose a future schedule.'}});
    const isAdmin=session.user.roles.some(item=>['Super Administrator','Administrator','Court Manager'].includes(item.role.name));const customer=parsed.data.customerEmail&&isAdmin?await prisma.user.findUnique({where:{email:parsed.data.customerEmail.toLowerCase()}}):session.user;const uniqueCourtIds=[...new Set(parsed.data.courtIds)];const courts=await prisma.court.findMany({where:{id:{in:uniqueCourtIds},status:'AVAILABLE'},include:{availability:true,closures:true}});if(!customer||courts.length!==uniqueCourtIds.length)return response.status(404).json({error:{code:'CUSTOMER_OR_COURT_NOT_FOUND',message:'Customer or one or more available courts were not found.'}});
    const globalSettings=await prisma.globalSetting.upsert({where:{id:'global'},update:{},create:{id:'global'}});const localDate=dateKeyInTimezone(parsed.data.startsAt,globalSettings.timezone);const holiday=await prisma.holiday.findFirst({where:{countryCode:globalSettings.countryCode,active:true,closed:true,date:new Date(`${localDate}T00:00:00.000Z`)}});if(holiday)return response.status(409).json({error:{code:'HOLIDAY_CLOSED',message:`Reservations are closed on ${holiday.localName||holiday.name}. Choose another date.`}});
    const day=parsed.data.startsAt.getDay();const startClock=parsed.data.startsAt.toTimeString().slice(0,5);const endClock=parsed.data.endsAt.toTimeString().slice(0,5);for(const court of courts){const schedule=court.availability.find(item=>item.dayOfWeek===day&&item.active);const openTime=schedule?.openTime??'09:00';const closeTime=schedule?.closeTime??'21:00';if(startClock<openTime||endClock>closeTime)return response.status(409).json({error:{code:'OUTSIDE_OPERATING_HOURS',message:`${court.name} hours for that day are ${openTime}-${closeTime}.`}});if(court.closures.some(item=>item.startsAt<parsed.data.endsAt&&item.endsAt>parsed.data.startsAt))return response.status(409).json({error:{code:'COURT_CLOSED',message:`${court.name} is closed during the selected schedule.`}});}
    const promotion=parsed.data.promoCode?await prisma.promotion.findFirst({where:{code:parsed.data.promoCode.toUpperCase(),active:true,validFrom:{lte:parsed.data.startsAt},validUntil:{gte:parsed.data.startsAt}}}):null;const requestedIds=[...new Set(parsed.data.items.map(item=>item.productId))];const products=requestedIds.length?await prisma.product.findMany({where:{id:{in:requestedIds},status:'ACTIVE'}}):[];const productMap=new Map(products.map(product=>[product.id,product]));if(parsed.data.items.some(item=>{const product=productMap.get(item.productId);return !product||product.stockQuantity<item.quantity;}))return response.status(409).json({error:{code:'ADD_ON_UNAVAILABLE',message:'One or more reservation add-ons are unavailable or have insufficient stock.'}});
    try { const reservation = await prisma.$transaction(async tx => {for(const court of courts){const conflict=await tx.reservation.findFirst({where:{OR:[{courtId:court.id},{courts:{some:{courtId:court.id}}}],status:{notIn:['CANCELLED','REFUNDED','FAILED','EXPIRED']},startsAt:{lt:parsed.data.endsAt},endsAt:{gt:parsed.data.startsAt}}});if(conflict)throw new Error(`OVERLAP:${court.name}`);}const minutes=Math.ceil((parsed.data.endsAt.getTime()-parsed.data.startsAt.getTime())/60000);const courtLines=courts.map(court=>({courtId:court.id,unitRateMinor:court.baseRateMinor,lineTotalMinor:Math.ceil(minutes*court.baseRateMinor/60)}));const courtSubtotalMinor=courtLines.reduce((sum,line)=>sum+line.lineTotalMinor,0);const discountMinor=promotion?Math.round(courtSubtotalMinor*promotion.discountPercent/100):0;const courtTotalMinor=courtSubtotalMinor-discountMinor;const addOnTotalMinor=parsed.data.items.reduce((sum,item)=>sum+(productMap.get(item.productId)?.priceMinor??0)*item.quantity,0);const totalMinor=courtTotalMinor+addOnTotalMinor;const created=await tx.reservation.create({data:{reference:`RC-${Date.now()}-${randomBytes(2).toString('hex').toUpperCase()}`,userId:customer.id,courtId:courts[0]!.id,startsAt:parsed.data.startsAt,endsAt:parsed.data.endsAt,status:'AWAITING_PAYMENT',subtotalMinor:courtSubtotalMinor+addOnTotalMinor,discountMinor,totalMinor,courts:{create:courtLines},items:{create:parsed.data.items.map(item=>({productId:item.productId,quantity:item.quantity,unitPriceMinor:productMap.get(item.productId)!.priceMinor,lineTotalMinor:productMap.get(item.productId)!.priceMinor*item.quantity}))}}});const depositMinor=Math.ceil(totalMinor/2);const payment=await tx.payment.create({data:{reservationId:created.id,provider:`DEMO_${parsed.data.paymentMethod.toUpperCase().replace(/\W/g,'_')}`,providerReference:`DEMO-RES-${Date.now()}`,idempotencyKey:`reservation:${created.id}:deposit`,amountMinor:depositMinor,status:'PENDING',metadata:{kind:'RESERVATION_DEPOSIT',paymentMethod:parsed.data.paymentMethod}}});await tx.auditLog.create({data:{actorId:session.user.id,action:'RESERVATION_AWAITING_DEPOSIT',entityType:'Reservation',entityId:created.id,metadata:{depositMinor,promoCode:promotion?.code,courtIds:uniqueCourtIds}}});return {created,payment,depositMinor};},{isolationLevel:'Serializable'});void sendReservationConfirmation({reference:reservation.created.reference,customerName:customer.displayName,customerEmail:customer.email,courtName:courts.map(item=>item.name).join(', '),startsAt:parsed.data.startsAt,endsAt:parsed.data.endsAt,totalMinor:reservation.created.totalMinor,depositMinor:reservation.depositMinor,paymentMethod:parsed.data.paymentMethod}).catch(error=>request.log.error({error},'Reservation email failed'));return response.status(201).json({data:reservation.created,payment:{status:'PENDING',demo:true,reservationId:reservation.created.id,provider:parsed.data.paymentMethod,reference:reservation.payment.providerReference,amountMinor:reservation.depositMinor}});}catch(error){const message=error instanceof Error&&error.message.startsWith('OVERLAP:')?`${error.message.slice(8)} is already reserved during this time.`:'The reservation could not be saved. Please retry.';return response.status(409).json({error:{code:'COURT_UNAVAILABLE',message}});}
  });
  app.post('/api/v1/reservations/:reservationId/retry-payment',async(request,response)=>{if(!await requireUser(request,response))return;const reservationId=String(request.params.reservationId??'');const payment=await prisma.payment.findFirst({where:{reservationId,status:'PENDING'},orderBy:{createdAt:'desc'}});if(!payment)return response.status(409).json({error:{code:'PAYMENT_NOT_PENDING',message:'No pending reservation payment was found.'}});const metadata=payment.metadata as {paymentMethod?:string}|null;return response.json({payment:{status:'PENDING',demo:true,reservationId,provider:metadata?.paymentMethod??'GCash',reference:payment.providerReference,amountMinor:payment.amountMinor}});});
  app.post('/api/v1/reservations/:reservationId/pay-balance',async(request,response)=>{if(!await requireUser(request,response))return;const reservationId=String(request.params.reservationId??'');const method=z.enum(['Cash','GCash','Stripe','Card','PayPal','Bank Transfer']).safeParse(request.body?.paymentMethod??'GCash');if(!method.success)return response.status(400).json({error:{code:'INVALID_PAYMENT_METHOD',message:'Choose a valid payment method.'}});const reservation=await prisma.reservation.findUnique({where:{id:reservationId},include:{payments:true}});if(!reservation)return response.status(404).json({error:{code:'RESERVATION_NOT_FOUND',message:'Reservation not found.'}});const paid=reservation.payments.filter(item=>item.status==='SUCCEEDED').reduce((sum,item)=>sum+item.amountMinor,0);const balance=Math.max(0,reservation.totalMinor-paid);if(!balance)return response.status(409).json({error:{code:'ALREADY_PAID',message:'This reservation is already fully paid.'}});const existing=reservation.payments.find(item=>item.status==='PENDING');if(existing)return response.status(409).json({error:{code:'PAYMENT_PENDING',message:'Continue the existing pending payment first.'}});const reference=`DEMO-RES-BAL-${Date.now()}`;await prisma.payment.create({data:{reservationId,provider:`DEMO_${method.data.toUpperCase().replace(/\W/g,'_')}`,providerReference:reference,idempotencyKey:`reservation:${reservationId}:balance:${Date.now()}`,amountMinor:balance,status:'PENDING',metadata:{kind:'RESERVATION_BALANCE',paymentMethod:method.data}}});return response.json({payment:{status:'PENDING',demo:true,reservationId,provider:method.data,reference,amountMinor:balance}});});
  app.post('/api/v1/reservations/:reservationId/demo-payment',async(request,response)=>{const session=await requireUser(request,response);if(!session)return;const reservationId=String(request.params.reservationId??'');const payment=await prisma.payment.findFirst({where:{reservationId,status:'PENDING'},orderBy:{createdAt:'desc'}});if(!payment)return response.status(409).json({error:{code:'PAYMENT_NOT_PENDING',message:'This reservation payment is no longer pending.'}});try{const reservation=await prisma.$transaction(async tx=>{await tx.payment.update({where:{id:payment.id},data:{status:'SUCCEEDED'}});const current=await tx.reservation.findUniqueOrThrow({where:{id:reservationId},include:{payments:true,items:true}});const paid=current.payments.filter(item=>item.status==='SUCCEEDED').reduce((sum,item)=>sum+item.amountMinor,0);const fullyPaid=paid>=current.totalMinor;if(fullyPaid&&!current.stockCommittedAt){for(const line of current.items){const changed=await tx.product.updateMany({where:{id:line.productId,stockQuantity:{gte:line.quantity}},data:{stockQuantity:{decrement:line.quantity}}});if(!changed.count)throw new Error('INSUFFICIENT_STOCK');}}const updated=await tx.reservation.update({where:{id:reservationId},data:{status:'CONFIRMED',...(fullyPaid&&!current.stockCommittedAt?{stockCommittedAt:new Date()}: {})}});await tx.auditLog.create({data:{actorId:session.user.id,action:fullyPaid?'RESERVATION_FULLY_PAID':'RESERVATION_DEPOSIT_PAID',entityType:'Reservation',entityId:reservationId,metadata:{amountMinor:payment.amountMinor}}});return updated;});return response.json({data:reservation,payment:{status:'SUCCEEDED'},receiptUrl:`/api/v1/reservations/${reservationId}/receipt`});}catch(error){return response.status(409).json({error:{code:'PAYMENT_COMPLETION_FAILED',message:error instanceof Error&&error.message==='INSUFFICIENT_STOCK'?'An add-on is no longer in stock. Ask staff to adjust the reservation.':'Payment could not be completed.'}});}});
  app.get('/api/v1/reservations/:reservationId/receipt',async(request,response)=>{if(!await requireUser(request,response))return;const reservation=await prisma.reservation.findUnique({where:{id:String(request.params.reservationId??'')},include:{user:true,court:true,courts:{include:{court:true}},payments:true,items:{include:{product:true}}}});if(!reservation)return response.status(404).send('Reservation not found.');if(!reservation.payments.some(item=>item.status==='SUCCEEDED'))return response.status(409).send('The deposit has not been paid.');return response.type('html').send(renderReservationReceipt(reservation));});

  app.get('/api/v1/sales', async (request, response) => { const session=await requireUser(request,response);if(!session)return;const staff=hasRole(session,[...ADMIN_ROLES,'Cashier']);const data = await prisma.sale.findMany({where:staff?{}:{customerId:session.user.id},include: { items: { include: { product: true } }, customer: true,payments:true }, orderBy: { createdAt: 'desc' } }); return response.json({ data }); });
  app.post('/api/v1/sales/:saleId/retry-payment',async(request,response)=>{const session=await requireUser(request,response);if(!session)return;const saleId=String(request.params.saleId??'');const sale=await prisma.sale.findUnique({where:{id:saleId},include:{items:true,payments:true}});if(!sale||!['PENDING_PAYMENT','PAYMENT_FAILED'].includes(sale.status))return response.status(409).json({error:{code:'SALE_NOT_RETRYABLE',message:'Only pending or failed payments can be continued.'}});if(sale.status==='PAYMENT_FAILED'){try{await prisma.$transaction(async tx=>{for(const line of sale.items){const changed=await tx.product.updateMany({where:{id:line.productId,stockQuantity:{gte:line.quantity}},data:{stockQuantity:{decrement:line.quantity}}});if(!changed.count)throw new Error('INSUFFICIENT_STOCK');}await tx.sale.update({where:{id:sale.id},data:{status:'PENDING_PAYMENT'}});},{isolationLevel:'Serializable'});}catch{return response.status(409).json({error:{code:'INSUFFICIENT_STOCK',message:'Stock is no longer sufficient to retry this payment.'}});}const reference=`DEMO-${sale.paymentMethod.replace(/\W/g,'').toUpperCase()}-${Date.now()}`;await prisma.payment.create({data:{saleId:sale.id,provider:`DEMO_${sale.paymentMethod.toUpperCase().replace(/\W/g,'_')}`,providerReference:reference,idempotencyKey:`sale:${sale.id}:retry:${Date.now()}`,amountMinor:sale.totalMinor,status:'PENDING',metadata:{retry:true}}});return response.json({payment:{status:'PENDING',demo:true,saleId:sale.id,provider:sale.paymentMethod,reference,amountMinor:sale.totalMinor}});}const payment=sale.payments.filter(item=>item.status==='PENDING').at(-1);if(!payment)return response.status(409).json({error:{code:'PAYMENT_NOT_PENDING',message:'No pending payment was found.'}});return response.json({payment:{status:'PENDING',demo:true,saleId:sale.id,provider:sale.paymentMethod,reference:payment.providerReference??sale.invoiceNumber,amountMinor:payment.amountMinor}});});
  app.post('/api/v1/sales/:saleId/demo-payment', async (request,response)=>{
    const session=await requireUser(request,response);if(!session)return;if(config.PAYMENT_MODE!=='demo')return response.status(404).json({error:{code:'NOT_FOUND',message:'Resource not found.'}});
    const saleId=String(request.params.saleId??'');const ownedSale=await prisma.sale.findUnique({where:{id:saleId}});if(!ownedSale)return response.status(404).json({error:{code:'SALE_NOT_FOUND',message:'Sale not found.'}});if(!hasRole(session,[...ADMIN_ROLES,'Cashier'])&&ownedSale.customerId!==session.user.id)return response.status(403).json({error:{code:'FORBIDDEN',message:'You cannot access this sale.'}});const payment=await prisma.payment.findFirst({where:{saleId,status:'PENDING'},orderBy:{createdAt:'desc'}});if(!payment)return response.status(409).json({error:{code:'PAYMENT_NOT_PENDING',message:'This demo payment is no longer pending.'}});
    const completed=await prisma.$transaction(async tx=>{await tx.payment.update({where:{id:payment.id},data:{status:'SUCCEEDED',providerReference:payment.providerReference??`DEMO-${Date.now()}`}});const sale=await tx.sale.update({where:{id:saleId},data:{status:'COMPLETED'}});await tx.auditLog.create({data:{actorId:session.user.id,action:'DEMO_PAYMENT_COMPLETED',entityType:'Sale',entityId:saleId,metadata:{provider:payment.provider}}});return sale;});
    return response.json({data:completed,payment:{status:'SUCCEEDED'},receiptUrl:`/api/v1/sales/${encodeURIComponent(saleId)}/receipt`});
  });
  app.get('/api/v1/sales/:saleId/receipt',async(request,response)=>{if(!await requireUser(request,response))return;const saleId=String(request.params.saleId??'');const sale=await prisma.sale.findUnique({where:{id:saleId},include:{items:{include:{product:true}},payments:true}});if(!sale)return response.status(404).send('Receipt not found.');if(sale.status!=='COMPLETED')return response.status(409).send('A receipt is available after successful payment.');response.type('html').send(renderSaleReceipt(sale));});
  app.post('/api/v1/sales/:saleId/verify-payment', async (request,response)=>{
    const session=await requireUser(request,response);if(!session)return;
    const saleId=String(request.params.saleId??'');if(!saleId)return response.status(400).json({error:{code:'SALE_REQUIRED',message:'Sale ID is required.'}});
    const sale=await prisma.sale.findUnique({where:{id:saleId},include:{payments:true}});if(!sale)return response.status(404).json({error:{code:'SALE_NOT_FOUND',message:'Sale not found.'}});if(!hasRole(session,[...ADMIN_ROLES,'Cashier'])&&sale.customerId!==session.user.id)return response.status(403).json({error:{code:'FORBIDDEN',message:'You cannot access this sale.'}});
    if(sale.status==='COMPLETED')return response.json({data:sale,payment:{status:'SUCCEEDED'}});
    const payment=sale.payments.at(-1);if(!payment?.providerReference)return response.status(409).json({error:{code:'PAYMENT_NOT_VERIFIABLE',message:'This payment requires manual confirmation.'}});
    const verification=await verifyHostedPayment(payment.provider,payment.providerReference);if(!verification.paid)return response.status(202).json({data:sale,payment:{status:'PENDING',providerStatus:verification.providerStatus}});
    const updated=await prisma.$transaction(async tx=>{await tx.payment.update({where:{id:payment.id},data:{status:'SUCCEEDED',metadata:{providerStatus:verification.providerStatus}}});const completed=await tx.sale.update({where:{id:sale.id},data:{status:'COMPLETED'}});await tx.auditLog.create({data:{actorId:session.user.id,action:'PAYMENT_VERIFIED',entityType:'Sale',entityId:sale.id,metadata:{provider:payment.provider}}});return completed;});
    return response.json({data:updated,payment:{status:'SUCCEEDED'}});
  });
  const saleSchema = z.object({
    customerEmail: z.union([z.string().email(), z.literal('')]).default(''),
    items: z.array(z.object({ productId: z.string().min(1), quantity: z.coerce.number().int().positive().max(999) })).min(1).max(50),
    paymentMethod: z.enum(['Cash', 'GCash', 'Stripe', 'Card', 'PayPal', 'Bank Transfer']),
    cashReceived: money.optional()
  });
  app.post('/api/v1/sales', async (request, response) => {
    const session = await requireUser(request, response); if (!session) return; const parsed = saleSchema.safeParse(request.body); if (!parsed.success) return response.status(400).json({ error: { code: 'INVALID_SALE', message: 'Add at least one valid product and payment method.' } });
    const salesStaff=hasRole(session,[...ADMIN_ROLES,'Cashier']);
    const customer = salesStaff ? (parsed.data.customerEmail ? await prisma.user.findUnique({ where: { email: parsed.data.customerEmail.toLowerCase() } }) : null) : session.user;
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
        const cashReceivedMinor=parsed.data.cashReceived??0;if(isCash&&cashReceivedMinor<totalMinor)throw new Error('INSUFFICIENT_CASH');
        const created = await tx.sale.create({ data: { invoiceNumber: `INV-${Date.now()}`, customerId: customer?.id, customerName: customer?.displayName, paymentMethod: parsed.data.paymentMethod, totalMinor, status: isCash ? 'COMPLETED' : 'PENDING_PAYMENT', items: { create: lines } } });
        if(isCash)await tx.payment.create({data:{saleId:created.id,provider:'CASH',providerReference:`CASH-${created.invoiceNumber}`,idempotencyKey:`sale:${created.id}:cash`,amountMinor:totalMinor,status:'SUCCEEDED',metadata:{cashReceivedMinor,changeMinor:cashReceivedMinor-totalMinor,cashDrawer:true}}});
        await tx.auditLog.create({ data: { actorId: session.user.id, action: isCash ? 'SALE_COMPLETED' : 'SALE_AWAITING_PAYMENT', entityType: 'Sale', entityId: created.id, metadata: { totalMinor, itemCount: lines.length, paymentMethod: parsed.data.paymentMethod,cashReceivedMinor:isCash?cashReceivedMinor:undefined,changeMinor:isCash?cashReceivedMinor-totalMinor:undefined } } });
        return created;
      }, { isolationLevel: 'Serializable' });
      if (parsed.data.paymentMethod === 'Cash') return response.status(201).json({ data: sale,cashDrawer:true,cashReceivedMinor:parsed.data.cashReceived,changeMinor:(parsed.data.cashReceived??0)-sale.totalMinor, receiptUrl: `/api/v1/sales/${encodeURIComponent(sale.id)}/receipt?autoprint=1` });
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
      const message = error instanceof Error && error.message === 'INSUFFICIENT_STOCK' ? 'There is not enough stock for one or more products.' : error instanceof Error&&error.message==='INSUFFICIENT_CASH'?'Cash received must be equal to or greater than the sale total.':'One or more selected products were not found.';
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

