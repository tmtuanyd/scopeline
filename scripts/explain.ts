/**
 * Prints what the main reads cost on a filled database, with and without the index each one relies on.
 * Everything happens in one transaction that is rolled back: `npm run db:explain`.
 */
import { Client } from "pg";

const TENANTS = 200;
const PROJECTS = 10;
const TASKS = 60;
const ENTRIES = 5;
/** The tenant that is measured: ten people logging five entries a day for about two and a half years. */
const BUSY = 7;
const BUSY_ENTRIES = 50;

const LOAD = `
insert into organizations (id, slug, name) select md5('o' || o)::uuid, 'explain-' || o, 'Tenant ' || o from generate_series(1, ${TENANTS}) o;
insert into "user" (id, name, email) select 'explain-' || o, 'Person ' || o, 'explain-' || o || '@example.com' from generate_series(1, ${TENANTS}) o;
insert into memberships (id, org_id, user_id, role) select md5('m' || o)::uuid, md5('o' || o)::uuid, 'explain-' || o, 'owner' from generate_series(1, ${TENANTS}) o;
insert into clients (id, org_id, name) select md5('c' || o)::uuid, md5('o' || o)::uuid, 'Client' from generate_series(1, ${TENANTS}) o;
insert into projects (id, org_id, client_id, name) select md5('p' || o || '-' || p)::uuid, md5('o' || o)::uuid, md5('c' || o)::uuid, 'Project ' || p
  from generate_series(1, ${TENANTS}) o, generate_series(1, ${PROJECTS}) p;
insert into scope_items (id, org_id, project_id, position, title, price_minor, budget_minutes)
  select md5('s' || o || '-' || p || '-' || s)::uuid, md5('o' || o)::uuid, md5('p' || o || '-' || p)::uuid, s, 'Item ' || s, 100000, 6000
  from generate_series(1, ${TENANTS}) o, generate_series(1, ${PROJECTS}) p, generate_series(0, 5) s;
insert into tasks (id, org_id, project_id, scope_item_id, title, status, position, estimate_minutes)
  select md5('t' || o || '-' || p || '-' || k)::uuid, md5('o' || o)::uuid, md5('p' || o || '-' || p)::uuid, md5('s' || o || '-' || p || '-' || k % 6)::uuid,
    'Task ' || k, (enum_range(null::task_status))[k % 4 + 1], k, 480
  from generate_series(1, ${TASKS}) k, generate_series(1, ${PROJECTS}) p, generate_series(1, ${TENANTS}) o;
insert into time_entries (id, org_id, task_id, membership_id, minutes, spent_on)
  select gen_random_uuid(), org_id, id, md5('m' || replace(o.slug, 'explain-', ''))::uuid, 60, date '2024-01-01' + (random() * 900)::int
  from tasks t join lateral (select slug from organizations where organizations.id = t.org_id and slug like 'explain-%') o on true,
    generate_series(1, case when o.slug = 'explain-${BUSY}' then ${BUSY_ENTRIES} else ${ENTRIES} end);
`;

const project = `md5('p${BUSY}-3')::uuid`;
const org = `md5('o${BUSY}')::uuid`;
const recent = `select e.id, t.title from time_entries e join tasks t on t.org_id = e.org_id and t.id = e.task_id where e.org_id = ${org}`;
const QUERIES = [
  { name: "Board of one project", index: "tasks_board_idx", text: `select * from tasks where project_id = ${project} order by position, id` },
  {
    name: "Hours per scope item",
    index: "time_entries_task_idx",
    text: `select t.scope_item_id, sum(e.minutes) from tasks t join time_entries e on e.org_id = t.org_id and e.task_id = t.id where t.project_id = ${project} group by 1`,
  },
  { name: "Latest 50 time entries", index: "time_entries_recent_idx", text: `${recent} order by e.spent_on desc, e.id desc limit 50` },
  {
    name: "50 entries from the middle of the history",
    index: "time_entries_recent_idx",
    text: `${recent} and (e.spent_on, e.id) < (date '2025-03-01', ${org}) order by e.spent_on desc, e.id desc limit 50`,
  },
];

type Plan = { "Node Type": string; "Index Name"?: string; Plans?: Plan[] };
type Explained = { Plan: Plan & { "Shared Hit Blocks": number; "Shared Read Blocks": number }; "Execution Time": number };

const indexesIn = (plan: Plan): string[] => [...(plan["Index Name"] ? [plan["Index Name"]] : []), ...(plan.Plans ?? []).flatMap(indexesIn)];

const db = new Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

/** The median of five runs, as the role and with the settings the app uses, so the policies are part of the plan. */
async function explain(query: string): Promise<{ ms: number; pages: number; indexes: string[] }> {
  await db.query(`select set_config('role', 'scopeline_staff', true), set_config('app.org_id', ${org}::text, true), set_config('app.role', 'owner', true)`);
  const runs: Explained[] = [];
  for (let run = 0; run < 5; run += 1) {
    const { rows } = await db.query<{ "QUERY PLAN": [Explained] }>(`explain (analyze, buffers, format json) ${query}`);
    if (rows[0]) runs.push(rows[0]["QUERY PLAN"][0]);
  }
  await db.query("reset role");
  const [median] = runs.toSorted((a, b) => a["Execution Time"] - b["Execution Time"]).slice(2);
  if (!median) throw new Error("No plan came back");
  return { ms: median["Execution Time"], pages: median.Plan["Shared Hit Blocks"] + median.Plan["Shared Read Blocks"], indexes: [...new Set(indexesIn(median.Plan))] };
}

try {
  await db.query("begin");
  await db.query(LOAD);
  for (const table of ["organizations", "projects", "scope_items", "tasks", "time_entries"]) await db.query(`analyze ${table}`);
  const perTenant = PROJECTS * TASKS;
  const entries = perTenant * (ENTRIES * (TENANTS - 1) + BUSY_ENTRIES);
  console.log(`${TENANTS} tenants, ${(perTenant * TENANTS).toLocaleString("en")} tasks, ${entries.toLocaleString("en")} time entries, ${(perTenant * BUSY_ENTRIES).toLocaleString("en")} of them in the measured tenant\n`);
  console.log("| Read | With index | Without | Plan uses |\n| --- | --- | --- | --- |");
  const show = ({ ms, pages }: { ms: number; pages: number }) => `${ms.toFixed(2)} ms, ${pages} pages`;
  for (const { name, index, text } of QUERIES) {
    const kept = await explain(text);
    await db.query("savepoint without");
    await db.query(`drop index ${index}`);
    const dropped = await explain(text);
    await db.query("rollback to savepoint without");
    console.log(`| ${name} | ${show(kept)} | ${show(dropped)} | ${kept.indexes.join(", ")} |`);
  }
} finally {
  await db.query("rollback").catch(() => {});
  await db.end();
}
