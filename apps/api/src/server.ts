import 'dotenv/config';
import { createApp } from './app.js';
import { config } from './config.js';
import { prisma } from './prisma.js';
import { hashPassword } from './password.js';

if (config.NODE_ENV === 'development') {
  const systemRoles = [
    ['Super Administrator', 'Full system access, including roles and security.'],
    ['Administrator', 'Administrative access without ownership-level controls.'],
    ['Court Manager', 'Manages courts, schedules, promotions, and reservations.'],
    ['Cashier', 'Processes point-of-sale transactions and customer purchases.'],
    ['Inventory Staff', 'Maintains products, stock, and reorder information.'],
    ['Customer', 'Books courts, purchases products, and manages their own profile.']
  ] as const;
  await Promise.all(systemRoles.map(([name, description]) => prisma.role.upsert({
    where: { name }, update: { description }, create: { name, description }
  })));
  const role = await prisma.role.upsert({ where: { name: 'Super Administrator' }, update: {}, create: { name: 'Super Administrator' } });
  const admin = await prisma.user.upsert({ where: { email: 'admin@rallycourt.local' }, update: { status: 'ACTIVE' }, create: { email: 'admin@rallycourt.local', displayName: 'Rally Court Administrator', passwordHash: await hashPassword('RallyCourt!123'), status: 'ACTIVE', emailVerified: new Date() } });
  await prisma.userRole.upsert({ where: { userId_roleId: { userId: admin.id, roleId: role.id } }, update: {}, create: { userId: admin.id, roleId: role.id } });
}

const server = createApp().listen(config.API_PORT, () => {
  console.log(`Rally Court API v0.1.0 listening on port ${config.API_PORT}`);
});

const shutdown = (signal: string) => {
  console.log(`${signal} received; closing HTTP server.`);
  server.close(async () => { await prisma.$disconnect(); process.exit(0); });
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

