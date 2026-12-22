import { expect, it } from "vitest";
import { safePath } from "./safe-path";

it("only follows paths on this site", () => {
  expect(safePath("/w/studio?show=archived", "/start")).toBe("/w/studio?show=archived");
  for (const value of [undefined, "", "https://evil.example", "//evil.example", "/\\evil.example", "/\t/evil.example", "javascript:alert(1)"]) {
    expect(safePath(value, "/start")).toBe("/start");
  }
});
