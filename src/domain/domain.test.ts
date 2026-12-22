import { describe, expect, it } from "vitest";
import { applyMove, isNoop, moveOnto, withPending, type BoardTask } from "./board";
import { canRevise, canTransition, coverOverrun, totalOf } from "./change-order";
import { formatHours, parseDuration } from "./duration";
import { assessScope, emptyEstimates, forecastMargin, forecastScope, summariseProject, type ScopeUsage } from "./forecast";
import { formatMoney, parseMoney, toMoneyInput } from "./money";
import { can } from "./permissions";
import { fitsPlan, hasRoom, PLANS } from "./plans";

const usage = (over: Partial<ScopeUsage>): ScopeUsage => ({ budgetMinutes: 600, loggedMinutes: 0, estimateByStatus: emptyEstimates(), ...over });

describe("forecast", () => {
  it("projects the total from hours logged and work done", () => {
    const item = usage({ loggedMinutes: 480, estimateByStatus: { todo: 200, doing: 200, review: 0, done: 200 } });
    expect(forecastScope(item)).toEqual({ method: "trend", progress: 0.5, totalMinutes: 960 });
    expect(assessScope(item).health).toBe("heading_over");
  });

  it("uses the remaining estimates while too little is done for a trend", () => {
    const item = usage({ loggedMinutes: 120, estimateByStatus: { todo: 500, doing: 100, review: 0, done: 0 } });
    const forecast = forecastScope(item);
    expect(forecast).toMatchObject({ method: "estimates", totalMinutes: 670 });
  });

  it("does not call an item healthy when there are no tasks to judge it by", () => {
    expect(assessScope(usage({ loggedMinutes: 60 }))).toEqual({ forecast: { method: "none" }, health: "unplanned" });
  });

  it("reports over budget even when no tasks exist or all are finished", () => {
    expect(assessScope(usage({ loggedMinutes: 601 })).health).toBe("over");
    expect(assessScope(usage({ loggedMinutes: 601, estimateByStatus: { ...emptyEstimates(), done: 60 } })).health).toBe("over");
  });

  it("does not flag a forecast inside the tolerance", () => {
    const at = (loggedMinutes: number) =>
      assessScope(usage({ loggedMinutes, estimateByStatus: { todo: 300, doing: 0, review: 0, done: 300 } })).health;
    expect(at(315)).toBe("on_track");
    expect(at(316)).toBe("heading_over");
  });

  it("weights project progress by budget and counts flagged items", () => {
    const done = usage({ budgetMinutes: 900, loggedMinutes: 900, estimateByStatus: { ...emptyEstimates(), done: 10 } });
    const untouched = usage({ budgetMinutes: 100, estimateByStatus: { ...emptyEstimates(), todo: 100 } });
    expect(summariseProject([done, untouched])).toMatchObject({ progress: 0.9, budgetMinutes: 1000, expectedMinutes: 1000, flagged: 0, health: "on_track" });
    expect(summariseProject([]).health).toBe("unplanned");
  });

  it("prices the remaining hours at the average cost so far", () => {
    const margin = forecastMargin({ priceMinor: 100_000, costSoFarMinor: 30_000, loggedMinutes: 600, expectedMinutes: 1200, fallbackHourlyMinor: 0 });
    expect(margin).toMatchObject({ expectedCostMinor: 60_000, expectedMarginMinor: 40_000 });
  });
});

describe("money", () => {
  it("round-trips through the editable form", () => {
    for (const minor of [0, 5, 1999, 125_050, 9_999_999]) expect(parseMoney(toMoneyInput(minor, "USD"), "USD")).toBe(minor);
  });
  it.each(["", "abc", "1.005", "-5", "1,00", "1e3", "."])("refuses %j", (text) => expect(parseMoney(text, "USD")).toBeNull());
  it("follows the currency's own number of decimals", () => {
    expect(parseMoney("1500", "JPY")).toBe(1500);
    expect(parseMoney("1.5", "JPY")).toBeNull();
    expect(formatMoney(1_250_00, "USD")).toBe("$1,250");
    expect(formatMoney(1_250_50, "USD")).toBe("$1,250.50");
  });
});

describe("duration", () => {
  it.each([["1h 30m", 90], ["1h30m", 90], ["90m", 90], ["1:30", 90], ["1.5", 90], ["2h", 120], [" 2 ", 120]])("reads %j", (text, minutes) =>
    expect(parseDuration(text)).toBe(minutes),
  );
  it.each(["", "h", "m", "1:75", "soon", "-1"])("refuses %j", (text) => expect(parseDuration(text)).toBeNull());
  it("formats", () => expect([0, 45, 60, 95].map(formatHours)).toEqual(["0h", "45m", "1h", "1h 35m"]));
});

