import { describe, expect, it } from "vitest";
import { API_ROUTES } from "@xzy/api-contracts";

describe("web bootstrap contracts", () => {
  it("uses versioned /api/v1 health route", () => {
    expect(API_ROUTES.health).toBe("/api/v1/health");
  });
});
