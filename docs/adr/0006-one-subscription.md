# 6. One subscription per workspace

Status: accepted

## Context

A workspace could pay for two subscriptions at once, in two ways:

- **Two tabs.** Each click on a plan made a new checkout page, and Stripe keeps a page payable for a day. Paying on both gave two subscriptions.
- **Paying again too soon.** The app only knew about a payment once its webhook had arrived. Until then it offered a new checkout.

Each checkout also made its own Stripe customer, so nothing in Stripe connected the two. Some customers may already be paying twice.

## Preventing it

Options:

1. **A unique constraint in our database.** The row is already unique per workspace. The second subscription exists in Stripe, where our constraint does not reach.
2. **Stripe's own setting that limits a customer to one subscription.** It lives in the dashboard, outside the code and its tests.
3. **One Stripe customer per workspace and at most one payable page, with Stripe asked each time.**

Option 3. While holding the workspace's checkout lock, the app closes the workspace's subscription checkouts across its current and historical Stripe customers, then asks Stripe for a subscription that has not ended, and only then makes a new page. The order matters: the other way round, a payment between the two steps would go unseen. If a page cannot be closed because it is being paid, no new page is made and the visitor is told that a payment is in progress. These transactions have a small connection pool of their own, so that a slow Stripe cannot take the connections that pages need. A second click at the same time is refused at once instead of queueing: each one in the queue would hold a database connection while Stripe answers, and that slowed down every other request.

New checkout sessions carry the workspace ID. Older sessions are matched by their exact billing return URL. An event for an ended subscription cannot replace the checkout customer when no subscription is live.

The webhook now locks the workspace's plan. When it sees a second live subscription it keeps the plan of the better one and logs an error, so the end of one no longer switches off a workspace that still pays for the other. When the subscription it follows ends, it asks Stripe whether another one still names the workspace.

## Repairing it

`npm run billing:repair` shows what it would do. With `-- --apply` it does it.

- **Which one is kept:** one that is paid up, that the customer has not asked to end, on the higher plan, and then the older one. The higher plan, so nobody loses something they pay for. When the cheaper plan was bought last or the two prices have the same start timestamp, the customer may have wanted to pay less, so a person asks them.
- **What is refunded:** every payment on the other subscription for time after the kept one started. Earlier months were not paid twice. A month that overlaps only in part is refunded in full.
- **Crashes:** the decision is stored before anything is cancelled. After the cancellation Stripe shows one subscription, so without that row the next run would not see that a refund is missing.
- **No second refund:** Stripe keeps idempotency keys for about a day, so they only cover quick repeats. The rule that always holds is that each refund returns what is left of its payment. When nothing is left, there is nothing to send, and Stripe would refuse it.
- **Left for a person:** a workspace that has been deleted, no subscription that is paid up, a disputed payment (the bank may have returned the money already), and a payment made outside Stripe.

If a Stripe workspace fell back to Solo with no subscription ID, the script also checks for a single surviving paid subscription. Apply rechecks the customer under both locks and restores access without issuing a Stripe write. An interrupted return that crossed a renewal shows up as a manual invoice review.

Run it once after the fix is live, and again a day later. Pages opened before the fix can be paid until then; the first run closes those that have no customer.

## Checked against Stripe

`npm run test:stripe` runs the same promises against a Stripe sandbox, with a real browser paying on Stripe's checkout page. On the old code all four checkout cases failed, three of them with two live subscriptions. On the new code all four pass. When the old page is being paid at that very moment, Stripe refuses to close it and the new attempt is turned down.

The repair settled 20 customers there although its process was killed twice. Read back from Stripe, each had one refund of the full 49.00 and one live subscription. The run also showed a case the stand-in had not: a workspace that no longer exists but still pays.

Not run against Stripe: renewals over several months and a dispute. Those are covered by the stand-in.

## Costs

- Choosing a plan holds one checkout connection while Stripe responds. Checking for duplicates can require an extra listing for each earlier customer.
- The repair reads every subscription in the account. Stripe's search would be quicker, but its index can be a minute behind.
- One more table, closed to the app's roles.

## Not covered

- Live keys. The app accepts Stripe test keys only, so the repair does too.
- A subscription made by hand in the Stripe dashboard. The webhook logs it if it names a workspace.
- Refunds for customers who paid twice in the past but have already ended one subscription themselves.
- Money taken from a customer's credit balance.
- A refund that Stripe accepts and the bank rejects days later. Stripe reports it in the dashboard.
