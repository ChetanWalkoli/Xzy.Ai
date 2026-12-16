import { UnrecoverableError, type Job } from "bullmq";
import {
  buildNotificationEmail,
  buildPasswordResetEmail,
  buildSecurityAlertEmail,
  buildVerificationEmail,
  type EmailService
} from "@xzy/integrations";
import {
  sanitizeEmailJobPayload,
  sanitizeSensitiveText,
  type EmailJobPayload
} from "@xzy/queues";

const NOTIFICATION_EMAIL_META: Record<
  Exclude<EmailJobPayload["type"], "verification" | "password_reset" | "security_alert">,
  { defaultSubject: string; defaultSummary: string; ctaLabel: string }
> = {
  payment_success: {
    defaultSubject: "xzy.ai payment confirmed",
    defaultSummary: "Your payment was verified and your plan credits are now active.",
    ctaLabel: "View Billing"
  },
  payment_failed: {
    defaultSubject: "xzy.ai payment failed",
    defaultSummary: "Your recent payment could not be completed. No credits were deducted.",
    ctaLabel: "Review Billing"
  },
  low_credits: {
    defaultSubject: "xzy.ai low credit balance",
    defaultSummary: "Your available credits are running low.",
    ctaLabel: "View Credits"
  },
  plan_expiring: {
    defaultSubject: "Your xzy.ai paid plan expires in 3 days",
    defaultSummary: "Your active 30-day paid plan will expire in 3 days.",
    ctaLabel: "View Plans"
  },
  job_failed: {
    defaultSubject: "xzy.ai humanization job failed",
    defaultSummary: "A humanization job failed and your reserved credits were refunded.",
    ctaLabel: "View History"
  },
  support_reply: {
    defaultSubject: "New reply on your xzy.ai support ticket",
    defaultSummary: "An administrator replied to your support ticket.",
    ctaLabel: "View Ticket"
  },
  deletion_update: {
    defaultSubject: "xzy.ai account deletion completed",
    defaultSummary:
      "Your xzy.ai account deletion and anonymization request has been completed. Anonymized financial/audit records remain retained per applicable law.",
    ctaLabel: "Visit xzy.ai"
  }
};

const PERMANENT_SMTP_BOUNCE_CODES = new Set([550, 551, 552, 553, 554]);

function isPermanentSmtpBounce(err: unknown): boolean {
  const responseCode = (err as { responseCode?: unknown } | null)?.responseCode;
  return typeof responseCode === "number" && PERMANENT_SMTP_BOUNCE_CODES.has(responseCode);
}

async function scrubJobDataSafely(job: Job<EmailJobPayload>): Promise<void> {
  if (typeof job.updateData === "function") {
    try {
      await job.updateData(sanitizeEmailJobPayload(job.data));
    } catch {
      // Best-effort scrub before completion/final failure; queue removal options also purge data.
    }
  }
}

export function createEmailJobProcessor(emailService: EmailService) {
  return async (job: Job<EmailJobPayload>): Promise<{ messageId: string }> => {
    const { type, to, recipientName, subject, actionUrl, eventSummary } = job.data;

    try {
      let template: { subject: string; html: string; text: string };
      switch (type) {
        case "verification":
          if (!actionUrl) {
            throw new Error("Missing actionUrl for verification email");
          }
          template = buildVerificationEmail({ recipientName, verificationUrl: actionUrl });
          break;
        case "password_reset":
          if (!actionUrl) {
            throw new Error("Missing actionUrl for password reset email");
          }
          template = buildPasswordResetEmail({ recipientName, resetUrl: actionUrl });
          break;
        case "security_alert":
          template = buildSecurityAlertEmail({
            recipientName,
            eventSummary: eventSummary ?? "Account security settings were updated."
          });
          break;
        default: {
          const meta = NOTIFICATION_EMAIL_META[type];
          template = buildNotificationEmail({
            recipientName,
            subject: subject ?? meta.defaultSubject,
            summary: eventSummary ?? meta.defaultSummary,
            actionUrl,
            ctaLabel: meta.ctaLabel
          });
          break;
        }
      }

      const result = await emailService.send({
        to,
        subject: template.subject,
        html: template.html,
        text: template.text
      });

      // SEC-01: Scrub sensitive fields from job data before BullMQ marks the job complete.
      await scrubJobDataSafely(job);

      // Never log actionUrl, email address, or tokens
      console.log(
        `[worker:email] delivered type=${type} jobId=${job.id ?? "unknown"} messageId=${result.messageId}`
      );

      return result;
    } catch (err) {
      const permanentBounce = isPermanentSmtpBounce(err);
      const maxAttempts = job.opts?.attempts ?? 1;
      const isFinalAttempt = permanentBounce || job.attemptsMade + 1 >= maxAttempts;

      // SEC-01: Preserve actionUrl only while retries remain; scrub immediately on final failure or permanent hard bounce.
      if (isFinalAttempt) {
        await scrubJobDataSafely(job);
      }

      const rawMessage = err instanceof Error ? err.message : "Email delivery failed";
      const safeMessage = sanitizeSensitiveText(rawMessage);
      if (permanentBounce) {
        throw new UnrecoverableError(safeMessage);
      }
      const sanitizedError = new Error(safeMessage);
      sanitizedError.name = err instanceof Error ? err.name : "Error";
      throw sanitizedError;
    }
  };
}
