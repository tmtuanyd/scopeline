# 1. Tenant isolation with row-level security and a role per transaction

Status: accepted

## Context

Several agencies share one database, and an agency's clients sign in to the same application. A forgotten `where` must not show one agency's work to another, or an agency's margin to its client.

## Options

1. **Filter in the code only.** Simple and fast to write. One missed condition is a leak.
2. **A schema or database per tenant.** Strong separation. Migrations, connections and the throwaway demo workspaces all multiply.
3. **Row-level security with a separate, limited login.** The application cannot bypass the policies at all. It needs a second connection string and a second pool, which many hosted databases and preview environments make awkward.
4. **Row-level security with one login that drops to a limited role in each transaction.**

## Decision

Option 4, together with checks in the code. `withActor` sets the role and the identity with `set_config(…, true)`, which PostgreSQL undoes at the end of the transaction. The client role also has column grants, so it cannot select hours or internal notes whatever the query says.

## Costs

- Every tenant query runs in a transaction and pays one extra round trip.
- Permissions exist twice: in `src/domain/permissions.ts` and as policies. The integration tests cross both, table by table.
- The login owns the tables, so code that executes attacker-written SQL could reset the role. All queries are parameterised, and only listed files may import the owner's connection. This is defence against mistakes more than against a takeover.

## Revisit when

The app handles data that needs protection from a compromised application server. Then the login should become a role that cannot reset itself to the owner, with migrations running under another user.
