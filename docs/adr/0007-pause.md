# 7. Pausing a paid plan

Status: accepted

## Context

A workspace can pause its paid plan for 1, 2 or 3 months and come back any day. Meanwhile nothing is charged and everything is read-only. No paid day may be lost or sold twice.

## How the money stops

Options:

1. **Stripe's `pause_collection`.** The billing months run on during the pause, so the paid days run out in it.
2. **Cancel, give credit, and subscribe again on return.** Someone who stays away needs a job that subscribes them on the right day, and each step can fail between two others.
3. **Move the next charge.** One request sets the subscription's `trial_end` to the end of the pause plus the days that are already paid.

Option 3. Stripe charges nothing before that date and one normal month on it. Coming back early sets the date to now plus the same unused time, which is kept in seconds. A pause that runs out needs no job and no webhook: the workspace opens when `paused_until` has passed, and Stripe charges when the paid days are used up.

Before changing Stripe, we wait for workspace transactions to finish and commit the subscription ID in `pending_pause_id`. New workspace transactions are read-only while this field is set. Stripe saves the pause end, unused seconds and original price alongside the new charge date. A fresh read clears the marker in the same transaction that saves the result. If the process dies, a webhook or the next workspace request can reconcile under the checkout lock.

## How the workspace becomes read-only

Workspace services use `withActor()`. For a paused workspace that transaction is now read-only, so Postgres refuses any write to any table, also from a service that is written next year. The server actions and the API refuse earlier with a clear message (`423`, code `paused`), and the screens hide or switch off what would be refused. Accepting an invite does not go through `withActor()` and has its own check.

## Choices where the request left room

| Case | Choice | Why |
| --- | --- | --- |
| Pausing again and again | Once per paid month | Pausing every evening would otherwise cut the price by half |
| Missing Stripe configuration | Disable changes for workspaces with Stripe history | A local demo pause would leave the charge in place |
| Unpaid invoice | No pause while any Stripe customer of the workspace has an open, draft or uncollectible invoice, or a failed payment | A renewal is a draft for an hour in Stripe, and it is owed already |
| Upgrade that is not billed yet | No pause until the next payment | Stripe would charge it at the moment of the pause |
| The last hour before a renewal | Wait until it is through | The new invoice could appear between our look and our change |
| Plan already set to end | Undo that first | The two wishes contradict each other |
| Two live subscriptions | No pause until they are repaired | The other one would go on charging |
| A repair that would end a subscription with kept days | Left for a person | The refund looks at invoice periods, and the kept days lie outside them |
| Second tab with another length | The first pause stands | Come back and pause again would be a different decision |
| Changing the plan while paused or on the kept days | Wait for the next payment. Cancelling and changing the card always work | Days paid at $49 would otherwise become days on the $149 plan. If an old portal tab changes the price anyway, the plan that was paid for stays until the next payment |
| Cancelling during a pause | The plan ends after the pause and the kept days | They are paid for |
| Joining by invite, removing a member, deleting an API key | Not while paused | "Nobody can change anything". An owner can come back at once. An invite still expires after 7 days |
| "Last used" on an API key | Frozen | Even a rejected request must leave the key unchanged |
| Months | Same date, or the last day of a shorter month, in UTC | 31 January and one month is 28 February |

Stripe's customer portal has two settings that get around all this: its own pause button, and a plan change that ends the trial and charges at once. The app corrects both in the portal's default settings before it pauses or opens a portal. An existing portal tab has only been simulated. The app keeps the original entitlement during the trial even if the price changes.

## Not covered

- Recovery restores the unused seconds if the return went through and the trial is still running. If another subscription has taken over or Stripe has already rolled into another period, access reopens and the repair report records the original duration for manual reconciliation.
- Someone who changes `trial_end` by hand in the Stripe dashboard changes the pause with it.
- Stripe may email customers that a "trial" is ending. The text can be changed in the dashboard.
- Reminder delivery requires a configured sender and a verified workspace owner. No email goes out by default.
- The pause has not run for a whole month on Stripe. See `ANSWERS.md` for what was run.
