# 2. Change orders are versions that lock when sent

Status: accepted

## Context

A client approves a price. Later, both sides must be able to see exactly what was approved. Meanwhile the agency may be editing or withdrawing the same change order, and the client may click twice.

## Options

1. **One row per change order, edited in place, with a history table.** The history is a copy that can drift from the row.
2. **Event sourcing.** Everything is recorded by design, and every read needs a projection. Too much machinery for one workflow.
3. **Immutable versions.** The terms live on a version; changing a sent proposal means withdrawing it and drafting the next.

## Decision

Option 3. At most one version per change order can be open, which a partial unique index guarantees. Approval is a conditional update, `… where status = 'sent'`: of any number of simultaneous attempts one gets the row, and the rest are told what happened. The scope update and the audit entry are in the same transaction, and budgets are added in SQL, so two approvals on one item both count.

Triggers refuse to change sent terms or agreed scope, for every role including the table owner. A scope item can only change if the row names the approved version that changed it.

## Costs

- Rules live in triggers, where they are harder to find than code. `drizzle/0001_security.sql` holds all of them, with error codes the tests check.
- A typo in a sent change order needs a new version.

## Revisit when

Change orders need several approvers or partial approval. The version would then need approvals as rows of their own.
