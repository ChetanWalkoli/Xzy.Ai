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

export async function connectDatabase(mongoUri: string): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }

  return mongoose.connect(mongoUri, {
    serverSelectionTimeoutMS: 5000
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
