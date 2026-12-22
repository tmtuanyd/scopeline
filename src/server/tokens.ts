import { createHash, randomBytes } from "node:crypto";

/** Invite links and API keys are 256 random bits. Only the hash is stored, so a database leak reveals none. */
export function newToken(prefix: "inv" | "slk"): { token: string; hash: string } {
  const token = `${prefix}_${randomBytes(32).toString("base64url")}`;
  return { token, hash: hashToken(token) };
}

export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");