describe("board moves", () => {
  const board: BoardTask[] = [
    { id: "a", status: "todo" },
    { id: "b", status: "todo" },
    { id: "c", status: "doing" },
  ];
  const ids = (tasks: BoardTask[], status: string) => tasks.filter((t) => t.status === status).map((t) => t.id);

  it("lands before its neighbour, or at the end without one", () => {
    expect(ids(applyMove(board, { taskId: "a", status: "doing", beforeId: "c" }), "doing")).toEqual(["a", "c"]);
    expect(ids(applyMove(board, { taskId: "a", status: "doing", beforeId: null }), "doing")).toEqual(["c", "a"]);
  });
  it("goes to the end when the neighbour has left the column", () => {
    expect(ids(applyMove(board, { taskId: "a", status: "done", beforeId: "c" }), "done")).toEqual(["a"]);
  });
  it("undoes only the failed move when several are pending", () => {
    const first = { requestId: "1", taskId: "a", status: "doing", beforeId: "c" } as const;
    const second = { requestId: "2", taskId: "b", status: "done", beforeId: null } as const;
    expect(ids(withPending(board, [first, second]), "todo")).toEqual([]);
    const afterFirstFails = withPending(board, [second]);
    expect(ids(afterFirstFails, "todo")).toEqual(["a"]);
    expect(ids(afterFirstFails, "done")).toEqual(["b"]);
  });
  it("drops onto a card from above, from below and from another column", () => {
    const three: BoardTask[] = [...board.slice(0, 2), { id: "d", status: "todo" }, { id: "c", status: "doing" }];
    const after = (taskId: string, target: Parameters<typeof moveOnto>[2]) => {
      const move = moveOnto(three, taskId, target);
      return move && applyMove(three, move);
    };
    expect(ids(after("a", { taskId: "b" }) ?? [], "todo")).toEqual(["b", "a", "d"]);
    expect(ids(after("a", { taskId: "d" }) ?? [], "todo")).toEqual(["b", "d", "a"]);
    expect(ids(after("d", { taskId: "a" }) ?? [], "todo")).toEqual(["d", "a", "b"]);
    expect(ids(after("a", { taskId: "c" }) ?? [], "doing")).toEqual(["a", "c"]);
    expect(ids(after("a", { column: "done" }) ?? [], "done")).toEqual(["a"]);
    expect(after("a", { taskId: "a" })).toBeNull();
  });
  it("recognises a drop in the same place", () => {
    expect(isNoop(board, { taskId: "a", status: "todo", beforeId: "b" })).toBe(true);
    expect(isNoop(board, { taskId: "a", status: "todo", beforeId: null })).toBe(false);
    expect(isNoop(board, { taskId: "c", status: "doing", beforeId: null })).toBe(true);
  });
});

describe("rules", () => {
  it("lets only a client decide a change order, and only an owner see margin", () => {
    expect((["owner", "member", "client"] as const).filter((r) => can(r, "change_order:decide"))).toEqual(["client"]);
    expect((["owner", "member", "client"] as const).filter((r) => can(r, "margin:read"))).toEqual(["owner"]);
  });
  it("treats decided versions as final", () => {
    for (const final of ["approved", "declined", "withdrawn"] as const) {
      expect((["draft", "sent", "approved", "declined", "withdrawn"] as const).some((to) => canTransition(final, to))).toBe(false);
    }
    expect(canTransition("draft", "approved")).toBe(false);
    expect(canRevise("approved")).toBe(false);
    expect(canRevise("declined")).toBe(true);
  });
  it("adds up lines", () => {
    expect(totalOf([{ priceMinor: 100, budgetMinutes: 30 }, { priceMinor: 250, budgetMinutes: 60 }])).toEqual({ priceMinor: 350, budgetMinutes: 90 });
  });
  it("prices an overrun at the rate the item was sold for", () => {
    const item = { priceMinor: 12_000_00, budgetMinutes: 80 * 60 };
    expect(coverOverrun(item, 109.2 * 60)).toEqual({ budgetMinutes: 30 * 60, priceMinor: 4_500_00 });
    expect(coverOverrun(item, 80 * 60)).toBeNull();
  });
  it("applies plan limits", () => {
    expect(hasRoom(PLANS.solo, "activeProjects", 2)).toBe(true);
    expect(hasRoom(PLANS.solo, "activeProjects", 3)).toBe(false);
    expect(hasRoom(PLANS.agency, "seats", 10_000)).toBe(true);
    expect(fitsPlan(PLANS.solo, { activeProjects: 3, seats: 6 })).toBe(false);
  });
});
