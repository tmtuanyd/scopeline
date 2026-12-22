import type { ChangeOrderStatus } from "@/domain/change-order";
import type { TaskStatus } from "@/domain/forecast";
import type { Role } from "@/domain/permissions";

/** The sample agency every visitor gets a private copy of. All names are invented. */

export type PersonKey = "mara" | "theo" | "priya" | "jonas" | "ellen" | "owen";
export type ClientKey = "harbour" | "vale";

type Person = { name: string; role: Role; title: string; client: ClientKey | null; hourlyMinor: number | null };

export const PEOPLE: Record<PersonKey, Person> = {
  mara: { name: "Mara Lindqvist", role: "owner", title: "Studio director", client: null, hourlyMinor: 95_00 },
  theo: { name: "Theo Okafor", role: "member", title: "Designer", client: null, hourlyMinor: 62_00 },
  priya: { name: "Priya Nair", role: "member", title: "Developer", client: null, hourlyMinor: 74_00 },
  jonas: { name: "Jonas Weber", role: "member", title: "Developer", client: null, hourlyMinor: 68_00 },
  ellen: { name: "Ellen Marsh", role: "client", title: "Head of e-commerce", client: "harbour", hourlyMinor: null },
  owen: { name: "Owen Pritchard", role: "client", title: "Club secretary", client: "vale", hourlyMinor: null },
};

export const PERSONAS = { owner: "mara", member: "priya", client: "ellen" } as const satisfies Record<Role, PersonKey>;

const DEMO_EMAIL_DOMAIN = "demo.scopeline.invalid";
/** Marks an account as a sample person: `.invalid` can never receive mail or belong to a real sign-up. */
export const isDemoEmail = (email: string): boolean => email.endsWith(`@${DEMO_EMAIL_DOMAIN}`);
export const demoEmail = (person: PersonKey, slug: string): string => `${person}.${slug}@${DEMO_EMAIL_DOMAIN}`;

export const AGENCY = "Fernhill Studio";
export const CLIENTS: Record<ClientKey, string> = { harbour: "Harbour & Pine", vale: "Vale Cycling Club" };

/** `hours` are logged in working-day chunks starting `from` days ago. */
export type StoryLog = { by: PersonKey; hours: number; from: number };
export type StoryTask = { title: string; status: TaskStatus; estimate: number; by: PersonKey; logs: StoryLog[] };
export type StoryItem = { key: string; title: string; description: string; price: number; hours: number; tasks: StoryTask[]; addedBy?: string };
export type StoryVersion = {
  status: ChangeOrderStatus;
  title: string;
  reason: string;
  internalNote: string;
  sent: number | null;
  decided: { daysAgo: number; by: PersonKey; note: string } | null;
  lines: { extends: string | null; title: string; price: number; hours: number }[];
};
export type StoryProject = {
  name: string;
  client: ClientKey;
  summary: string;
  dueIn: number;
  agreed: number | null;
  items: StoryItem[];
  changeOrders: { key: string; versions: StoryVersion[] }[];
  requests: { title: string; body: string; by: PersonKey; daysAgo: number; changeOrder: string | null; status: "open" | "in_scope" | "change_order" }[];
};

const task = (title: string, status: TaskStatus, estimate: number, by: PersonKey, ...logs: StoryLog[]): StoryTask => ({ title, status, estimate, by, logs });
const log = (by: PersonKey, hours: number, from: number): StoryLog => ({ by, hours, from });

