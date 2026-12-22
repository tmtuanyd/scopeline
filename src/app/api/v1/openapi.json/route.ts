import { openApiDocument } from "@/server/api/openapi";
import { env } from "@/server/env";

export function GET(): Response {
  return Response.json(openApiDocument(env().APP_URL), { headers: { "cache-control": "public, max-age=300" } });
}

export const dynamic = "force-dynamic";
