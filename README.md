# Scopeline

Project management for small agencies that keeps the work tied to what the client agreed to pay for. Every task and every hour belongs to a priced scope item. When an item heads past its hours, you see it early and can turn the difference into a change order that the client approves in their own portal.

**Live demo: <https://scopeline-seven.vercel.app>**

![Project overview: each scope item is a lane, and the agreed budget is one line down all of them](docs/overview.png)

This is a personal project by Tuan Tran. The agency, clients and people in the demo are invented, and the demo billing never charges anyone.

## Try it

You need Node.js 22 or newer. Docker and a database are not needed: the first start runs a local Postgres from `node_modules`.

```sh
npm install
npm run dev     # http://localhost:4104
```

Pick a role on the first page. You get a private workspace with a project in trouble, and the bar at the top switches between the agency's owner, a team member and the client. A good first path: open "Content migration", draft a change order, send it, switch to the client, approve it, and switch back to see the agreed line move.

You can also sign up and start an empty workspace.

## What it does

- **Scope and forecast.** Items with a price and an hour budget. The forecast compares hours used with work done, and each item explains its own calculation.
- **Board.** Drag and drop with mouse, touch or keyboard, plus a move menu on every card. Moves show at once and are undone one by one if the server refuses them.
- **Change orders.** Draft, sent, approved, declined or withdrawn, in versions. Sent terms cannot be edited by anyone. Approval updates scope, price and budget in one transaction.
- **Client portal.** Prices, progress, requests and decisions. Hours, rates, margin and internal notes never reach it.
- **REST API.** Versioned under `/api/v1`, with an OpenAPI document and a reference page at `/docs/api`.
- **Plans.** Limits are enforced on the server. Stripe test mode when its keys are set, otherwise billing that is labelled as a demo.

## How it is built

Next.js (App Router), React, TypeScript, Tailwind CSS, PostgreSQL, Drizzle, Better Auth, Stripe, Vitest and Playwright.

Pages, server actions and API routes are thin. They call one service layer, which checks permissions and runs every query in a transaction under a database role that owns nothing, so row-level security applies to all of it. The [architecture](docs/architecture.md) has the diagram and the path of a request.

## Decisions

| Decision | What it costs |
| --- | --- |
| [Row-level security under a role set per transaction](docs/adr/0001-tenant-isolation.md), on top of checks in the code | Every tenant query needs a transaction, and permissions exist twice |
| [Change orders as locked versions](docs/adr/0002-change-order-versions.md), guarded by the database | More tables, and business rules in triggers |
| [Optimistic moves as a list replayed over the server's order](docs/adr/0003-optimistic-board.md) | A reducer to own instead of a library's cache |
| [Webhooks as signals, with state read from Stripe](docs/adr/0004-billing-webhooks.md) | An extra request while a transaction is open |
| [A private copy of the demo per visitor](docs/adr/0005-private-demo.md) | About 140 rows per visit, and a cleanup job |
| [One subscription per workspace, checked with Stripe](docs/adr/0006-one-subscription.md), and a repair for those who paid twice | Stripe requests under a lock, including checks for earlier customers |
| [A pause that moves the next charge](docs/adr/0007-pause.md), and read-only transactions meanwhile | Stripe calls the time without charges a trial |

## Checks

```sh
npm run lint && npm run typecheck && npm test
npm run test:integration            # against Postgres, crossing tenants and roles
npm run build && npm run test:e2e   # main flow, board, accessibility, JavaScript budget
npm run db:explain                  # cost of the main reads with and without their indexes
```

[Quality](docs/quality.md) lists what is tested, the measured performance, the threat model and the known limits. [Tasks](docs/tasks.md) lists the work with its acceptance criteria and status.

## Deploy

Any Node host with a Postgres database works. `.env.example` describes each variable; `DATABASE_URL`, `BETTER_AUTH_SECRET` and `APP_URL` are required.

- **Vercel:** `vercel-build` applies the migrations and `vercel.json` schedules daily cleanup and billing recovery, which need `CRON_SECRET`.
- **Container:** the `Dockerfile` has a `migrate` target and the app itself. CI builds both images, migrates an empty database and opens the app.

The database user must be allowed to create roles, because the first migration creates the two that requests run under.

## Known limits

- No email is sent. Invite links are passed on by hand, and there is no password reset or address verification.
- The first agreement is recorded by the owner. Only changes to it are approved in the portal.
- Checkout, cancellation and refunds were tested in a real Stripe sandbox; webhook delivery only with signed events.
- Dates are shown in UTC.

## Inspiration

The board and command menu learned from Linear, and the calm client pages from Basecamp. The lane chart is a bullet graph, Stephen Few's design, turned so that all targets line up. No code was copied from other projects. Fonts and icons are in [CREDITS](CREDITS.md); the code is under the [MIT licence](LICENSE).

### Billing operations

Run `npm run billing:repair` to preview duplicates, missing subscriptions and invoice reviews. Use `npm run billing:repair -- --apply` after checking the preview. The apply command can cancel and refund duplicate subscriptions. Restoring a single missing subscription only changes Postgres. If a return crossed a renewal, check the original unused duration and Stripe invoice history before settling any credit. Clear that workspace's `subscriptions.resume_review` after resolving it.

The daily cleanup cron retries interrupted billing operations. A workspace request can also trigger recovery. Optional reminders use Resend when both `RESEND_API_KEY` and `BILLING_EMAIL_FROM` are configured. Use an address on a verified sending domain. The job contacts active owners with verified email addresses within 48 hours of reopening. Demo workspaces are excluded. Local tests inject a fake mailer.

The Stripe sandbox suite includes an optional calendar-month test gated by `STRIPE_TEST_CLOCK=1`. It requires a sandbox key with test clock permissions. The local integration and Playwright suites need no Stripe key.
