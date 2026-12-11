import type { Job } from "bullmq";
import { NotificationModel, UserModel, UserPlanModel } from "@xzy/database";
import type { EmailJobPayload, PlanExpiryReminderPayload } from "@xzy/queues";
import type { NotificationType } from "@xzy/shared-types";

export interface WorkerNotificationParams {
  userId: string;
  type: Extract<NotificationType, "low_credits" | "plan_expiring" | "job_failed">;
  title: string;
  message: string;
  actionUrl: string | null;
  dedupeKey: string;
  emailSubject: string;
  emailSummary: string;
  preferenceCategory: "product" | "billing";
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: number }).code === 11000
  );
}

export async function emitWorkerNotification(
  params: WorkerNotificationParams,
  enqueueEmail: (payload: EmailJobPayload) => Promise<void>
): Promise<boolean> {
  const user = await UserModel.findById(params.userId).select(
    "name email status notificationPreferences"
  );
  if (!user || user.status !== "active") {
    return false;
  }

  const prefs = user.notificationPreferences ?? {
    emailProduct: true,
    emailBilling: true,
    inAppAll: true
  };

  let created = false;
  if (prefs.inAppAll) {
    try {
      await NotificationModel.create({
        userId: user._id,
        type: params.type,
        title: params.title,
        message: params.message,
        actionUrl: params.actionUrl,
        dedupeKey: params.dedupeKey
      });
      created = true;
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        // Already emitted for this dedupeKey; skip duplicate email too
        return false;
      }
      throw err;
    }
  }

  const emailAllowed =
    params.preferenceCategory === "billing" ? prefs.emailBilling : prefs.emailProduct;
  if (emailAllowed && user.email) {
    await enqueueEmail({
      type: params.type,
      to: user.email,
      recipientName: user.name,
      subject: params.emailSubject,
      eventSummary: params.emailSummary,
      idempotencyKey: `notif-email-${params.dedupeKey}`
    });
  }

  return created || emailAllowed;
}

export function createPlanExpiryReminderProcessor(
  enqueueEmail: (payload: EmailJobPayload) => Promise<void>
) {
  return async (
    job: Job<PlanExpiryReminderPayload>
  ): Promise<{ delivered: boolean; reason?: string }> => {
    const { userId, userPlanId, expectedExpiresAtIso } = job.data;

    const activePlan = await UserPlanModel.findOne({
      _id: userPlanId,
      userId,
      status: "active"
    });

    if (!activePlan || !activePlan.expiresAt) {
      return { delivered: false, reason: "plan_inactive_or_missing" };
    }

    if (activePlan.expiresAt.toISOString() !== expectedExpiresAtIso) {
      return { delivered: false, reason: "expiry_changed" };
    }

    const delivered = await emitWorkerNotification(
      {
        userId,
        type: "plan_expiring",
        title: `${activePlan.planName} expires in 3 days`,
        message: `Your ${activePlan.planName} 30-day pass expires on ${activePlan.expiresAt.toISOString().slice(0, 10)}.`,
        actionUrl: "/pricing",
        dedupeKey: `plan-exp:${userPlanId}`,
        emailSubject: `Your ${activePlan.planName} plan expires in 3 days`,
        emailSummary: `Your active ${activePlan.planName} pass will expire on ${activePlan.expiresAt.toISOString().slice(0, 10)}.`,
        preferenceCategory: "billing"
      },
      enqueueEmail
    );

    return { delivered };
  };
}
