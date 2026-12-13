import mongoose, { type ClientSession } from "mongoose";

export { mongoose };
export { Types } from "mongoose";

export * from "./models/user.model.js";
export * from "./models/session.model.js";
export * from "./models/plan.model.js";
export * from "./models/user-plan.model.js";
export * from "./models/credit-wallet.model.js";
export * from "./models/credit-grant.model.js";
export * from "./models/credit-ledger.model.js";
export * from "./models/credit-reservation.model.js";
export * from "./models/audit-log.model.js";
export * from "./models/humanization-job.model.js";
export * from "./models/humanization-result.model.js";
export * from "./models/outbox-event.model.js";
export * from "./models/payment.model.js";
export * from "./models/webhook-event.model.js";
export * from "./models/document.model.js";
export * from "./models/notification.model.js";
export * from "./models/notification-dedupe.model.js";
export * from "./models/support-ticket.model.js";
export * from "./models/support-message.model.js";
export * from "./models/deletion-request.model.js";
export * from "./services/credits.service.js";
export * from "./services/credit-migration.js";

export interface ConnectDatabaseOptions {
  maxPoolSize?: number;
  minPoolSize?: number;
  serverSelectionTimeoutMS?: number;
  connectTimeoutMS?: number;
  socketTimeoutMS?: number;
  heartbeatFrequencyMS?: number;
  autoIndex?: boolean;
}

export interface MongoUriSummary {
  protocol: string;
  isLocalhost: boolean;
  isAtlasHost: boolean;
  databaseName: string | null;
  tlsDisabled: boolean;
}

