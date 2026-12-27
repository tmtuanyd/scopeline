# Technical tasks

The work as it was cut up, with what "done" means and how it was checked. Status is what is true in this repository today.

## Frontend

### FE-1 Lane chart: scope against budget
Goal: see in one look which items cross the agreed line.
- All agreed budgets line up as one line; hours used, forecast and overrun are told apart by pattern as well as colour.
- Each lane opens to its calculation in words with its own numbers.
- Readable at 390px and in both themes; the numbers are also text.

Verified by unit tests of the geometry (`src/domain/lanes.test.ts`), axe in both themes and screenshots at 1440px and 390px. **Done.**

### FE-2 Board with optimistic moves
Goal: a move is instant and never silently lost.
- The card lands at once. A refused move goes back alone, says so and offers a retry.
- Other pending moves stay where they are.

Verified by unit tests of overlapping failures (`src/domain/domain.test.ts`) and a browser test that cuts the connection (`tests/e2e/board.spec.ts`). **Done.** Live updates from teammates are not part of it.

### FE-3 Accessible drag and drop
Goal: the board works without a mouse.
- Pick up, move, drop and cancel with the keyboard, with spoken positions.
- A move menu on every card does the same without dragging.
- Swiping still scrolls the board on a phone; a short hold picks up a card.

Verified by a browser test for keyboard and mouse. The test found two bugs that are now fixed: the tilt of the lifted card made the right arrow stay in its own column, and the first announcement was cut off. **Done.** Not tried with a real screen reader or on a real phone.

### FE-4 Interface that follows permissions
Goal: nobody is offered an action the server will refuse.
- Buttons and sections read the same permission table the services enforce.
- Margin is absent from the response, not hidden with CSS.

Verified by integration tests of what services return per role, and a browser test that searches the portal's HTML for internal fields. **Done.**

### FE-5 Client portal
Goal: a formal page a client can trust.
- Prices, progress and decisions only. Approval names the amount and who signs.

Verified by the main-flow browser test. **Done.**

### FE-6 Performance budget
Goal: growth in JavaScript is a decision.
- CI fails when a first visit loads more than the budget or shifts by 0.1 or more.

Verified in `tests/e2e/quality.spec.ts`; results in [quality](quality.md). **Done.** Interaction latency is not measured.

## Backend

### BE-1 Tenant isolation
Goal: no query can cross tenants or show a client internal data.
- Every table has row-level security; app roles own nothing and cannot bypass it.
- Foreign keys include the tenant.
- Another tenant's ids answer exactly like ids that do not exist.

Verified by `tests/integration/isolation.test.ts`. Weakening one policy and one grant by hand made four tests fail, so the tests do notice. **Done.**

### BE-2 Change-order concurrency
Goal: an approval counts exactly once, against exactly the terms the client read.
- Ten simultaneous approvals apply once. Withdrawing and approving at once has one winner.
- Two approvals that extend the same item both count.
- Sent terms and agreed scope cannot be edited, not even by the table owner.

Verified by `tests/integration/change-orders.test.ts`. **Done.**

### BE-3 Billing webhooks
Goal: the plan follows Stripe whatever the delivery order.
- Unsigned and old requests are refused; repeats have no effect; failures are processed again.

Verified offline with signed events and a stand-in for Stripe's API. **Done.** Since the pause was added, also checked with webhooks that Stripe itself delivered.

### BE-5 One subscription per workspace
Goal: nobody pays twice, and those who do get their money back once.
- Two open tabs, a second attempt before the webhook, many simultaneous clicks, and a payment at any moment during a new attempt all end in one subscription.
- The repair settles 20 customers, touches nobody else, and ends the same after a crash at any write, a killed process, or two runs at once, also when Stripe has forgotten the idempotency keys.

Verified by `tests/integration/double-subscription.test.ts` and `tests/integration/repair-subscriptions.test.ts` against the stand-in in `tests/fake-stripe.ts`, and by `tests/stripe/real-stripe.test.ts` in a real sandbox. **Done.**

### BE-7 Pausing a plan
Goal: a customer can stop paying for 1 to 3 months and lose nothing.
- Nothing is charged, and the unused paid days follow the pause to the second.
- Postgres refuses every write to every tenant table, through the screens and the API, for staff and clients.
- Unpaid, unbilled, ending and double subscriptions cannot be paused.
- Clicks, tabs, crashes and repeated or late events end in one state, and the repair leaves a pause alone.

The integration suite uses fake Stripe. Browser and sandbox coverage live in `tests/e2e/pause.spec.ts` and `tests/stripe/pause.test.ts`. See [decision 7](adr/0007-pause.md) for limits and [the test notes](../ANSWERS.md) for what ran against Stripe.

### BE-4 REST API
Goal: scripts get the same rules as the screens.
- One definition per operation gives the handler, validation and OpenAPI entry.
- Keys are stored as hashes, act as their creator and are limited to 120 requests a minute.
- Logging time with the same id twice stores it once.

Verified by `tests/integration/api.test.ts` and, over HTTP, `tests/e2e/account.spec.ts`. The HTTP test found that routes without path parameters answered 422, which calling the handlers directly had not shown. **Done.**

### BE-5 Indexes checked against real plans
Goal: the main reads stay fast for a busy tenant.
- `npm run db:explain` compares each read with and without its index, under the app's role.

It showed that the index for the latest time entries was never used: it was declared `DESC NULLS LAST` while the query sorts `DESC`, which means nulls first. Migration `0002` fixes it. **Done.**

### BE-6 Container image
Goal: deploy outside Vercel.
- Runs as a normal user, with migrations as a separate target.

CI builds both images, runs the migrations against an empty Postgres and checks the health route and the first page. No image has been deployed.

## Not started

- Email for invites, password reset and address verification.
- Live board updates.
- Approval of the first scope agreement in the portal.
