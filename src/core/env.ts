import 'server-only';
import { z } from 'zod';

/**
 * Server-side configuration. Every value here is a server secret or server setting unless its name
 * starts with NEXT_PUBLIC_ (those two are safe in the browser: the Supabase URL and anon key, which
 * only allow sign-in because the data schemas are not exposed and RLS denies `anon`).
 */
const schema = z.object({
  DATABASE_URL: z.string().min(1),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().optional(),
  MT_ENCRYPTION_KEY: z.string().min(40, 'MT_ENCRYPTION_KEY must be 32 random bytes, base64'),
  MT_APP_URL: z.string().url().default('http://localhost:3000'),
  CRON_SECRET: z.string().min(24).optional(),
  SHOPIFY_CLIENT_ID: z.string().optional(),
  SHOPIFY_CLIENT_SECRET: z.string().optional(),
  SHOPIFY_API_VERSION: z.string().default('2026-10'),
  SHOPIFY_API_BASE_OVERRIDE: z.string().url().optional(), // tests only: points the Admin API client at a mock
  RESEND_API_KEY: z.string().optional(),
  RESEND_API_BASE: z.string().url().default('https://api.resend.com'),
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_GRAPH_VERSION: z.string().default('v27.0'),
  WHATSAPP_API_BASE: z.string().url().default('https://graph.facebook.com'),
  MT_BOOTSTRAP_ADMIN_EMAILS: z.string().default(''),
  MT_ADMIN_HOSTS: z.string().default(''), // comma-separated hostnames allowed to serve the admin app
});

export type Env = z.infer<typeof schema>;
let cached: Env | null = null;

export function env(): Env {
  if (!cached) cached = schema.parse(process.env);
  return cached;
}

export function bootstrapAdmins(): string[] {
  return env().MT_BOOTSTRAP_ADMIN_EMAILS.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}
