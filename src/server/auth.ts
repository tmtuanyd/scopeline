import "server-only";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { nextCookies } from "better-auth/next-js";
import { z } from "zod";
import { ownerDb } from "./db/client";
import * as schema from "./db/schema";
import { env } from "./env";

/**
 * Starts a session for a sample person without a password. Server-only: it has no HTTP route, so the
 * decision about who may call it stays in demo/enter.ts.
 */
const demoSessions = {
  id: "demo-sessions",
  endpoints: {
    startDemoSession: createAuthEndpoint.serverOnly({ method: "POST", body: z.object({ userId: z.string() }) }, async (ctx) => {
      const user = await ctx.context.internalAdapter.findUserById(ctx.body.userId);
      if (!user) throw ctx.error("NOT_FOUND");
      const session = await ctx.context.internalAdapter.createSession(user.id);
      await setSessionCookie(ctx, { session, user });
      return ctx.json({ userId: user.id });
    }),
  },
} satisfies BetterAuthPlugin;

function createAuth() {
  return betterAuth({
    appName: "Scopeline",
    baseURL: env().APP_URL,
    // The app answers on both addresses, and links to the first one are already out there.
    trustedOrigins: ["https://scopeline.swellmade.dev", "https://scopeline-seven.vercel.app"],
    secret: env().BETTER_AUTH_SECRET,
    database: drizzleAdapter(ownerDb(), {
      provider: "pg",
      schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification, rateLimit: schema.authRateLimit },
    }),
    emailAndPassword: { enabled: true, minPasswordLength: 10 },
    // Counted in Postgres so the limit holds across server instances.
    rateLimit: { enabled: process.env.NODE_ENV === "production", storage: "database", window: 60, max: 60 },
    telemetry: { enabled: false },
    // nextCookies must stay last: it copies the cookies set by the others into the server action response.
    plugins: [demoSessions, nextCookies()],
  });
}

let cached: ReturnType<typeof createAuth> | null = null;

export function auth(): ReturnType<typeof createAuth> {
  cached ??= createAuth();
  return cached;
}
