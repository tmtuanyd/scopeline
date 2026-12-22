import "server-only";
import { z } from "zod";
import { errorBody, LIMIT_PER_MINUTE, type Operation } from "./operation";
import { operations } from "./operations";

type JsonSchema = Record<string, unknown>;

/** `io: "input"` describes what a caller sends, before defaults are filled in. */
const toSchema = (schema: z.ZodType, io: "input" | "output"): JsonSchema => {
  const { $schema: _draft, $defs, ...rest } = z.toJSONSchema(schema, { io, target: "openapi-3.0", unrepresentable: "any" });
  void $defs;
  return rest;
};

function parameters(operation: Operation): JsonSchema[] {
  const from = (schema: z.ZodType, where: "path" | "query") => {
    const { properties = {}, required = [] } = z.toJSONSchema(schema, { io: "input", target: "openapi-3.0" });
    return Object.entries(properties).map(([name, property]) => {
      const { description, ...rest } = typeof property === "object" ? property : {};
      return { name, in: where, required: where === "path" || required.includes(name), ...(description ? { description } : {}), schema: rest };
    });
  };
  return [...from(operation.params, "path"), ...from(operation.query, "query")];
}

function describe(operation: Operation): JsonSchema {
  const success = operation.response
    ? { [operation.method === "POST" ? "201" : "200"]: { description: "Success", content: { "application/json": { schema: toSchema(operation.response, "output") } } } }
    : { "204": { description: "Done, no content" } };
  return {
    operationId: operation.id,
    tags: [operation.tag],
    summary: operation.summary,
    description: `Needs the \`${operation.permission}\` permission.`,
    parameters: parameters(operation),
    ...(operation.body ? { requestBody: { required: true, content: { "application/json": { schema: toSchema(operation.body, "input") } } } } : {}),
    responses: { ...success, default: { description: "The error contract", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } } },
  };
}

export function openApiDocument(serverUrl: string): JsonSchema {
  const paths: Record<string, JsonSchema> = {};
  for (const operation of Object.values(operations)) {
    paths[operation.path] = { ...paths[operation.path], [operation.method.toLowerCase()]: describe(operation) };
  }
  return {
    openapi: "3.0.3",
    info: {
      title: "Scopeline API", version: "1.0.0",
      description: `Projects, scope items, time entries and change orders of one workspace. A key acts as the person who created it. Limit: ${LIMIT_PER_MINUTE} requests a minute per key.`,
    },
    servers: [{ url: `${serverUrl}/api/v1` }],
    security: [{ apiKey: [] }],
    paths,
    components: { securitySchemes: { apiKey: { type: "http", scheme: "bearer" } }, schemas: { Error: toSchema(errorBody, "output") } },
  };
}
