import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import {
  CreditGrantModel,
  CreditLedgerModel,
  CreditReservationModel,
  CreditWalletModel,
  DocumentModel,
  HumanizationJobModel,
  PaymentModel,
  PlanModel,
  SessionModel,
  UserModel,
  UserPlanModel,
  connectDatabase,
  disconnectDatabase
} from "@xzy/database";
import { API_ROUTES } from "@xzy/api-contracts";
import { createApp } from "../app.js";
import { createMemoryRateLimitStore } from "../middleware/rate-limit.js";
import { seedDefaultPlans } from "../scripts/seed-plans.js";

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27018/xzy_ai_phase6_test?replicaSet=rs0";
const TEST_MFA_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function extractCookies(setCookieHeader: string[] | string | undefined): Record<string, string> {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  const map: Record<string, string> = {};
  for (const item of list) {
    const [pair] = item.split(";");
    if (!pair) continue;
    const eqIdx = pair.indexOf("=");
    if (eqIdx === -1) continue;
    map[pair.slice(0, eqIdx).trim()] = decodeURIComponent(pair.slice(eqIdx + 1).trim());
  }
  return map;
}

function cookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("; ");
}

describe("Phase 6 User Dashboard, Documents & Profile API (Real MongoDB rs0)", () => {
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    await connectDatabase(TEST_MONGO_URI);
  });

  afterAll(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      SessionModel.deleteMany({}),
      PlanModel.deleteMany({}),
      UserPlanModel.deleteMany({}),
      CreditWalletModel.deleteMany({}),
      CreditGrantModel.deleteMany({}),
      CreditLedgerModel.deleteMany({}),
      CreditReservationModel.deleteMany({}),
      HumanizationJobModel.deleteMany({}),
      PaymentModel.deleteMany({}),
      DocumentModel.deleteMany({})
    ]);
    await disconnectDatabase();
  });

  beforeEach(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      SessionModel.deleteMany({}),
      PlanModel.deleteMany({}),
      UserPlanModel.deleteMany({}),
      CreditWalletModel.deleteMany({}),
      CreditGrantModel.deleteMany({}),
      CreditLedgerModel.deleteMany({}),
      CreditReservationModel.deleteMany({}),
      HumanizationJobModel.deleteMany({}),
      PaymentModel.deleteMany({}),
      DocumentModel.deleteMany({})
    ]);
    await seedDefaultPlans();

    app = createApp({
      environment: "test",
      webBaseUrl: "http://localhost:5173",
      allowedOrigins: ["http://localhost:5173"],
      sessionTtlHours: 24,
      cookieConfig: { domain: "", secure: false, sameSite: "lax" },
      argon2: { memoryCost: 16384, timeCost: 2, parallelism: 1 },
      mfaEncryptionKey: TEST_MFA_KEY,
      rateLimitStore: createMemoryRateLimitStore(),
      enqueueEmail: async () => {},
      healthDeps: { checkDb: async () => true, checkRedis: async () => true }
    });
  });

  async function registerAndLogin(email: string) {
    await request(app)
      .post(API_ROUTES.auth.register)
      .set("Origin", "http://localhost:5173")
      .send({
        name: "Phase6 User",
        email,
        password: "StrongPassword123!",
        confirmPassword: "StrongPassword123!",
        acceptTerms: true
      });
    await UserModel.updateOne({ email }, { $set: { emailVerifiedAt: new Date() } });
    const loginRes = await request(app)
      .post(API_ROUTES.auth.login)
      .set("Origin", "http://localhost:5173")
      .send({ email, password: "StrongPassword123!" });
    return extractCookies(loginRes.headers["set-cookie"]);
  }

  it("enforces auth, CRUD, pagination, search, ownership isolation, and profile update", async () => {
    // Unauthenticated rejected
    expect((await request(app).get(API_ROUTES.dashboard.overview)).status).toBe(401);
    expect((await request(app).get(API_ROUTES.documents.list)).status).toBe(401);

    const cookiesA = await registerAndLogin("usera-p6@example.com");
    const cookiesB = await registerAndLogin("userb-p6@example.com");

    // Create two documents for User A
    const doc1Res = await request(app)
      .post(API_ROUTES.documents.create)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookiesA))
      .set("x-csrf-token", cookiesA.xzy_csrf!)
      .send({
        title: "Quarterly Engineering Update",
        originalText: "This is the original draft for engineering.",
        humanizedText: "Here is a clear, natural engineering update."
      });
    expect(doc1Res.status).toBe(201);
    const doc1Id = doc1Res.body.data.document.id as string;

    await request(app)
      .post(API_ROUTES.documents.create)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookiesA))
      .set("x-csrf-token", cookiesA.xzy_csrf!)
      .send({
        title: "Customer Onboarding Email",
        originalText: "Welcome to our platform.",
        humanizedText: "Welcome aboard—we are glad to have you with us."
      });

    // Search & pagination
    const searchRes = await request(app)
      .get(`${API_ROUTES.documents.list}?search=Engineering&page=1&limit=10`)
      .set("Cookie", cookieHeader(cookiesA));
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.documents).toHaveLength(1);
    expect(searchRes.body.data.documents[0].title).toBe("Quarterly Engineering Update");

    // User B cannot view, rename, or delete User A's document
    expect(
      (
        await request(app)
          .get(API_ROUTES.documents.byId(doc1Id))
          .set("Cookie", cookieHeader(cookiesB))
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(API_ROUTES.documents.byId(doc1Id))
          .set("Origin", "http://localhost:5173")
          .set("Cookie", cookieHeader(cookiesB))
          .set("x-csrf-token", cookiesB.xzy_csrf!)
          .send({ title: "Hijacked" })
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(API_ROUTES.documents.byId(doc1Id))
          .set("Origin", "http://localhost:5173")
          .set("Cookie", cookieHeader(cookiesB))
          .set("x-csrf-token", cookiesB.xzy_csrf!)
      ).status
    ).toBe(404);

    // User A renames & checks dashboard overview
    const renameRes = await request(app)
      .patch(API_ROUTES.documents.byId(doc1Id))
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookiesA))
      .set("x-csrf-token", cookiesA.xzy_csrf!)
      .send({ title: "Renamed Engineering Update" });
    expect(renameRes.status).toBe(200);
    expect(renameRes.body.data.document.title).toBe("Renamed Engineering Update");

    const overviewRes = await request(app)
      .get(API_ROUTES.dashboard.overview)
      .set("Cookie", cookieHeader(cookiesA));
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.data.wallet.availableCredits).toBe(100);
    expect(overviewRes.body.data.stats.totalDocuments).toBe(2);

    // User A updates profile display name (role remains 'user')
    const profileRes = await request(app)
      .patch(API_ROUTES.users.me)
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookiesA))
      .set("x-csrf-token", cookiesA.xzy_csrf!)
      .send({ name: "Updated Name", role: "admin" });
    expect(profileRes.status).toBe(200);
    expect(profileRes.body.data.user.name).toBe("Updated Name");
    expect(profileRes.body.data.user.role).toBe("user");

    // User A deletes doc1
    const delRes = await request(app)
      .delete(API_ROUTES.documents.byId(doc1Id))
      .set("Origin", "http://localhost:5173")
      .set("Cookie", cookieHeader(cookiesA))
      .set("x-csrf-token", cookiesA.xzy_csrf!);
    expect(delRes.status).toBe(200);
    expect(
      (
        await request(app)
          .get(API_ROUTES.documents.list)
          .set("Cookie", cookieHeader(cookiesA))
      ).body.data.documents
    ).toHaveLength(1);
  });
});
