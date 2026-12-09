import { describe, expect, it } from "vitest";
import { calculateCreditsFromWords, countWords } from "../index.js";

describe("credit calculation utility", () => {
  it("counts words accurately across whitespace", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("   \n\t  ")).toBe(0);
    expect(countWords("hello world")).toBe(2);
    expect(countWords("  one   two\nthree\tfour  ")).toBe(4);
  });

  it("computes 1 credit per 100 input words rounded up", () => {
    expect(calculateCreditsFromWords(0)).toBe(0);
    expect(calculateCreditsFromWords(1)).toBe(1);
    expect(calculateCreditsFromWords(100)).toBe(1);
    expect(calculateCreditsFromWords(101)).toBe(2);
    expect(calculateCreditsFromWords(450)).toBe(5);
    expect(calculateCreditsFromWords(500)).toBe(5);
  });
});
