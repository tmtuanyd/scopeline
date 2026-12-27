import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.url(),
  BETTER_AUTH_SECRET: z.string().min(32),
  /** Public origin, for auth cookies, invite links and Stripe redirects. */
  APP_URL: z.url(),
  RESEND_API_KEY: z.string().optional(),
  BILLING_EMAIL_FROM: z.email().optional(),
  CRON_SECRET: z.string().min(16).optional(),
  STRIPE_SECRET_KEY: z.string().regex(/^(sk|rk|rkcs)_test_/, "Only Stripe test keys are accepted").optional(),
  STRIPE_WEBHOOK_SECRET: z.string().startsWith("whsec_").optional(),
  STRIPE_PRICE_STUDIO: z.string().startsWith("price_").optional(),
  STRIPE_PRICE_AGENCY: z.string().startsWith("price_").optional(),
  /** Only for tests: a local stand-in for Stripe's API. */
  STRIPE_API_BASE: z.url().refine((url) => new URL(url).hostname === "127.0.0.1", "Only a local address is accepted").optional(),
  DEMO_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  DEMO_MAX_WORKSPACES: z.coerce.number().int().min(1).default(300),
  DEMO_PER_IP_PER_HOUR: z.coerce.number().int().min(1).default(6),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

/** Read on first use, not at import, so `next build` needs no database or secrets. */
export function env(): Env {
  if (cached) return cached;
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const present = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ""));
  const parsed = schema.safeParse({ APP_URL: vercelHost ? `https://${vercelHost}` : undefined, ...present });
  if (!parsed.success) throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  cached = parsed.data;
  return cached;
}

export type StripeConfig = { secretKey: string; webhookSecret: string; prices: { studio: string; agency: string }; apiBase?: string | undefined };

/** Stripe is either fully configured or off. A half-configured one would take money and never confirm it. */
export function stripeConfig(): StripeConfig | null {
  const e = env();
  if (!e.STRIPE_SECRET_KEY || !e.STRIPE_WEBHOOK_SECRET || !e.STRIPE_PRICE_STUDIO || !e.STRIPE_PRICE_AGENCY) return null;
  return {
    secretKey: e.STRIPE_SECRET_KEY,
    webhookSecret: e.STRIPE_WEBHOOK_SECRET,
    prices: { studio: e.STRIPE_PRICE_STUDIO, agency: e.STRIPE_PRICE_AGENCY },
    apiBase: e.STRIPE_API_BASE,
  };
}