const LOCAL_MONGO_HOST_REGEX = /(?:^|[@,/])(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(?:[:/?,]|$)/i;

let lifecycleListenersAttached = false;

export function redactMongoUri(text: string): string {
  return text.replace(/mongodb(?:\+srv)?:\/\/[^\s"'`]+/gi, "mongodb://<REDACTED>");
}

export function parseMongoUriSummary(uri: string): MongoUriSummary {
  const trimmed = uri.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("MONGODB_URI is not a valid MongoDB connection URI.");
  }

  if (parsed.protocol !== "mongodb:" && parsed.protocol !== "mongodb+srv:") {
    throw new Error('MONGODB_URI must use the "mongodb://" or "mongodb+srv://" protocol.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isLocalhost =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "0.0.0.0" ||
    hostname.endsWith(".localhost") ||
    LOCAL_MONGO_HOST_REGEX.test(trimmed);

  const isAtlasHost = hostname.endsWith(".mongodb.net");
  const rawDbName = parsed.pathname.replace(/^\/+/, "").trim();
  const databaseName = rawDbName.length > 0 ? decodeURIComponent(rawDbName) : null;

  const tlsParam = (parsed.searchParams.get("tls") ?? parsed.searchParams.get("ssl") ?? "").toLowerCase();
  const tlsDisabled = tlsParam === "false" || tlsParam === "0";

  return {
    protocol: parsed.protocol,
    isLocalhost,
    isAtlasHost,
    databaseName,
    tlsDisabled
  };
}

export function isProductionDatabaseTarget(uri: string, nodeEnv?: string): boolean {
  if (nodeEnv === "production") {
    return true;
  }
  try {
    const summary = parseMongoUriSummary(uri);
    const dbLower = (summary.databaseName ?? "").toLowerCase();
    return dbLower === "xzy_prod" || dbLower.includes("prod") || summary.isAtlasHost;
  } catch {
    return false;
  }
}

export function assertSafeMongoUriForEnvironment(
  uri: string,
  nodeEnv: "development" | "test" | "staging" | "production"
): MongoUriSummary {
  const summary = parseMongoUriSummary(uri);
  const dbLower = (summary.databaseName ?? "").toLowerCase();

  if (nodeEnv === "production") {
    if (summary.isLocalhost) {
      throw new Error("MONGODB_URI must not point to localhost/loopback in production.");
    }
    if (summary.tlsDisabled) {
      throw new Error("MONGODB_URI must not disable TLS/SSL in production.");
    }
    if (!summary.databaseName) {
      throw new Error(
        'MONGODB_URI must specify an explicit production database name (e.g. "/xzy_prod") in production.'
      );
    }
    if (
      dbLower === "test" ||
      dbLower.endsWith("_test") ||
      dbLower === "xzy_ai" ||
      dbLower === "xzy_staging"
    ) {
      throw new Error(
        `MONGODB_URI database "${summary.databaseName}" is not permitted when NODE_ENV is "production". Use the dedicated production database (e.g. "xzy_prod").`
      );
    }
    return summary;
  }

  if (nodeEnv === "staging") {
    if (summary.isLocalhost) {
      throw new Error("MONGODB_URI must not point to localhost/loopback in staging.");
    }
    if (summary.tlsDisabled) {
      throw new Error("MONGODB_URI must not disable TLS/SSL in staging.");
    }
    if (!summary.databaseName) {
      throw new Error(
        'MONGODB_URI must specify an explicit staging database name (e.g. "/xzy_staging") in staging.'
      );
    }
    if (dbLower === "xzy_prod" || dbLower === "test" || dbLower.endsWith("_test")) {
      throw new Error(
        `MONGODB_URI database "${summary.databaseName}" is not permitted when NODE_ENV is "staging".`
      );
    }
    return summary;
  }

  if (nodeEnv === "test") {
    if (!summary.isLocalhost || summary.isAtlasHost || dbLower === "xzy_prod" || dbLower === "xzy_staging") {
      throw new Error(
        "MONGODB_URI must point to a local isolated test database when NODE_ENV is \"test\" (Atlas and production/staging databases are blocked)."
      );
    }
    return summary;
  }

  // development
  if (summary.isAtlasHost || dbLower === "xzy_prod" || dbLower === "xzy_staging") {
    throw new Error(
      'MONGODB_URI cannot point to MongoDB Atlas or production/staging databases when NODE_ENV is "development". Use local MongoDB in .env and configure Atlas in .env.production or .env.staging.'
    );
  }

  return summary;
}

function attachConnectionLifecycleListeners(): void {
  if (lifecycleListenersAttached) {
    return;
  }
  lifecycleListenersAttached = true;

  mongoose.connection.on("disconnected", () => {
    console.warn("[database] MongoDB connection disconnected.");
  });

  mongoose.connection.on("reconnected", () => {
    console.info(`[database] MongoDB connection reconnected (db=${getDatabaseName()}).`);
  });

  mongoose.connection.on("error", (err: unknown) => {
    const msg = err instanceof Error ? redactMongoUri(err.message) : "Unknown MongoDB connection error";
    console.error(`[database] MongoDB connection error: ${msg}`);
  });
}

export async function connectDatabase(
  mongoUri: string,
  options: ConnectDatabaseOptions = {}
): Promise<typeof mongoose> {
  attachConnectionLifecycleListeners();

  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }

  const isProdLike = process.env.NODE_ENV === "production" || process.env.NODE_ENV === "staging";

  return mongoose.connect(mongoUri, {
    serverSelectionTimeoutMS: options.serverSelectionTimeoutMS ?? 10_000,
    connectTimeoutMS: options.connectTimeoutMS ?? 10_000,
    socketTimeoutMS: options.socketTimeoutMS ?? 45_000,
    heartbeatFrequencyMS: options.heartbeatFrequencyMS ?? 10_000,
    maxPoolSize: options.maxPoolSize ?? (isProdLike ? 20 : 10),
    minPoolSize: options.minPoolSize ?? (isProdLike ? 2 : 0),
    retryWrites: true,
    retryReads: true,
    ...(typeof options.autoIndex === "boolean" ? { autoIndex: options.autoIndex } : {})
  });
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export function getDatabaseName(): string {
  return mongoose.connection.name || "unknown";
}

export async function pingDatabase(): Promise<boolean> {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    return false;
  }

  try {
    await mongoose.connection.db.admin().ping();
    return true;
  } catch {
    return false;
  }
}

/**
 * Executes a callback inside a MongoDB Replica Set (rs0) ACID transaction.
 */
export async function withMongoTransaction<T>(
  work: (session: ClientSession) => Promise<T>
): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
