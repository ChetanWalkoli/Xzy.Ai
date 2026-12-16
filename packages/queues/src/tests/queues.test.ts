import { describe, expect, it, vi } from "vitest";
import type { Queue } from "bullmq";
import {
  assertSafeRedisUrlForEnvironment,
  createRedisConnection,
  enqueueEmailJob,
  redactRedisUrl,
  type EmailJobPayload
} from "../index.js";

describe("email queue enqueueing", () => {
  it("enqueues email job with idempotency jobId", async () => {
    const add = vi.fn().mockResolvedValue({ id: "verify-user-1" });
    const fakeQueue = { add } as unknown as Queue<EmailJobPayload>;

    const payload: EmailJobPayload = {
      type: "verification",
      to: "user@example.com",
      recipientName: "User",
      actionUrl: "http://localhost:5173/verify-email?token=tok123",
      idempotencyKey: "verify-user-1"
    };

    const jobId = await enqueueEmailJob(fakeQueue, payload);

    expect(jobId).toBe("verify-user-1");
    expect(add).toHaveBeenCalledWith("verification", payload, {
      jobId: "verify-user-1",
      removeOnComplete: true,
      removeOnFail: true
    });
  });

  it("replaces colons in idempotencyKey so BullMQ v5 accepts notification email jobIds", async () => {
    const add = vi.fn().mockResolvedValue({ id: "notif-email-low-cr-u1-2026-12-12" });
    const fakeQueue = { add } as unknown as Queue<EmailJobPayload>;

    await enqueueEmailJob(fakeQueue, {
      type: "low_credits",
      to: "user@example.com",
      recipientName: "User",
      idempotencyKey: "notif-email-low-cr:u1:2026-12-12"
    });

    expect(add).toHaveBeenCalledWith(
      "low_credits",
      expect.any(Object),
      expect.objectContaining({
        jobId: "notif-email-low-cr-u1-2026-12-12",
        removeOnComplete: true
      })
    );
  });
});

describe("Production Phase 2: Redis TLS, auth, and BullMQ connection hardening", () => {
  it("enforces rediss:// TLS and auth in production/staging and blocks remote Redis in test", () => {
    const prod = assertSafeRedisUrlForEnvironment(
      "rediss://default:supersecret@managed.redis.example.com:6379",
      "production"
    );
    expect(prod.isTls).toBe(true);
    expect(prod.hasAuth).toBe(true);
    expect(prod.isLocalhost).toBe(false);

    expect(() =>
      assertSafeRedisUrlForEnvironment("redis://default:pw@managed.redis.example.com:6379", "production")
    ).toThrow(/must use TLS/i);

    expect(() =>
      assertSafeRedisUrlForEnvironment("rediss://managed.redis.example.com:6379", "production")
    ).toThrow(/authentication credentials/i);

    expect(() =>
      assertSafeRedisUrlForEnvironment("rediss://:pw@127.0.0.1:6380", "production")
    ).toThrow(/must not point to localhost/i);

    expect(() =>
      assertSafeRedisUrlForEnvironment(
        "rediss://default:pw@managed.redis.example.com:6379",
        "test"
      )
    ).toThrow(/local isolated Redis instance/i);

    const dev = assertSafeRedisUrlForEnvironment("redis://127.0.0.1:6380", "development");
    expect(dev.isLocalhost).toBe(true);
  });

  it("redacts Redis credentials from log messages and configures BullMQ-safe TLS options", () => {
    const scrubbed = redactRedisUrl(
      "connect failed for rediss://default:TOP_SECRET_PASS@redis.internal:6379"
    );
    expect(scrubbed).not.toContain("TOP_SECRET_PASS");
    expect(scrubbed).toContain("rediss://<REDACTED>");

    const tlsClient = createRedisConnection(
      "rediss://default:pw@managed.redis.example.com:6379"
    );
    expect(tlsClient.options.maxRetriesPerRequest).toBeNull();
    expect(tlsClient.options.enableReadyCheck).toBe(true);
    expect(tlsClient.options.connectTimeout).toBe(10_000);
    expect(tlsClient.options.tls).toEqual(
      expect.objectContaining({ servername: "managed.redis.example.com" })
    );
    tlsClient.disconnect();
  });

  it("supports explicit private_docker mode only for private service names/RFC1918 IPs with auth", () => {
    const dockerService = assertSafeRedisUrlForEnvironment(
      "redis://:strong_docker_secret@redis:6379",
      "production",
      "private_docker"
    );
    expect(dockerService.hostname).toBe("redis");
    expect(dockerService.hasAuth).toBe(true);

    const rfc1918 = assertSafeRedisUrlForEnvironment(
      "redis://default:strong_docker_secret@172.18.0.4:6379",
      "staging",
      "private_docker"
    );
    expect(rfc1918.hostname).toBe("172.18.0.4");

    expect(() =>
      assertSafeRedisUrlForEnvironment(
        "redis://default:pw@my-db.upstash.io:6379",
        "production",
        "private_docker"
      )
    ).toThrow(/private Docker service name or RFC1918 IP/i);

    expect(() =>
      assertSafeRedisUrlForEnvironment(
        "redis://default:pw@8.8.8.8:6379",
        "production",
        "private_docker"
      )
    ).toThrow(/private Docker service name or RFC1918 IP/i);

    expect(() =>
      assertSafeRedisUrlForEnvironment(
        "redis://:pw@127.0.0.1:6379",
        "production",
        "private_docker"
      )
    ).toThrow(/must not point to localhost/i);

    expect(() =>
      assertSafeRedisUrlForEnvironment("redis://redis:6379", "production", "private_docker")
    ).toThrow(/authentication credentials/i);
  });
});
