/**
 * Runs a command with a migrated database: `tsx scripts/with-db.ts [--test] <command> [args]`.
 * Uses DATABASE_URL when it is set. Otherwise starts a Postgres server from node_modules in .postgres/.
 */
import EmbeddedPostgres from "embedded-postgres";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { runMigrations } from "./migrate";

const PORT = 54341;
const DATA_DIR = fileURLToPath(new URL("../.postgres", import.meta.url));

const args = process.argv.slice(2);
const isTest = args[0] === "--test";
const [command, ...commandArgs] = isTest ? args.slice(1) : args;
if (!command) throw new Error("Usage: tsx scripts/with-db.ts [--test] <command> [args]");

function isListening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1");
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => resolve(false));
  });
}

async function startLocalPostgres(): Promise<EmbeddedPostgres | null> {
  // Another terminal is already running it: share that server and leave stopping it to its owner.
  if (await isListening(PORT)) return null;
  const server = new EmbeddedPostgres({
    databaseDir: DATA_DIR,
    port: PORT,
    user: "postgres",
    password: "postgres",
    persistent: true,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    onLog: () => {},
  });
  if (!existsSync(`${DATA_DIR}/PG_VERSION`)) await server.initialise();
  await server.start();
  return server;
}

/** The app's login is an ordinary role, as on hosted Postgres. A superuser would hide permission mistakes. */
async function ensureDatabase(name: string): Promise<string> {
  const admin = new Client({ host: "127.0.0.1", port: PORT, user: "postgres", password: "postgres", database: "postgres" });
  await admin.connect();
  try {
    const role = await admin.query("select from pg_roles where rolname = 'scopeline_owner'");
    if (role.rowCount === 0) await admin.query("create role scopeline_owner login createrole password 'scopeline'");
    const database = await admin.query("select from pg_database where datname = $1", [name]);
    if (database.rowCount === 0) await admin.query(`create database ${name} owner scopeline_owner`);
  } finally {
    await admin.end();
  }
  return `postgres://scopeline_owner:scopeline@127.0.0.1:${PORT}/${name}`;
}

const server = process.env.DATABASE_URL ? null : await startLocalPostgres();
const databaseUrl = process.env.DATABASE_URL ?? (await ensureDatabase(isTest ? "scopeline_test" : "scopeline"));
let exitCode = 1;
try {
  await runMigrations(databaseUrl);
  const child = spawn(command, commandArgs, {
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      // The local test database persists across runs and each suite provisions fresh tenants.
      ...(isTest && { DEMO_MAX_WORKSPACES: process.env.DEMO_MAX_WORKSPACES ?? "10000" }),
      APP_URL: process.env.APP_URL ?? "http://localhost:4104",
      BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "local-development-only-secret-0123456789",
      // Every local visit comes from the same address, so the public limit would lock the developer out.
      DEMO_PER_IP_PER_HOUR: process.env.DEMO_PER_IP_PER_HOUR ?? "1000",
    },
  });
  // Ctrl+C reaches the child directly; staying alive here lets Postgres shut down after it.
  process.on("SIGINT", () => {});
  process.on("SIGTERM", () => child.kill("SIGTERM"));
  exitCode = await new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
} finally {
  await server?.stop();
}
process.exitCode = exitCode;
