# Architecture

One Next.js application and one PostgreSQL database. There is no queue, cache or second service, because nothing here needs one yet.

```mermaid
flowchart TB
  staff["Agency browser"] --> proxy
  client["Client browser"] --> proxy
  script["Script with an API key"] --> proxy
  stripe["Stripe"] --> hook

  proxy["src/proxy.ts<br/>request id, content security policy"]
  proxy --> pages["Pages<br/>src/app/w, src/app/portal"]
  proxy --> actions["Server actions<br/>src/features/*/actions.ts"]
  proxy --> api["REST operations<br/>src/server/api"]
  proxy --> hook["Stripe webhook<br/>src/app/api/stripe/webhook"]

  pages --> services
  actions --> services
  api --> services
  services["Services<br/>src/server/services"] --> authorize["authorize()<br/>src/domain/permissions.ts"]
  services --> domain["Pure domain logic<br/>src/domain"]
  services --> actor["withActor()<br/>src/server/db/client.ts"]
  hook --> billing["src/server/billing"]
  services --> billing

  actor -- "role scopeline_staff or scopeline_client" --> rls["Row-level security, column grants, guard triggers"]
  billing -- "table owner" --> db
  rls --> db[("PostgreSQL")]
```

## Layers

| Folder | Holds | Rule |
| --- | --- | --- |
| `src/domain` | Money, forecast, permissions, plan limits, board moves, input schemas | No framework or storage imports; ESLint enforces it |
| `src/server/services` | One function per use case | Takes an actor, calls `authorize`, then opens its transaction |
| `src/server/api` | REST operations and the OpenAPI document | One definition gives the handler and its documentation |
| `src/features` | Screens and their server actions | Calls services, never the database |
| `src/app` | Routes | Finds the actor, loads data, renders |

## The path of a write

A member drags a card. The browser shows the move at once and calls the `moveTask` action.

1. `staffAction` (`src/server/action.ts`) finds the session and the membership for the workspace in the address, applies the write limit and parses the input with its zod schema.
2. The service checks `task:manage`, opens a transaction with `withActor` and takes the project's board lock.
3. `withActor` switches the transaction to `scopeline_staff` and sets the tenant, user and role in transaction-local settings. The policies read those settings. Commit or rollback undoes them, so a pooled connection carries nothing over.
4. The order of the column is rewritten in one statement and the page is revalidated.
5. The answer is an `ActionResult`: data, or an error with a code, a message for people, the invalid fields and the request id. The REST API maps the same codes to HTTP statuses.

## Who connects as what

The app has one `DATABASE_URL`, for the user that owns the tables. Tenant work drops to a role that owns nothing. Code that runs before a tenant is known (sign-in, invites, API key lookup, demo set-up, webhooks) uses the owner's connection through `ownerDb()`. ESLint keeps the list of files that may import it.

| Role | Used for | Sees |
| --- | --- | --- |
| `scopeline_staff` | Owners and members | Their tenant's rows; rates only as owner |
| `scopeline_client` | Client contacts | Granted columns only, of their own projects, without drafts |
| Table owner | The files listed in `eslint.config.mjs` | Everything |

## Data

```mermaid
erDiagram
  organizations ||--o{ memberships : has
  organizations ||--o{ clients : has
  clients ||--o{ projects : pays_for
  projects ||--o{ scope_items : agrees
  scope_items ||--o{ tasks : contains
  tasks ||--o{ time_entries : takes
  projects ||--o{ change_orders : changes
  change_orders ||--|{ change_order_versions : "is proposed as"
  change_order_versions ||--o{ change_order_lines : lists
  change_order_versions |o--o{ scope_items : "last changed"
  projects ||--o{ requests : receives
  memberships ||--o{ cost_rates : costs
```

Every tenant table repeats `org_id`, and foreign keys include it, so a row cannot refer to another tenant even if the application is wrong. Money is an integer number of minor units, time is whole minutes.
