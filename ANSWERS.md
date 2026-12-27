# Round 2

## Your three questions

I went back to the Round 1 code and tried all three. I could reproduce each one.

**1. What happens when A ends and B is still running?**

He gets Solo for free in the app and keeps paying for B every month. The webhook saw that A had ended and put him on Solo without checking for another subscription. By then the repair script couldn't help either. It only looked for workspaces with two or more live subscriptions, and he was down to one.

I changed the webhook in `src/server/billing/stripe.ts` to remember both Stripe customers and check their subscriptions when A ends. That matters when Stripe hasn't indexed B yet. For customers already on Solo, `src/server/billing/repair.ts` can now reconnect B without waiting for the next payment. I tested that with fake Stripe. I haven't run the repair on customer data.

**2. He bought Agency first, then Studio. Which one does the script keep?**

The ranking in `byWorthKeeping` in `src/server/billing/stripe.ts` kept Agency, refunded the $49 he spent on Studio and left him with another $149 bill coming next month.

I'd assumed keeping the more expensive plan was the safest choice because he wouldn't lose any features. I missed the obvious reason for buying Studio second. He might have been trying to cut his bill.

The repair script in `src/server/billing/repair.ts` now leaves both subscriptions alone in that case and flags the workspace so we can ask him which one he wants. If Stripe timestamps both purchases in the same second, I can't tell which came first, so I ask then too.

**3. Can someone still open their board while 50 people are buying plans?**

In Round 1 they waited five seconds and got an error. My original test had one person clicking over and over in the same workspace. I only saw the problem once I tried it across different workspaces. Each checkout held a database connection while it waited for Stripe, and we had ten connections for the whole app.

I moved checkout in `src/server/billing/index.ts` to a separate pool in `src/server/db/client.ts`. With 50 workspaces and a five-second delay per Stripe request, the queries for the board took under half a second in the integration test. All 50 first-time buyers got checkout pages. The last ones waited about 50 seconds. I repeated the test with 50 existing subscribers. All 50 got a portal session, and the board queries stayed under half a second. These tests stop at the redirect, before anyone pays.

## How pausing works

Say you have ten days left on Studio and pause for three months. If you come back next Friday, you still have ten days of Studio from Friday. If you stay away the full three months, those ten days start when the workspace reopens automatically.

You can pause for one, two or three months from Billing. Everyone keeps read access. The app hides or disables editing controls, and Postgres runs workspace transactions in read-only mode so the same rule applies to API requests. Invite links keep their original seven-day expiry. You can use one after the workspace reopens if it's still valid.

I limited pauses to once per paid month because otherwise you could pause every evening and come back every morning. I also held off on plan changes until the next payment. Those ten days were paid for at the Studio rate, so switching to Agency halfway through would give you the upgrade for free. You can still cancel.

An unpaid invoice, a failed payment or a renewal in progress blocks a pause. If two subscriptions are still running, we need to sort that out first or the second one will keep charging.

I wrote up the Stripe details in [ADR 0007](docs/adr/0007-pause.md).

## What the AI got wrong

Claude Code wrote most of the code. The Round 1 tests passed even with all three problems above. The board test in particular gave me more confidence than it should have.

One thing I caught in the Stripe sandbox was a second pause button in the customer portal. It was enabled, so customers could skip the rules I'd just added. The app now turns it off. I also had to change the repair script because Stripe calls a paused subscription `trialing` and the script expected `active`.

I used Codex for a second review and for the follow-up fixes and tests. We could miss an unpaid invoice on an older Stripe customer record, a repair could overwrite a pause, and cancelling the wrong subscription during repair could cost someone days they'd already paid for.

## What I verified

Before the last round of fixes I tested against the Stripe sandbox with a test card and real webhooks. I paid for Studio, chose a three-month pause, checked that the API refused a write and came back early. Clicking several times at once gave me one pause and one return.

I couldn't advance Stripe's clock with my key, so I shortened the remaining paid time to a few seconds. I saw one $49 draft invoice when that time ran out. I didn't verify the final card charge. I haven't watched a full month-long pause expire on Stripe.

I also checked that an unpaid invoice blocked a pause, cancelling preserved the remaining days, and repair kept the paused subscription and refunded the duplicate in the case I tested. I reran the first scenario above and the full Round 1 suite, including the 20-customer repair where I killed the script twice.

On a later sandbox run, five tests passed before I hit the key's 1,000-request limit. The 20-customer repair had no unfinished rows, but I couldn't finish checking the refunds on Stripe. The pause suite didn't get past setup.

I tested the latest changes with fake Stripe, including a late cancellation arriving between two checkouts, returning early after scheduling cancellation, and recovering after a crash. I also haven't verified on Stripe what happens if someone changes plans in a portal tab they opened before pausing. I expect the trial to continue without an immediate charge.

## What's still open

If the server dies during a pause or return, the next workspace request checks Stripe. Until we can confirm the result, you can read but can't save changes. I simulated a two-day outage after Stripe accepted a return. The app gave those two days back on recovery. If a different subscription has taken over or a new invoice has already been issued, the repair report flags the account for a person to check before making any adjustment.

I tested the reminder with a fake mailer. It needs a configured sender and a verified owner email. The current signup flow doesn't verify email addresses. I also added Stripe tests for a full month on a test clock and a paid renewal. I haven't run those against Stripe.
