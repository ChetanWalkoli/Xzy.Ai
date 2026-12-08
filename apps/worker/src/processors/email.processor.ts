import type { Job } from "bullmq";
import {
  buildPasswordResetEmail,
  buildSecurityAlertEmail,
  buildVerificationEmail,
  type EmailService
} from "@xzy/integrations";
import type { EmailJobPayload } from "@xzy/queues";

export function createEmailJobProcessor(emailService: EmailService) {
  return async (job: Job<EmailJobPayload>): Promise<{ messageId: string }> => {
    const { type, to, recipientName, actionUrl, eventSummary } = job.data;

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
    }

    const result = await emailService.send({
      to,
      subject: template.subject,
      html: template.html,
      text: template.text
    });

    // Never log actionUrl or tokens
    console.log(
      `[worker:email] delivered type=${type} jobId=${job.id ?? "unknown"} messageId=${result.messageId}`
    );

    return result;
  };
}