export const STORY: StoryProject[] = [
  {
    name: "Online store rebuild",
    client: "harbour",
    summary: "Move the furniture shop to a faster store with live stock.",
    dueIn: 34,
    agreed: 46,
    items: [
      {
        key: "discovery", title: "Discovery and sitemap", description: "Two workshops, a content audit and an agreed sitemap.", price: 3600, hours: 24,
        tasks: [
          task("Run two discovery workshops", "done", 8, "mara", log("mara", 7, 45), log("theo", 3, 44)),
          task("Audit current content", "done", 8, "theo", log("theo", 6.5, 42)),
          task("Agree the sitemap", "done", 8, "theo", log("theo", 6, 40)),
        ],
      },
      {
        key: "design", title: "Design system and templates", description: "Six page templates and the components they share, for phone and desktop.", price: 9000, hours: 60,
        tasks: [
          task("Type, colour and components", "done", 14, "theo", log("theo", 13, 38)),
          task("Home and category pages", "done", 14, "theo", log("theo", 12.5, 34)),
          task("Product page", "done", 16, "theo", log("theo", 15, 30)),
          task("Basket and account pages", "review", 16, "theo", log("theo", 11, 16)),
        ],
      },
      {
        key: "catalogue", title: "Product catalogue and search", description: "Import from the supplier feed, category filters and search.", price: 12000, hours: 80,
        tasks: [
          task("Product model and supplier import", "done", 20, "priya", log("priya", 31, 28)),
          task("Category pages with filters", "done", 22, "jonas", log("jonas", 24.5, 24)),
          task("Search with typo tolerance", "doing", 20, "priya", log("priya", 15.5, 9)),
          task("Live stock updates", "todo", 18, "jonas"),
        ],
      },
      {
        key: "checkout", title: "Checkout and payments", description: "Card and wallet payments, delivery rates and order emails.", price: 8400, hours: 56,
        tasks: [
          task("Basket rules and delivery rates", "done", 12, "jonas", log("jonas", 11.5, 14)),
          task("Card and wallet payments", "doing", 20, "jonas", log("jonas", 9.5, 7)),
          task("Tax on export orders", "todo", 14, "jonas"),
          task("Order and dispatch emails", "todo", 10, "priya"),
        ],
      },
      {
        key: "migration", title: "Content migration", description: "Move 640 products and 80 articles, with redirects from old links.", price: 4500, hours: 30,
        tasks: [
          task("Migration script", "done", 12, "priya", log("priya", 16.5, 20)),
          task("Clean up product copy", "doing", 12, "theo", log("theo", 16, 10)),
          task("Redirects from old links", "todo", 6, "priya"),
        ],
      },
      {
        key: "handover", title: "Training and handover", description: "One training session and a written guide for the shop team.", price: 1800, hours: 12,
        tasks: [task("Write the shop team guide", "todo", 7, "mara"), task("Training session", "todo", 5, "mara")],
      },
      {
        key: "gift", addedBy: "gift-cards", title: "Gift cards", description: "", price: 2700, hours: 18,
        tasks: [task("Sell and email gift cards", "doing", 10, "jonas", log("jonas", 4, 4)), task("Redeem at checkout", "todo", 8, "jonas")],
      },
    ],
    changeOrders: [
      {
        key: "gift-cards",
        versions: [
          {
            status: "approved", title: "Add gift cards",
            reason: "Gift cards were not part of the agreed scope. This adds buying, emailing and redeeming them before the holiday season.",
            internalNote: "", sent: 19, decided: { daysAgo: 17, by: "ellen", note: "Approved. We need this live by the end of next month." },
            lines: [{ extends: null, title: "Gift cards", price: 2700, hours: 18 }],
          },
        ],
      },
      {
        key: "feeds",
        versions: [
          {
            status: "sent", title: "Import from three supplier feeds",
            reason: "The agreed scope assumed one supplier feed. Your suppliers send three different formats, so the import and stock updates need a converter for each. You also asked for trade prices, which are priced separately below.",
            internalNote: "Feed work already ate 11h of the catalogue budget. Do not start stock updates until this is approved.",
            sent: 2, decided: null,
            lines: [
              { extends: "catalogue", title: "Converters for two more supplier feeds", price: 3600, hours: 24 },
              { extends: null, title: "Trade price lists", price: 2400, hours: 16 },
            ],
          },
        ],
      },
    ],
    requests: [
      { title: "Can the footer show our opening hours?", body: "Just the two shops, nothing fancy.", by: "ellen", daysAgo: 12, changeOrder: null, status: "in_scope" },
      { title: "Prices for trade customers", body: "Our trade customers should see their own prices when they sign in. Three price lists.", by: "ellen", daysAgo: 5, changeOrder: "feeds", status: "change_order" },
      { title: "Let people collect from the shop", body: "Could checkout offer collection from Harbour Street or Pine Lane? Customers ask for it every week, and we would need to see collections in the order list.", by: "ellen", daysAgo: 1, changeOrder: null, status: "open" },
    ],
  },
  {
    name: "Membership site",
    client: "vale",
    summary: "Sign-ups, renewals and a ride calendar for 900 members.",
    dueIn: 21,
    agreed: 40,
    items: [
      {
        key: "accounts", title: "Member accounts", description: "Sign-up, profiles and family memberships.", price: 6000, hours: 40,
        tasks: [
          task("Sign-up and profiles", "done", 24, "priya", log("priya", 22, 39)),
          task("Family memberships", "done", 16, "jonas", log("jonas", 15, 36)),
        ],
      },
      {
        key: "calendar", title: "Ride calendar", description: "Weekly rides, sign-up limits and weather cancellations.", price: 5400, hours: 36,
        tasks: [
          task("Calendar and ride pages", "done", 18, "theo", log("theo", 16.5, 24)),
          task("Ride sign-up with a limit", "review", 12, "priya", log("priya", 9, 13)),
          task("Cancel a ride and tell riders", "todo", 6, "priya"),
        ],
      },
      {
        key: "renewals", title: "Renewals by card", description: "Yearly renewals with reminders.", price: 4200, hours: 28,
        tasks: [task("Card renewals", "doing", 18, "jonas", log("jonas", 7.5, 11)), task("Reminder emails", "todo", 10, "jonas")],
      },
      { key: "launch", title: "Launch and member import", description: "Import of the current member list and a supported launch week.", price: 1800, hours: 12, tasks: [task("Import current members", "todo", 7, "priya"), task("Launch checklist", "todo", 5, "mara")] },
    ],
    changeOrders: [
      {
        key: "photos",
        versions: [
          {
            status: "declined", title: "Photo galleries for rides", reason: "Members asked for photo sharing after each ride.", internalNote: "",
            sent: 15, decided: { daysAgo: 13, by: "owen", note: "Too much for this year's budget. Could we do something smaller?" },
            lines: [{ extends: null, title: "Photo galleries with member uploads", price: 4800, hours: 32 }],
          },
          {
            status: "draft", title: "One photo per ride", reason: "A smaller version of the galleries: the ride leader adds one photo to each ride page.",
            internalNote: "Check with Theo that the ride page has room for it.", sent: null, decided: null,
            lines: [{ extends: "calendar", title: "Ride leader adds a photo", price: 900, hours: 6 }],
          },
        ],
      },
    ],
    requests: [],
  },
  {
    name: "Spring campaign pages",
    client: "harbour",
    summary: "Three landing pages for the garden range. Still being priced.",
    dueIn: 75,
    agreed: null,
    items: [
      { key: "concept", title: "Campaign concept", description: "One concept with two rounds of changes.", price: 2400, hours: 16, tasks: [] },
      { key: "pages", title: "Three landing pages", description: "Built from the store's components.", price: 4200, hours: 28, tasks: [] },
      { key: "tracking", title: "Campaign reporting", description: "Visits and sales per page.", price: 1200, hours: 8, tasks: [] },
    ],
    changeOrders: [],
    requests: [],
  },
];
