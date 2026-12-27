import { expect, it } from "vitest";
import { addMonths } from "./pause";

it.each([
  ["2026-12-27T17:30:00Z", 1, "2027-01-27T17:30:00Z"],
  ["2026-12-27T17:30:00Z", 3, "2027-03-27T17:30:00Z"],
  ["2027-01-31T08:00:00Z", 1, "2027-02-28T08:00:00Z"],
  ["2028-01-31T08:00:00Z", 1, "2028-02-29T08:00:00Z"],
  ["2027-11-30T23:59:59Z", 3, "2028-02-29T23:59:59Z"],
])("%s and %i months is %s", (from, months, expected) => {
  expect(addMonths(new Date(from), months)).toEqual(new Date(expected));
});
