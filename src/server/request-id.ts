import "server-only";
import { headers } from "next/headers";

/** Set by proxy.ts on every request and returned in every response and error. */
export async function requestId(): Promise<string> {
  return (await headers()).get("x-request-id") ?? "none";
}
