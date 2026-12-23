# 4. Stripe webhooks are signals, not data

Status: accepted

## Context

Stripe delivers events at least once and in any order. The plan decides what a workspace may do, so a repeated or late event must not change it wrongly. The app also has to run without a Stripe account.

## Options

1. **Apply the payload of each event.** An old "updated" that arrives after "deleted" brings the plan back.
2. **Apply the payload if its timestamp is newer.** Stripe's timestamps have a resolution of one second, and events in the same second are common.
3. **Use the event only to learn that something changed, and read the subscription from Stripe.**

## Decision

Option 3. The event id is inserted in the same transaction as the effect, so a repeat finds it and stops, and a failure records nothing and is delivered again. An advisory lock per subscription puts simultaneous events in line before the state is read.

Billing sits behind one interface with one method, `changePlan`. Stripe is used when all four variables are set and only with test keys. Otherwise a built-in provider changes the plan immediately, and the page says that it is a demo. The plan limits are the same code in both cases.

## Costs

- A request to Stripe while a transaction is open. It has a timeout of 8 seconds and no retry, since Stripe retries for us.
- The lock is per subscription. Two checkouts completed in parallel would create two subscriptions, and the workspace would follow the one that changed last.

## Revisit when

The volume of events makes the open transaction a problem. The route would then only store the event, and a worker would process it.
