import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { ownerDb, withActor } from "@/server/db/client";
import * as t from "@/server/db/schema";
import * as orders from "@/server/services/change-orders";
import { getPortalChangeOrder } from "@/server/services/portal";
import { addScopeItem, agreeScope, getProjectOverview, updateScopeItem } from "@/server/services/projects";
import { acceptInScope, listRequests } from "@/server/services/requests";
import { createTask } from "@/server/services/tasks";
import { createTenant, expectCode, pgCode, sentVersion, type Tenant } from "./helpers";

const TERMS_LOCKED = "SL001";
const SCOPE_LOCKED = "SL002";
const APPEND_ONLY = "SL003";
const INSUFFICIENT_PRIVILEGE = "42501";

let a: Tenant;
beforeEach(async () => {
  a = await createTenant();
});

const scopeOf = async (tenant: Tenant) => {
  const { items } = await getProjectOverview(tenant.owner, tenant.store);
  return { items, price: items.reduce((sum, i) => sum + i.priceMinor, 0), minutes: items.reduce((sum, i) => sum + i.budgetMinutes, 0) };
};
const outcomes = async (work: Promise<unknown>[]) => (await Promise.allSettled(work)).map((r) => r.status).toSorted();

describe("approval", () => {
  it("adds the approved lines to scope and budget, and records who approved", async () => {
    const before = await scopeOf(a);
    const { versionId, changeOrderId } = await sentVersion(a);
    await orders.decideChangeOrder(a.client, { versionId, decision: "approved", note: "Go ahead" });

    const after = await scopeOf(a);
    expect(after.price - before.price).toBe(6000_00);
    expect(after.minutes - before.minutes).toBe(40 * 60);
    const budget = (items: typeof after.items) => items.find((i) => i.title === "Product catalogue and search")?.budgetMinutes;
    expect([budget(before.items), budget(after.items)]).toEqual([80 * 60, 104 * 60]);
    expect(after.items.at(-1)).toMatchObject({ title: "Trade price lists", priceMinor: 2400_00, changedByVersionId: versionId });

    const { order, audit } = await orders.getChangeOrder(a.owner, changeOrderId);
    expect(order.current).toMatchObject({ status: "approved", decidedByName: "Ellen Marsh", decisionNote: "Go ahead" });
    expect(audit[0]).toMatchObject({ action: "change_order.approved", actorName: "Ellen Marsh", actorRole: "client" });
  });

  it("leaves scope alone when declined", async () => {
    const before = await scopeOf(a);
    const { versionId } = await sentVersion(a);
    await orders.decideChangeOrder(a.client, { versionId, decision: "declined", note: "" });
    expect(await scopeOf(a)).toEqual(before);
  });

  it("applies once when ten approvals arrive together", async () => {
    const before = await scopeOf(a);
    const { versionId } = await sentVersion(a);
    const results = await outcomes(Array.from({ length: 10 }, () => orders.decideChangeOrder(a.client, { versionId, decision: "approved", note: "" })));
    expect(results.filter((r) => r === "fulfilled")).toHaveLength(1);
    expect((await scopeOf(a)).price - before.price).toBe(6000_00);
  });

  it("never both withdraws and approves", async () => {
    for (let round = 0; round < 5; round += 1) {
      const tenant = await createTenant();
      const before = await scopeOf(tenant);
      const { versionId, changeOrderId } = await sentVersion(tenant);
      const results = await outcomes([
        orders.withdrawChangeOrder(tenant.owner, { versionId }),
        orders.decideChangeOrder(tenant.client, { versionId, decision: "approved", note: "" }),
      ]);
      expect(results).toEqual(["fulfilled", "rejected"]);
      const { order } = await orders.getChangeOrder(tenant.owner, changeOrderId);
      const gained = (await scopeOf(tenant)).price - before.price;
      expect(gained).toBe(order.current.status === "approved" ? 6000_00 : 0);
    }
  });

  it("counts both when two change orders extend the same item at once", async () => {
    const { items } = await scopeOf(a);
    const target = items.find((i) => i.title === "Checkout and payments");
    const versionIds = await Promise.all(
      ["First", "Second"].map(async (title) => {
        const { id } = await orders.createChangeOrder(a.owner, { projectId: a.store, title, reason: "", requestId: null });
        const versionId = (await orders.getChangeOrder(a.owner, id)).order.current.id;
        await orders.saveDraft(a.owner, { versionId, title, reason: "", internalNote: "", lines: [{ scopeItemId: target?.id ?? "", title, priceMinor: 100, budgetMinutes: 30 }] });
        await orders.sendChangeOrder(a.owner, { versionId });
        return versionId;
      }),
    );
    await Promise.all(versionIds.map((versionId) => orders.decideChangeOrder(a.client, { versionId, decision: "approved", note: "" })));
    const after = (await scopeOf(a)).items.find((i) => i.id === target?.id);
    expect(after).toMatchObject({ priceMinor: (target?.priceMinor ?? 0) + 200, budgetMinutes: (target?.budgetMinutes ?? 0) + 60 });
  });

  it("belongs to the project's own client", async () => {
    const { versionId } = await sentVersion(a);
    await expectCode(orders.decideChangeOrder(a.otherClient, { versionId, decision: "approved", note: "" }), "not_found");
    const forged = withActor(a.owner, (tx) =>
      tx.execute(sql`update change_order_versions set status = 'approved', decided_at = now(), decided_by_name = 'Ellen Marsh' where id = ${versionId}`),
    );
    expect(await pgCode(forged)).toBe(INSUFFICIENT_PRIVILEGE); // the agency cannot approve for its client
  });
});

