/**
 * Workspaces that pay for two subscriptions: keeps one, cancels the other and refunds what it cost.
 *   npm run billing:repair              shows what it would do and changes nothing
 *   npm run billing:repair -- --apply   does it; safe to run again after a crash
 */
import { applyRepairs, previewRepairs, type Settlement } from "@/server/billing/repair";
import { ownerDb } from "@/server/db/client";
import { stripeConfig } from "@/server/env";

const config = stripeConfig();
if (!config) throw new Error("Stripe is not configured.");
const apply = process.argv.includes("--apply");
const { settlements, problems, restored = [] } = await (apply ? applyRepairs(config) : previewRepairs(config));

const amount = ({ refunds }: Settlement) => refunds.map((r) => `${(r.amountMinor / 100).toFixed(2)} ${r.currency.toUpperCase()} (${r.paymentIntent})`).join(", ") || "nothing";
for (const org of restored) console.log(`${org}: ${apply ? "restored" : "would restore"} the surviving subscription`);
for (const s of settlements) console.log(`${s.orgId}: keep ${s.kept}, cancel ${s.cancelled}, refund ${amount(s)}`);
for (const p of problems) console.error(`${p.orgId}: NEEDS A PERSON. ${p.reason}`);
console.log(`${apply ? "Settled" : "Would settle"} ${settlements.length}, ${problems.length} left for a person.${apply ? "" : " Run with --apply to do it."}`);

await ownerDb().$client.end();
process.exitCode = problems.length > 0 ? 1 : 0;
