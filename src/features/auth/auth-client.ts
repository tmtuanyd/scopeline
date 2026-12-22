import { createAuthClient } from "better-auth/react";

/** Used in the browser so that sign-in passes Better Auth's own rate limit on its HTTP routes. */
export const authClient = createAuthClient();
