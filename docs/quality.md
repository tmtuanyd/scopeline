# Quality

## What is tested, and where

| Level | Covers | Command |
| --- | --- | --- |
| Unit | Forecast, money, durations, board moves, lane geometry, permissions | `npm test` |
| Integration, real PostgreSQL | Isolation across tenants and roles, simultaneous approvals, plan limits, webhooks, API contract | `npm run test:integration` |
| Browser, production build | Main flow, sign-up to client portal, drag and drop, failure and retry, accessibility, JavaScript budget | `npm run test:e2e` |

Rules with many cases are tested as pure functions. Anything that depends on the database is tested against the database, with nothing mocked but Stripe. The browser tests are few and follow whole stories; they also fail on any console error.

axe finds no WCAG 2.2 A or AA violations on the 16 screens and dialogs checked at desktop width, in both themes. Automated checks cover only part of the guidelines, and no test with a screen reader was done.

## Performance

All numbers were measured on an Apple M4 Pro with the production build and the database on the same machine. They show relative cost, not what a hosted copy would do.

**First visit, phone-sized (390px), throttled to 1.6 Mbit/s, 150 ms latency and a processor slowed 4 times.** Median of five cold loads in Chromium.

| Page | Largest contentful paint | Layout shift | JavaScript, compressed | Budget in CI |
| --- | --- | --- | --- | --- |
| Landing | 0.69 s | 0 | 149 KB | 165 KB |
| Project overview | 0.70 s | 0.002 | 158 KB | 175 KB |
| Board | 0.71 s | 0 | 173 KB | 190 KB |

**Database.** `npm run db:explain`: 200 tenants, 120,000 tasks and 627,000 time entries, 30,000 of them in the tenant being read. Median of five runs under the app's role with the policies active.

| Read | With its index | Without |
| --- | --- | --- |
| Board of one project | 0.02 ms, 12 pages | 0.04 ms, 18 pages |
| Hours per scope item | 0.82 ms, 1,149 pages | 154 ms, 43,212 pages |
| Latest 50 time entries | 0.06 ms, 255 pages | 6.70 ms, 11,223 pages |
| 50 entries from the middle of the history | 0.05 ms, 253 pages | 4.24 ms, 7,105 pages |

The board index barely matters at this size, because another index already narrows the read to one tenant.

## Threat model

| Threat | Answer |
| --- | --- |
| A user asks for another tenant's data | Permission check, then row-level security, then foreign keys that include the tenant. The answer is "not found" either way |
| A client looks for margin or hours | No grant on those columns, and separate portal queries that never select them |
| Someone changes a proposal after it was sent | Triggers refuse it for every role; each decision is recorded in an append-only trail with the person's name |
| A stolen API key | Shown once and stored as a hash; it has its creator's rights and can be deleted. It cannot approve anything |
| A leaked invite link | Works once, for one address, for seven days |
| A forged or replayed webhook | Signature with a five-minute window; the event id is stored with its effect |
| Injected script | React escapes output; a content security policy with a nonce blocks other scripts |
| Demo abuse | Limits per address and in total; workspaces expire |
| Password guessing | Better Auth hashes passwords and limits attempts, counted in the database |

## Known limits

- **One database login.** It owns the tables and drops to a limited role per transaction. Someone who can run their own SQL could undo that. See [decision 1](adr/0001-tenant-isolation.md).
- **Addresses are not verified.** Nothing sends email, so anyone can register an address they do not own. An invite still needs its secret link.
- **Rate limits per address trust `X-Forwarded-For`.** They only mean something behind a proxy that sets it.
- **Stripe** checkout, cancellation and refunds and pauses were tested in a real sandbox, by hand and not in CI, and one full purchase, pause and return with webhooks delivered by Stripe. A whole paused month and disputes were only tested with a local stand-in.
- **The forecast is an estimate.** It counts a started task as half done, whatever its real state.
- **Dates are UTC.** Someone far from it can see a decision dated a day off.
- **Not measured:** interaction latency, load with many simultaneous users, and backups.
