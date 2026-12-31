import { describe, expect, it } from "vitest";
import { day, ended, moved, signed } from "./format";
import { niceMax, percentMax, topOf } from "./scale";

describe("dates", () => {
  it("shows a stored moment as its New York date", () => {
    expect(day("2026-12-31T04:08:00Z")).toBe("Dec 30, 2026");
    expect(day("2026-12-31T05:00:00Z")).toBe("Dec 31, 2026");
    expect(day("2026-07-02T03:59:00Z")).toBe("Jul 1, 2026");
  });
  it("leaves a plain date alone", () => { expect(day("2027-01-12")).toBe("Jan 12, 2027"); });
});

describe("sentences that end with a title", () => {
  it("get a period unless the title brings its own end", () => {
    expect(["Stair sign", "“Stair sign”", "Co."].map(ended)).toEqual(["Stair sign.", "“Stair sign”.", "Co."]);
    for (const title of ["Who gets the window?", "“Who gets the window?”", "Closed today!", "It is quiet here."]) expect(ended(title)).toBe(title);
  });
});

describe("differences", () => {
  it("never shows minus zero", () => {
    expect(signed(-0.001, 2)).toBe("0.00");
    expect(signed(0.04)).toBe("0.0");
    expect([signed(-0.06), signed(0.5), signed(-12000, 0)]).toEqual(["−0.1", "+0.5", "−12000"]);
  });
  it("turn into words that never say 0.0", () => {
    expect([moved(0.97, " percentage points"), moved(-1.24, "%"), moved(0, "%")]).toEqual(["rose by 1.0 percentage points", "fell by 1.2%", "stayed the same"]);
    expect([moved(0.04, "%"), moved(-0.04, "%")]).toEqual(["rose by less than 0.1%", "fell by less than 0.1%"]);
  });
});

describe("percentage axes", () => {
  it("keep one scale when a share rises a little", () => {
    expect([25.0, 25.5].map(percentMax)).toEqual([30, 30]);
    expect([5.0, 5.5].map(percentMax)).toEqual([6, 6]);
    expect([9.72, 9.78].map(percentMax)).toEqual([10, 10]);
  });
  it("always hold the largest value and stop at 100", () => {
    for (let n = 0.01; n <= 100; n += 0.37) expect(percentMax(n)).toBeGreaterThanOrEqual(n);
    expect([10, 100, 20.000000000001].map(percentMax)).toEqual([10, 100, 20]);
    expect([topOf([]), topOf([null, 0.27], true), topOf([null, 270])]).toEqual([1, niceMax(0.27), niceMax(270)]);
  });
});