describe("versions", () => {
  it("keep their terms once sent, against every role including the table owner", async () => {
    const { versionId } = await sentVersion(a);
    await expectCode(orders.saveDraft(a.owner, { versionId, title: "x", reason: "", internalNote: "", lines: [] }), "conflict");
    const retitle = () => ownerDb().update(t.changeOrderVersions).set({ title: "Cheaper" }).where(eq(t.changeOrderVersions.id, versionId));
    const reprice = () => ownerDb().update(t.changeOrderLines).set({ priceMinor: 1 }).where(eq(t.changeOrderLines.versionId, versionId));
    expect([await pgCode(retitle()), await pgCode(reprice())]).toEqual([TERMS_LOCKED, TERMS_LOCKED]);

    await orders.decideChangeOrder(a.client, { versionId, decision: "approved", note: "" });
    const reopen = ownerDb().update(t.changeOrderVersions).set({ status: "sent", decidedAt: null }).where(eq(t.changeOrderVersions.id, versionId));
    expect([await pgCode(reopen), await pgCode(retitle()), await pgCode(reprice())]).toEqual([TERMS_LOCKED, TERMS_LOCKED, TERMS_LOCKED]);
    await expectCode(orders.reviseChangeOrder(a.owner, { changeOrderId: (await sentOrderOf(versionId)) }), "conflict");
  });

  it("continue as a new draft after a withdrawal, invisible to the client until sent", async () => {
    const { versionId, changeOrderId } = await sentVersion(a);
    await orders.withdrawChangeOrder(a.owner, { versionId });
    const revised = await outcomes([orders.reviseChangeOrder(a.owner, { changeOrderId }), orders.reviseChangeOrder(a.owner, { changeOrderId })]);
    expect(revised).toEqual(["fulfilled", "rejected"]);

    const { order } = await orders.getChangeOrder(a.owner, changeOrderId);
    expect(order.versions.map((v) => [v.version, v.status, v.lines.length])).toEqual([[2, "draft", 2], [1, "withdrawn", 2]]);
    const portal = await getPortalChangeOrder(a.client, changeOrderId);
    expect(portal.order.versions.map((v) => v.version)).toEqual([1]);
    await orders.sendChangeOrder(a.owner, { versionId: order.current.id });
    expect((await getPortalChangeOrder(a.client, changeOrderId)).order.current.version).toBe(2);
  });

  it("are drafted by members but sent by an owner", async () => {
    const { id } = await orders.createChangeOrder(a.member, { projectId: a.store, title: "Extra page", reason: "", requestId: null });
    const versionId = (await orders.getChangeOrder(a.member, id)).order.current.id;
    await expectCode(orders.sendChangeOrder(a.member, { versionId }), "forbidden");
    const direct = withActor(a.member, (tx) => tx.execute(sql`update change_order_versions set status = 'sent' where id = ${versionId}`));
    expect(await pgCode(direct)).toBe(INSUFFICIENT_PRIVILEGE);
    await expectCode(orders.sendChangeOrder(a.owner, { versionId }), "conflict"); // it has no lines
  });

  it("reopen the client's request when the only draft is discarded", async () => {
    const [open] = (await listRequests(a.owner, a.store)).filter((r) => r.status === "open");
    const requestId = open?.id ?? "";
    const { id } = await orders.createChangeOrder(a.owner, { projectId: a.store, title: "Shop collection", reason: "", requestId });
    await expectCode(orders.createChangeOrder(a.owner, { projectId: a.store, title: "Again", reason: "", requestId }), "conflict");
    const versionId = (await orders.getChangeOrder(a.owner, id)).order.current.id;
    expect(await orders.discardDraft(a.owner, { versionId })).toEqual({ removedOrder: true });
    await expectCode(orders.getChangeOrder(a.owner, id), "not_found");
    expect((await listRequests(a.owner, a.store)).find((r) => r.id === requestId)).toMatchObject({ status: "open", changeOrderId: null });
  });
});

