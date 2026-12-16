import nodemailer, { type Transporter } from "nodemailer";

export * from "./razorpay.js";

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailService {
  send(message: EmailMessage): Promise<{ messageId: string }>;
}

export interface SmtpEmailConfig {
  provider: "smtp";
  host: string;
  port: number;
  secure: boolean;
  from: string;
  user?: string;
  pass?: string;
}

export type EmailProviderConfig = SmtpEmailConfig;

export class SmtpEmailService implements EmailService {
  private readonly transporter: Transporter;
  private readonly from: string;

  constructor(config: SmtpEmailConfig) {
    this.from = config.from;
    this.transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      disableFileAccess: true,
      disableUrlAccess: true,
      auth: config.user && config.pass ? { user: config.user, pass: config.pass } : undefined
    });
  }

  async send(message: EmailMessage): Promise<{ messageId: string }> {
    const info = await this.transporter.sendMail({
      from: this.from,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text
    });

    return { messageId: info.messageId };
  }
}

export function createEmailService(config: EmailProviderConfig): EmailService {
  switch (config.provider) {
    case "smtp":
      return new SmtpEmailService(config);
  }
}

export function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function buildVerificationEmail(params: {
  recipientName: string;
  verificationUrl: string;
}): Omit<EmailMessage, "to"> {
  const safeName = escapeHtml(params.recipientName);
  const safeUrl = escapeHtml(params.verificationUrl);

  return {
    subject: "Verify your xzy.ai email address",
    text: `Hi ${params.recipientName},\n\nVerify your xzy.ai email address by opening this link (expires in 24 hours):\n${params.verificationUrl}\n\nIf you did not create this account, you can ignore this email.`,
    html: `<div style="font-family:Inter,system-ui,sans-serif;max-width:560px;margin:0 auto;color:#17191d;">
  <h2 style="margin-bottom:12px;">xzy.ai</h2>
  <p>Hi ${safeName},</p>
  <p>Confirm your email address to activate your xzy.ai account. This link expires in 24 hours.</p>
  <p style="margin:24px 0;"><a href="${safeUrl}" style="background:#3478f6;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block;">Verify email</a></p>
  <p style="font-size:12px;color:#717784;">If you did not create this account, you can safely ignore this message.</p>
</div>`
  };
}

export function buildPasswordResetEmail(params: {
  recipientName: string;
  resetUrl: string;
}): Omit<EmailMessage, "to"> {
  const safeName = escapeHtml(params.recipientName);
  const safeUrl = escapeHtml(params.resetUrl);

  return {
    subject: "Reset your xzy.ai password",
    text: `Hi ${params.recipientName},\n\nReset your xzy.ai password using this link (expires in 1 hour):\n${params.resetUrl}\n\nIf you did not request a password reset, you can ignore this email.`,
    html: `<div style="font-family:Inter,system-ui,sans-serif;max-width:560px;margin:0 auto;color:#17191d;">
  <h2 style="margin-bottom:12px;">xzy.ai</h2>
  <p>Hi ${safeName},</p>
  <p>We received a request to reset your password. This link expires in 1 hour and can only be used once.</p>
  <p style="margin:24px 0;"><a href="${safeUrl}" style="background:#3478f6;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block;">Reset password</a></p>
  <p style="font-size:12px;color:#717784;">If you did not request a password reset, no changes have been made.</p>
</div>`
  };
}

export function buildSecurityAlertEmail(params: {
  recipientName: string;
  eventSummary: string;
}): Omit<EmailMessage, "to"> {
  const safeName = escapeHtml(params.recipientName);
  const safeSummary = escapeHtml(params.eventSummary);

  return {
    subject: "xzy.ai security notification",
    text: `Hi ${params.recipientName},\n\nSecurity notice for your xzy.ai account: ${params.eventSummary}\n\nIf this was not you, please reset your password immediately and revoke active sessions.`,
    html: `<div style="font-family:Inter,system-ui,sans-serif;max-width:560px;margin:0 auto;color:#17191d;">
  <h2 style="margin-bottom:12px;">xzy.ai</h2>
  <p>Hi ${safeName},</p>
  <p>Security notice for your account: <strong>${safeSummary}</strong></p>
  <p style="font-size:12px;color:#717784;">If you did not perform this action, reset your password immediately and revoke all active sessions.</p>
</div>`
  };
}

export function buildNotificationEmail(params: {
  recipientName: string;
  subject: string;
  summary: string;
  actionUrl?: string;
  ctaLabel?: string;
}): Omit<EmailMessage, "to"> {
  const safeName = escapeHtml(params.recipientName);
  const safeSummary = escapeHtml(params.summary);
  const safeUrl = params.actionUrl ? escapeHtml(params.actionUrl) : null;
  const safeCta = escapeHtml(params.ctaLabel ?? "Open xzy.ai");

  return {
    subject: params.subject,
    text: `Hi ${params.recipientName},\n\n${params.summary}${params.actionUrl ? `\n\nOpen: ${params.actionUrl}` : ""}`,
    html: `<div style="font-family:Inter,system-ui,sans-serif;max-width:560px;margin:0 auto;color:#17191d;">
  <h2 style="margin-bottom:12px;">xzy.ai</h2>
  <p>Hi ${safeName},</p>
  <p>${safeSummary}</p>
  ${
    safeUrl
      ? `<p style="margin:24px 0;"><a href="${safeUrl}" style="background:#3478f6;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block;">${safeCta}</a></p>`
      : ""
  }
  <p style="font-size:12px;color:#717784;">You can manage optional notification preferences in your xzy.ai account settings.</p>
</div>`
  };
}
