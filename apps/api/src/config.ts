import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().url().default('redis://localhost:6379'),
  SESSION_SECRET: z.string().min(32),
  BREVO_API_KEY: z.string().optional().default(''),
  BREVO_SMTP_HOST: z.string().optional().default('smtp-relay.brevo.com'),
  BREVO_SMTP_PORT: z.coerce.number().int().positive().optional().default(587),
  BREVO_SMTP_USER: z.string().optional().default(''),
  BREVO_SMTP_PASSWORD: z.string().optional().default(''),
  EMAIL_FROM: z.string().email().optional().default('no-reply@rallycourt.local'),
  EMAIL_FROM_NAME: z.string().optional().default('Rally Court'),
  ADMIN_NOTIFICATION_EMAIL: z.string().email().default('ronsynt@yahoo.com'),
  STRIPE_SECRET_KEY: z.string().optional().default(''),
  PAYMONGO_SECRET_KEY: z.string().optional().default(''),
  PAYPAL_CLIENT_ID: z.string().optional().default(''),
  PAYPAL_CLIENT_SECRET: z.string().optional().default(''),
  PAYPAL_MODE: z.enum(['sandbox', 'live']).default('sandbox'),
  PAYMENT_MODE: z.enum(['demo', 'live']).default('demo'),
  BANK_TRANSFER_INSTRUCTIONS: z.string().optional().default('Configure BANK_TRANSFER_INSTRUCTIONS with your bank name, account name, and account number.')
});

/** Validates configuration at startup so unsafe partial deployments fail fast. */
export const config = schema.parse(process.env);