describe("an overrun", () => {
  const itemOf = async (title: string) => (await scopeOf(a)).items.find((i) => i.title === title)?.id ?? "";

  it("becomes a draft that covers the forecast, priced at the item's own rate", async () => {
    const { id } = await orders.draftForOverrun(a.member, { scopeItemId: await itemOf("Content migration") });
    const { current } = (await orders.getChangeOrder(a.owner, id)).order;
    // Agreed: 30h for $4,500. Forecast: 54h, and the draft rounds the gap up to whole hours.
    expect(current).toMatchObject({ status: "draft", version: 1, total: { priceMinor: 3750_00, budgetMinutes: 25 * 60 } });
  });

  it("must exist", async () => {
    await expectCode(orders.draftForOverrun(a.owner, { scopeItemId: await itemOf("Checkout and payments") }), "conflict");
    const other = await createTenant();
    await expectCode(orders.draftForOverrun(other.owner, { scopeItemId: await itemOf("Content migration") }), "not_found");
  });
});

describe("agreed scope", () => {
  it("changes only through an approved change order", async () => {
    const [item] = (await scopeOf(a)).items;
    const fields = { title: "Cheaper", description: "", priceMinor: 1, budgetMinutes: 60 };
    await expectCode(updateScopeItem(a.owner, { scopeItemId: item?.id ?? "", ...fields }), "conflict");
    await expectCode(addScopeItem(a.owner, { projectId: a.store, ...fields }), "conflict");
    const { versionId } = await sentVersion(a);
    const direct = ownerDb().update(t.scopeItems).set({ priceMinor: 1 }).where(eq(t.scopeItems.id, item?.id ?? ""));
    const citingUnapproved = ownerDb().update(t.scopeItems).set({ priceMinor: 1, changedByVersionId: versionId }).where(eq(t.scopeItems.id, item?.id ?? ""));
    expect([await pgCode(direct), await pgCode(citingUnapproved)]).toEqual([SCOPE_LOCKED, SCOPE_LOCKED]);
  });

  it("must exist before work is planned on it", async () => {
    const { items } = await getProjectOverview(a.owner, a.campaign);
    const task = { projectId: a.campaign, scopeItemId: items[0]?.id ?? "", title: "Sketch", estimateMinutes: 60, assigneeId: null };
    await expectCode(createTask(a.owner, task), "conflict");
    await agreeScope(a.owner, { projectId: a.campaign });
    await createTask(a.owner, task);
  });
});

it("turns a request that is in scope into one task, once", async () => {
  const [open] = (await listRequests(a.owner, a.store)).filter((r) => r.status === "open");
  const [item] = (await scopeOf(a)).items;
  const accept = () => acceptInScope(a.member, { requestId: open?.id ?? "", scopeItemId: item?.id ?? "", estimateMinutes: 60 });
  expect(await outcomes([accept(), accept(), accept()])).toEqual(["fulfilled", "rejected", "rejected"]);
});

it("keeps the audit trail append-only", async () => {
  expect(await pgCode(ownerDb().update(t.auditEvents).set({ actorName: "Nobody" }).where(eq(t.auditEvents.orgId, a.owner.orgId)))).toBe(APPEND_ONLY);
  expect(await pgCode(withActor(a.owner, (tx) => tx.delete(t.auditEvents)))).toBe(INSUFFICIENT_PRIVILEGE);
});

async function sentOrderOf(versionId: string): Promise<string> {
  const [row] = await ownerDb().select({ id: t.changeOrderVersions.changeOrderId }).from(t.changeOrderVersions).where(eq(t.changeOrderVersions.id, versionId));
  return row?.id ?? "";
}
