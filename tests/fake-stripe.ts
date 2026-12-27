/**
 * A stand-in for the parts of Stripe's API that billing uses, over HTTP, so the real SDK talks to it.
 * It keeps state, honours idempotency keys, refuses to refund more than was paid, and can die at a chosen
 * write. It is written from Stripe's documentation: it shows that our logic holds, not that Stripe agrees.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";

const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);

type Session = { sessionMetadata?: Record<string, string>; id: string; status: "open" | "complete" | "expired"; customer: string | null; price: string; metadata: Record<string, string>; success_url: string; url: string };
type Subscription = { id: string; customer: string; status: string; price: string; metadata: Record<string, string>; start_date: number; cancel_at_period_end: boolean; period_end: number };
type Invoice = { lineEnds?: number[]; id: string; subscription: string; status: string; amount: number; start: number; end: number; intent: string };
type Payment = { id: string; amount: number; refunded: number; disputed: boolean };
type PortalSettings = { id: string; is_default: boolean; metadata: Record<string, string>; canPause: boolean; canChangePlan: boolean; onTrial: string };
type Refund = { id: string; payment_intent: string; amount: number; key: string };

class StripeError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

export class FakeStripe {
  readonly prices: Record<string, number> = { price_studio: 4900, price_agency: 14900 };
  customers = new Map<string, { id: string; email: string }>();
  sessions = new Map<string, Session>();
  subscriptions = new Map<string, Subscription>();
  invoices = new Map<string, Invoice>();
  payments = new Map<string, Payment>();
  refunds: Refund[] = [];
  portalSettings: PortalSettings[] = [];
  /** Amounts Stripe will add to the next invoice, by customer. */
  pendingItems = new Map<string, number>();
  /** Writes that reached Stripe, in order, without replays of an idempotency key. */
  writes: string[] = [];
  /** The settings the last portal was opened with. Null means the default ones. */
  lastPortal: string | null = null;
  /** Too new for the search index, which on Stripe can be a minute behind. */
  notIndexed = new Set<string>();
  /** Slows every answer, which widens the window for races. */
  delayMs = 0;
  onWrite: ((count: number) => void) | null = null;
  /** Runs when a request has been handled but not yet answered. */
  onRequest: (() => void | Promise<void>) | null = null;
  private keys = new Map<string, { status: number; body: unknown }>();
  private down = false;
  private crash: { at: number; when: "before" | "after" } | null = null;
  /** Ids are unique across test files, which share a database, and sort by age. */
  private readonly account = randomBytes(4).toString("hex");
  private lastId = 0;
  private server = createServer((req, res) => void this.handle(req, res));

  async listen(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async close(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  /** A new, empty account. */
  reset(): void {
    for (const map of [this.customers, this.sessions, this.subscriptions, this.invoices, this.payments, this.keys, this.pendingItems]) map.clear();
    this.portalSettings = [{ id: this.id("bpc"), is_default: true, metadata: {}, canPause: true, canChangePlan: true, onTrial: "end_trial" }];
    this.refunds = [];
    this.writes = [];
    this.onWrite = null;
    this.notIndexed.clear();
    this.onRequest = null;
    this.delayMs = 0;
    this.recover();
  }

  /* ---------- What happens on Stripe's side ---------- */

  /** The customer pays on the checkout page. Returns the subscription, or throws if the page is closed. */
  pay(url: string): Subscription {
    const session = [...this.sessions.values()].find((s) => s.url === url);
    if (session?.status !== "open") throw new Error(`Checkout is ${session?.status ?? "unknown"}`);
    session.status = "complete";
    const customer = session.customer ?? this.addCustomer("new@example.com");
    return this.addSubscription({ customer, price: session.price, metadata: session.metadata });
  }

  addCustomer(email: string): string {
    const id = this.id("cus");
    this.customers.set(id, { id, email });
    return id;
  }

  /** A subscription that has been running for `months`, with one paid invoice for each started month. */
  addSubscription(input: Pick<Subscription, "customer" | "price" | "metadata"> & { startedAt?: number; months?: number }): Subscription {
    const { startedAt = now(), months = 1, ...rest } = input;
    const subscription: Subscription = { id: this.id("sub"), status: "active", start_date: startedAt, cancel_at_period_end: false, period_end: startedAt + months * 30 * DAY, ...rest };
    this.subscriptions.set(subscription.id, subscription);
    for (let month = 0; month < months; month++) this.addInvoice(subscription, startedAt + month * 30 * DAY);
    return subscription;
  }

  addInvoice(subscription: Subscription, start: number, status = "paid"): Invoice {
    const amount = this.prices[subscription.price] ?? 0;
    const intent = this.id("pi");
    this.payments.set(intent, { id: intent, amount: status === "paid" ? amount : 0, refunded: 0, disputed: false });
    const invoice: Invoice = { id: this.id("in"), subscription: subscription.id, status, amount, start, end: start + 30 * DAY, intent };
    this.invoices.set(invoice.id, invoice);
    return invoice;
  }

  /** Stripe's clock reaches `time`: whatever is due by then is charged, once for each period. */
  runUntil(time: number): void {
    for (const subscription of this.subscriptions.values()) {
      while (subscription.status !== "canceled" && subscription.period_end <= time) {
        if (subscription.cancel_at_period_end) {
          subscription.status = "canceled";
          break;
        }
        this.addInvoice(subscription, subscription.period_end);
        subscription.status = "active";
        subscription.period_end += 30 * DAY;
      }
    }
  }

  // Simulate a portal using the configuration active when the customer confirms.
  changeInPortal(id: string, price: string) {
    const config = this.portalSettings.find((s) => this.lastPortal ? s.id === this.lastPortal : s.is_default);
    if (!config?.canChangePlan) throw new Error("Plan changes disabled");
    const sub = this.subscription(id);
    sub.price = price;
    if (sub.status === "trialing" && config.onTrial !== "continue_trial") {
      this.addInvoice(sub, now());
      sub.status = "active";
      sub.period_end = now() + 30 * DAY;
    }
  }

  live(orgId: string): Subscription[] {
    return [...this.subscriptions.values()].filter((s) => s.metadata.org_id === orgId && s.status !== "canceled");
  }

  /** What a customer has paid for a subscription, less refunds. */
  kept(subscriptionId: string): number {
    return [...this.invoices.values()]
      .filter((invoice) => invoice.subscription === subscriptionId)
      .reduce((sum, invoice) => sum + this.payment(invoice.intent).amount - this.payment(invoice.intent).refunded, 0);
  }

  payment(id: string): Payment {
    const payment = this.payments.get(id);
    if (!payment) throw new StripeError(404, "resource_missing");
    return payment;
  }

  /* ---------- Failure ---------- */

  /** The caller dies at its nth write: either Stripe never got it, or it did and nobody heard the answer. */
  crashAtWrite(at: number, when: "before" | "after"): void {
    this.crash = { at: this.writes.length + at, when };
  }

  recover(): void {
    this.crash = null;
    this.down = false;
  }

  /** Stripe drops idempotency keys after about a day. */
  forgetIdempotencyKeys(): void {
    this.keys.clear();
  }

  /* ---------- HTTP ---------- */

  private id(prefix: string): string {
    return `${prefix}_${this.account}${String(++this.lastId).padStart(6, "0")}`;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let raw = "";
    for await (const chunk of req) raw += String(chunk);
    if (this.delayMs) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    if (this.down) return unreachable(res);

    const url = new URL(req.url ?? "/", "http://stripe");
    const params = req.method === "POST" ? new URLSearchParams(raw) : url.searchParams;
    const key = req.headers["idempotency-key"];
    const saved = typeof key === "string" ? this.keys.get(key) : undefined;
    let answer = saved;
    if (!answer) {
      const isWrite = req.method !== "GET";
      if (isWrite && this.crash?.when === "before" && this.writes.length + 1 === this.crash.at) this.down = true;
      if (this.down) return unreachable(res);
      try {
        answer = { status: 200, body: this.route(req.method ?? "GET", url.pathname.replace("/v1/", ""), params, String(key ?? "")) };
        if (isWrite) {
          this.writes.push(`${req.method} ${url.pathname}`);
          this.onWrite?.(this.writes.length);
        }
      } catch (error) {
        if (!(error instanceof StripeError)) throw error;
        answer = { status: error.status, body: { error: { type: "invalid_request_error", code: error.code, message: error.code } } };
      }
      if (typeof key === "string") this.keys.set(key, answer);
      if (isWrite && this.crash?.when === "after" && this.writes.length === this.crash.at) this.down = true;
      if (this.down) return unreachable(res);
    }
    await this.onRequest?.();
    res.writeHead(answer.status, { "content-type": "application/json" }).end(JSON.stringify(answer.body));
  }

  private route(method: string, path: string, params: URLSearchParams, key: string): unknown {
    const [resource = "", id = "", action = ""] = path.replace("checkout/sessions", "sessions").replace("billing_portal/sessions", "portal").replace("billing_portal/configurations", "settings").split("/");
    switch (`${method} ${resource}${id && "/:id"}${action && `/${action}`}`) {
      case "POST customers":
        return { object: "customer", id: this.addCustomer(params.get("email") ?? "") };
      case "GET settings": {
        const found = this.portalSettings.filter((s) => params.get("is_default") !== "true" || s.is_default);
        return this.list(found, params, this.portalSettingsJson);
      }
      case "POST settings": {
        const settings = { id: this.id("bpc"), is_default: false, metadata: { purpose: params.get("metadata[purpose]") ?? "" }, canPause: false, canChangePlan: false, onTrial: "end_trial" };
        this.portalSettings.push(settings);
        return this.portalSettingsJson(settings);
      }
      case "POST settings/:id": {
        const settings = this.portalSettings.find((s) => s.id === id);
        if (!settings) throw new StripeError(404, "resource_missing");
        if (params.get("features[subscription_pause][enabled]") === "false") settings.canPause = false;
        settings.onTrial = params.get("features[subscription_update][trial_update_behavior]") ?? settings.onTrial;
        return this.portalSettingsJson(settings);
      }
      case "GET invoiceitems": {
        const amount = this.pendingItems.get(params.get("customer") ?? "");
        return { object: "list", has_more: false, data: amount ? [{ object: "invoiceitem", id: "ii_1", amount }] : [] };
      }
      case "POST portal":
        this.lastPortal = params.get("configuration");
        return { object: "billing_portal.session", url: `https://billing.stripe.test/${params.get("customer")}` };
      case "POST sessions": {
        const sessionId = this.id("cs");
        const session: Session = {
          id: sessionId, status: "open", customer: params.get("customer"), price: params.get("line_items[0][price]") ?? "",
          sessionMetadata: { org_id: params.get("metadata[org_id]") ?? "" },
          metadata: { org_id: params.get("subscription_data[metadata][org_id]") ?? "" }, success_url: params.get("success_url") ?? "", url: `https://checkout.stripe.test/${sessionId}`,
        };
        this.sessions.set(sessionId, session);
        return this.sessionJson(session);
      }
      case "GET sessions":
        return this.list([...this.sessions.values()].filter((s) => matches(s.status, params.get("status")) && matches(s.customer, params.get("customer"))), params, this.sessionJson);
      case "POST sessions/:id/expire": {
        const session = this.sessions.get(id);
        if (session?.status !== "open") throw new StripeError(400, "checkout_session_not_open");
        session.status = "expired";
        return this.sessionJson(session);
      }
      case "GET subscriptions": {
        const status = params.get("status");
        const found = [...this.subscriptions.values()].filter((s) => matches(s.customer, params.get("customer")) && (status === "all" || (status ? s.status === status : s.status !== "canceled")));
        return this.list(found, params, this.subscriptionJson);
      }
      case "GET subscriptions/:id":
        if (id === "search") {
          const query = params.get("query") ?? "";
          const matches = [...this.subscriptions.values()].filter((s) => query.includes(`'${s.metadata.org_id}'`) && !this.notIndexed.has(s.id));
          const from = Number(params.get("page") ?? 0);
          const end = from + Number(params.get("limit") ?? 10);
          return { object: "search_result", has_more: matches.length > end, next_page: matches.length > end ? String(end) : null, data: matches.slice(from, end).map(this.subscriptionJson) };
        }
        return this.subscriptionJson(this.subscription(id));
      case "POST subscriptions/:id": {
        const subscription = this.subscription(id);
        const trialEnd = Number(params.get("trial_end"));
        if (subscription.status === "canceled") throw new StripeError(404, "resource_missing");
        if (trialEnd <= now() || params.get("proration_behavior") !== "none") throw new StripeError(400, "trial_end_invalid");
        subscription.status = "trialing";
        subscription.period_end = trialEnd;
        for (const [name, value] of params) {
          const key = /^metadata\[(.+)\]$/.exec(name)?.[1];
          if (key && value) subscription.metadata[key] = value;
          else if (key) delete subscription.metadata[key];
        }
        return this.subscriptionJson(subscription);
      }
      case "DELETE subscriptions/:id": {
        const subscription = this.subscription(id);
        if (subscription.status === "canceled") throw new StripeError(404, "resource_missing");
        subscription.status = "canceled";
        return this.subscriptionJson(subscription);
      }
      case "GET invoices/:id/lines": {
        const ends = this.invoices.get(id)?.lineEnds ?? [];
        return this.list(ends.map((end, i) => ({ id: `il_${String(ends.length - i).padStart(5, "0")}`, period: { end } })), params, (line) => line);
      }
      case "GET invoices":
        return this.list([...this.invoices.values()].filter((i) => matches(i.subscription, params.get("subscription")) && matches(this.subscription(i.subscription).customer, params.get("customer")) && matches(i.status, params.get("status"))), params, this.invoiceJson);
      case "POST invoices/:id/void": {
        const invoice = this.invoices.get(id);
        if (invoice?.status !== "open") throw new StripeError(400, "invoice_not_open");
        invoice.status = "void";
        return this.invoiceJson(invoice);
      }
      case "GET invoice_payments":
        return this.list([...this.invoices.values()].filter((i) => i.id === params.get("invoice") && i.status === "paid"), params, (i) => ({
          object: "invoice_payment", id: `inpay_${i.id}`, status: "paid", payment: { type: "payment_intent", payment_intent: i.intent },
        }));
      case "GET payment_intents/:id": {
        const payment = this.payment(id);
        return { object: "payment_intent", id, currency: "usd", latest_charge: { object: "charge", id: `ch_${id}`, amount_captured: payment.amount, amount_refunded: payment.refunded, disputed: payment.disputed } };
      }
      case "POST refunds": {
        const intent = params.get("payment_intent") ?? "";
        const payment = this.payment(intent);
        const left = payment.amount - payment.refunded;
        const amount = Number(params.get("amount") ?? left);
        if (left === 0) throw new StripeError(400, "charge_already_refunded");
        if (amount > left) throw new StripeError(400, "amount_too_large");
        payment.refunded += amount;
        const refund = { id: this.id("re"), payment_intent: intent, amount, key };
        this.refunds.push(refund);
        return { object: "refund", status: "succeeded", ...refund };
      }
      default:
        throw new StripeError(404, `not faked: ${method} ${path}`);
    }
  }

  private subscription(id: string): Subscription {
    const subscription = this.subscriptions.get(id);
    if (!subscription) throw new StripeError(404, "resource_missing");
    return subscription;
  }

  /** Newest first and paged, as Stripe does it. */
  private list<T extends { id: string }>(items: T[], params: URLSearchParams, toJson: (item: T) => unknown): unknown {
    const newest = items.toSorted((x, y) => y.id.localeCompare(x.id));
    const after = params.get("starting_after");
    const from = after ? newest.findIndex((item) => item.id === after) + 1 : 0;
    const limit = Number(params.get("limit") ?? 10);
    return { object: "list", has_more: newest.length > from + limit, data: newest.slice(from, from + limit).map(toJson) };
  }

  private sessionJson = (s: Session) => ({ object: "checkout.session", id: s.id, metadata: s.sessionMetadata ?? {}, mode: "subscription", status: s.status, customer: s.customer, success_url: s.success_url, url: s.status === "open" ? s.url : null });

  private portalSettingsJson = (s: PortalSettings) => ({
    object: "billing_portal.configuration", id: s.id, is_default: s.is_default, metadata: s.metadata,
    features: { subscription_pause: { enabled: s.canPause }, subscription_update: { enabled: s.canChangePlan, trial_update_behavior: s.onTrial } },
  });

  private subscriptionJson = (s: Subscription) => ({
    object: "subscription", id: s.id, customer: s.customer, status: s.status, metadata: s.metadata, start_date: s.start_date,
    cancel_at: null, cancel_at_period_end: s.cancel_at_period_end, items: { object: "list", data: [{ id: `si_${s.id}`, price: { id: s.price }, current_period_end: s.period_end }] },
  });

  private invoiceJson = (i: Invoice) => ({
    object: "invoice", id: i.id, status: i.status, amount_paid: i.status === "paid" ? i.amount : 0, amount_remaining: i.status === "paid" ? 0 : i.amount,
    // Stripe's own period fields on a subscription invoice look back one period. Only the lines say what was paid for.
    period_start: i.start, period_end: i.start, lines: { object: "list", has_more: (i.lineEnds?.length ?? 1) > 1, data: [{ id: `il_${i.id}`, period: { start: i.start, end: i.lineEnds?.[0] ?? i.end } }] },
  });
}

/** For a caller that died. The header stops the SDK from retrying, which a dead caller would not do either. */
const unreachable = (res: ServerResponse) => void res.writeHead(500, { "content-type": "application/json", "stripe-should-retry": "false" }).end('{"error":{"message":"crashed"}}');

const matches = (value: string | null, filter: string | null) => filter === null || value === filter;
