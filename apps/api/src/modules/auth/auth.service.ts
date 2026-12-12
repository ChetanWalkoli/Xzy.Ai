import type { Types } from "mongoose";
import * as OTPAuth from "otpauth";
import {
  SessionModel,
  UserModel,
  toAuthUserDto,
  toSessionDto,
  type SessionDocument,
  type UserDocument
} from "@xzy/database";
import type { EmailJobPayload } from "@xzy/queues";
import type {
  AdminMfaEnrollResult,
  AdminMfaVerifyEnrollmentResult,
  AuthLoginResult,
  AuthUserDto,
  SessionDto
} from "@xzy/shared-types";
import {
  isDisposableEmail,
  normalizeEmail,
  type ChangePasswordInput,
  type LoginInput,
  type RegisterInput,
  type ResetPasswordInput
} from "@xzy/validation";
import {
  decryptSecret,
  deriveDeviceLabel,
  encryptSecret,
  generateOpaqueToken,
  generateRecoveryCodes,
  hashPassword,
  normalizeRecoveryCode,
  sha256Hex,
  verifyPassword,
  type Argon2Options
} from "../../utils/crypto.js";
import { AppError } from "../../utils/errors.js";

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
// Precomputed dummy Argon2id hash to equalize timing when login email does not exist.
const DUMMY_ARGON2_HASH =
  "$argon2id$v=19$m=65536,t=3,p=1$c29tZXNhbHQxMjM0NTY3OA$9qY5wB5vM7P6j8F8v2k+7xQ1Z8m2N3p4R5s6T7u8V9w";

export interface AuthServiceDeps {
  webBaseUrl: string;
  sessionTtlHours: number;
  argon2: Argon2Options;
  mfaEncryptionKey: string;
  enqueueEmail: (payload: EmailJobPayload) => Promise<void>;
  onUserRegistered?: (userId: Types.ObjectId) => Promise<void>;
  blockDisposableEmails?: boolean;
  extraDisposableEmailDomains?: string[];
}

export interface RequestMeta {
  userAgent: string;
  ipAddress: string;
}

export interface SessionTokens {
  rawSessionToken: string;
  csrfToken: string;
  expiresAt: Date;
}

export class AuthService {
  constructor(private readonly deps: AuthServiceDeps) {}

  private buildSessionExpiry(): Date {
    return new Date(Date.now() + this.deps.sessionTtlHours * 60 * 60 * 1000);
  }

  private async createSession(
    userId: Types.ObjectId,
    meta: RequestMeta,
    mfaVerifiedAt: Date | null
  ): Promise<{ session: SessionDocument; tokens: SessionTokens }> {
    const rawSessionToken = generateOpaqueToken(32);
    const csrfToken = generateOpaqueToken(24);
    const expiresAt = this.buildSessionExpiry();

    const session = await SessionModel.create({
      userId,
      tokenHash: sha256Hex(rawSessionToken),
      userAgent: meta.userAgent.slice(0, 512),
      ipAddress: meta.ipAddress.slice(0, 64),
      deviceLabel: deriveDeviceLabel(meta.userAgent),
      mfaVerifiedAt,
      expiresAt,
      lastActiveAt: new Date()
    });

    return {
      session,
      tokens: { rawSessionToken, csrfToken, expiresAt }
    };
  }

  private async rotateSession(
    sessionId: Types.ObjectId,
    mfaVerifiedAt?: Date
  ): Promise<SessionTokens> {
    const rawSessionToken = generateOpaqueToken(32);
    const csrfToken = generateOpaqueToken(24);
    const expiresAt = this.buildSessionExpiry();

    const update: Record<string, unknown> = {
      tokenHash: sha256Hex(rawSessionToken),
      expiresAt,
      lastActiveAt: new Date()
    };
    if (mfaVerifiedAt) {
      update.mfaVerifiedAt = mfaVerifiedAt;
    }

    await SessionModel.updateOne({ _id: sessionId, revokedAt: null }, { $set: update });

    return { rawSessionToken, csrfToken, expiresAt };
  }

  async register(input: RegisterInput): Promise<{ user: AuthUserDto }> {
    const normalized = normalizeEmail(input.email);
    if (
      (this.deps.blockDisposableEmails ?? true) &&
      isDisposableEmail(normalized, this.deps.extraDisposableEmailDomains ?? [])
    ) {
      throw new AppError(
        400,
        "DISPOSABLE_EMAIL_NOT_ALLOWED",
        "Disposable email addresses are not permitted."
      );
    }

    const existing = await UserModel.findOne({ emailNormalized: normalized }).lean();
    if (existing) {
      throw new AppError(409, "EMAIL_EXISTS", "An account with this email already exists.");
    }

    const passwordHash = await hashPassword(input.password, this.deps.argon2);
    const rawVerifyToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(rawVerifyToken);
    const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS);

    let user: UserDocument;
    try {
      user = await UserModel.create({
        name: input.name,
        email: normalized,
        emailNormalized: normalized,
        passwordHash,
        role: "user", // Hardcoded; public registration can never create admin
        status: "active",
        emailVerificationTokenHash: tokenHash,
        emailVerificationExpiresAt: expiresAt,
        acceptedTermsAt: new Date()
      });
    } catch (err) {
      const code = (err as { code?: number }).code;
      if (code === 11000) {
        throw new AppError(409, "EMAIL_EXISTS", "An account with this email already exists.");
      }
      throw err;
    }

    const verifyUrl = `${this.deps.webBaseUrl}/verify-email?token=${encodeURIComponent(rawVerifyToken)}`;
    await this.deps.enqueueEmail({
      type: "verification",
      to: normalized,
      recipientName: user.name,
      actionUrl: verifyUrl,
      idempotencyKey: `verify-${user._id.toString()}-${tokenHash.slice(0, 16)}`
    });

    if (this.deps.onUserRegistered) {
      await this.deps.onUserRegistered(user._id);
    }

    return { user: toAuthUserDto(user) };
  }

  async verifyEmail(rawToken: string): Promise<{ user: AuthUserDto }> {
    const tokenHash = sha256Hex(rawToken);
    const now = new Date();

    const user = await UserModel.findOneAndUpdate(
      {
        emailVerificationTokenHash: tokenHash,
        emailVerificationExpiresAt: { $gt: now },
        status: "active"
      },
      {
        $set: {
          emailVerifiedAt: now,
          emailVerificationTokenHash: null,
          emailVerificationExpiresAt: null
        }
      },
      { new: true }
    );

    if (!user) {
      throw new AppError(
        400,
        "INVALID_OR_EXPIRED_TOKEN",
        "Verification link is invalid or has expired."
      );
    }

    return { user: toAuthUserDto(user) };
  }

  async resendVerification(user: UserDocument): Promise<void> {
    if (user.emailVerifiedAt !== null) {
      throw new AppError(400, "ALREADY_VERIFIED", "Email address is already verified.");
    }
    if (!user.email) {
      throw new AppError(400, "EMAIL_UNAVAILABLE", "No email address associated with account.");
    }

    const rawVerifyToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(rawVerifyToken);
    const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS);

    await UserModel.updateOne(
      { _id: user._id },
      {
        $set: {
          emailVerificationTokenHash: tokenHash,
          emailVerificationExpiresAt: expiresAt
        }
      }
    );

    const verifyUrl = `${this.deps.webBaseUrl}/verify-email?token=${encodeURIComponent(rawVerifyToken)}`;
    await this.deps.enqueueEmail({
      type: "verification",
      to: user.email,
      recipientName: user.name,
      actionUrl: verifyUrl,
      idempotencyKey: `verify-${user._id.toString()}-${tokenHash.slice(0, 16)}`
    });
  }

  async login(
    input: LoginInput,
    meta: RequestMeta
  ): Promise<{ result: AuthLoginResult; tokens: SessionTokens }> {
    const normalized = normalizeEmail(input.email);
    const user = await UserModel.findOne({ emailNormalized: normalized }).select("+passwordHash");

    if (!user) {
      await verifyPassword(DUMMY_ARGON2_HASH, input.password);
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
    }

    const passwordOk = await verifyPassword(user.passwordHash, input.password);
    if (!passwordOk) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
    }

    if (user.status !== "active") {
      throw new AppError(403, "ACCOUNT_SUSPENDED", "This account is not active.");
    }

    const isAdmin = user.role === "admin";
    const { tokens } = await this.createSession(user._id, meta, null);

    await UserModel.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });

    return {
      result: {
        user: toAuthUserDto(user),
        mfaRequired: isAdmin,
        mfaEnrollmentRequired: isAdmin && !user.mfa.enabled
      },
      tokens
    };
  }

  async logout(sessionId: Types.ObjectId): Promise<void> {
    await SessionModel.updateOne(
      { _id: sessionId, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
  }

  async logoutAll(userId: Types.ObjectId): Promise<void> {
    await SessionModel.updateMany(
      { userId, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
  }

  async listSessions(userId: Types.ObjectId, currentSessionId: string): Promise<SessionDto[]> {
    const sessions = await SessionModel.find({
      userId,
      revokedAt: null,
      expiresAt: { $gt: new Date() }
    }).sort({ lastActiveAt: -1 });

    return sessions.map((session) => toSessionDto(session, currentSessionId));
  }

  async revokeSession(userId: Types.ObjectId, sessionId: string): Promise<void> {
    const updated = await SessionModel.findOneAndUpdate(
      { _id: sessionId, userId, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      { new: true }
    );

    if (!updated) {
      throw new AppError(404, "NOT_FOUND", "Session not found.");
    }
  }

  async forgotPassword(email: string): Promise<void> {
    const normalized = normalizeEmail(email);
    const user = await UserModel.findOne({ emailNormalized: normalized, status: "active" });

    if (!user || !user.email) {
      // Do not expose whether the email exists.
      return;
    }

    const rawResetToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(rawResetToken);
    const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);

    await UserModel.updateOne(
      { _id: user._id },
      {
        $set: {
          passwordResetTokenHash: tokenHash,
          passwordResetExpiresAt: expiresAt
        }
      }
    );

    const resetUrl = `${this.deps.webBaseUrl}/reset-password?token=${encodeURIComponent(rawResetToken)}`;
    await this.deps.enqueueEmail({
      type: "password_reset",
      to: user.email,
      recipientName: user.name,
      actionUrl: resetUrl,
      idempotencyKey: `reset-${user._id.toString()}-${tokenHash.slice(0, 16)}`
    });
  }

  async resetPassword(input: ResetPasswordInput): Promise<void> {
    const tokenHash = sha256Hex(input.token);
    const now = new Date();
    const newPasswordHash = await hashPassword(input.newPassword, this.deps.argon2);

    const user = await UserModel.findOneAndUpdate(
      {
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: { $gt: now },
        status: "active"
      },
      {
        $set: {
          passwordHash: newPasswordHash,
          passwordResetTokenHash: null,
          passwordResetExpiresAt: null
        }
      },
      { new: true }
    );

    if (!user) {
      throw new AppError(
        400,
        "INVALID_OR_EXPIRED_TOKEN",
        "Password reset link is invalid or has expired."
      );
    }

    await SessionModel.updateMany(
      { userId: user._id, revokedAt: null },
      { $set: { revokedAt: now } }
    );

    if (user.email) {
      await this.deps.enqueueEmail({
        type: "security_alert",
        to: user.email,
        recipientName: user.name,
        eventSummary: "Your account password was reset and all active sessions were signed out.",
        idempotencyKey: `sec-reset-${user._id.toString()}-${now.getTime()}`
      });
    }
  }

  async changePassword(
    userId: Types.ObjectId,
    currentSessionId: Types.ObjectId,
    input: ChangePasswordInput
  ): Promise<{ tokens: SessionTokens }> {
    const user = await UserModel.findById(userId).select("+passwordHash");
    if (!user || user.status !== "active") {
      throw new AppError(401, "UNAUTHORIZED", "Account is unavailable.");
    }

    const valid = await verifyPassword(user.passwordHash, input.currentPassword);
    if (!valid) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Current password is incorrect.");
    }

    const newHash = await hashPassword(input.newPassword, this.deps.argon2);
    await UserModel.updateOne({ _id: user._id }, { $set: { passwordHash: newHash } });

    const now = new Date();
    await SessionModel.updateMany(
      { userId: user._id, _id: { $ne: currentSessionId }, revokedAt: null },
      { $set: { revokedAt: now } }
    );

    const tokens = await this.rotateSession(currentSessionId);

    if (user.email) {
      await this.deps.enqueueEmail({
        type: "security_alert",
        to: user.email,
        recipientName: user.name,
        eventSummary: "Your account password was changed and other sessions were signed out.",
        idempotencyKey: `sec-chpw-${user._id.toString()}-${now.getTime()}`
      });
    }

    return { tokens };
  }

  async enrollAdminMfa(userId: Types.ObjectId): Promise<AdminMfaEnrollResult> {
    const user = await UserModel.findById(userId);
    if (!user || user.role !== "admin") {
      throw new AppError(403, "FORBIDDEN", "Administrator role required.");
    }
    if (user.mfa.enabled) {
      throw new AppError(409, "MFA_ALREADY_ENABLED", "MFA is already enabled on this account.");
    }

    const secret = new OTPAuth.Secret({ size: 20 });
    const totp = new OTPAuth.TOTP({
      issuer: "xzy.ai",
      label: user.email ?? user.name,
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret
    });

    const encrypted = encryptSecret(secret.base32, this.deps.mfaEncryptionKey);
    await UserModel.updateOne(
      { _id: user._id },
      { $set: { "mfa.secretEncrypted": encrypted } }
    );

    const base32 = secret.base32;
    const secretMasked = `${base32.slice(0, 4)}••••${base32.slice(-4)}`;

    return {
      otpauthUri: totp.toString(),
      secretMasked
    };
  }

  async verifyAdminMfaEnrollment(
    userId: Types.ObjectId,
    sessionId: Types.ObjectId,
    code: string
  ): Promise<{ result: AdminMfaVerifyEnrollmentResult; tokens: SessionTokens }> {
    const user = await UserModel.findById(userId).select("+mfa.secretEncrypted");
    if (!user || user.role !== "admin") {
      throw new AppError(403, "FORBIDDEN", "Administrator role required.");
    }
    if (user.mfa.enabled) {
      throw new AppError(409, "MFA_ALREADY_ENABLED", "MFA is already enabled.");
    }
    if (!user.mfa.secretEncrypted) {
      throw new AppError(400, "MFA_NOT_ENROLLED", "Start MFA enrollment first.");
    }

    const base32 = decryptSecret(user.mfa.secretEncrypted, this.deps.mfaEncryptionKey);
    const totp = new OTPAuth.TOTP({
      issuer: "xzy.ai",
      label: user.email ?? user.name,
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(base32)
    });

    const delta = totp.validate({ token: code, window: 1 });
    if (delta === null) {
      throw new AppError(401, "INVALID_MFA_CODE", "Invalid authenticator code.");
    }

    const recoveryCodes = generateRecoveryCodes(8);
    const recoveryCodeHashes = recoveryCodes.map((c) => sha256Hex(normalizeRecoveryCode(c)));
    const now = new Date();

    await UserModel.updateOne(
      { _id: user._id },
      {
        $set: {
          "mfa.enabled": true,
          "mfa.enrolledAt": now,
          "mfa.recoveryCodeHashes": recoveryCodeHashes
        }
      }
    );

    const tokens = await this.rotateSession(sessionId, now);

    return {
      result: { recoveryCodes },
      tokens
    };
  }

  async verifyAdminMfaLogin(
    userId: Types.ObjectId,
    sessionId: Types.ObjectId,
    code: string
  ): Promise<{ user: AuthUserDto; tokens: SessionTokens }> {
    const user = await UserModel.findById(userId).select("+mfa.secretEncrypted");
    if (!user || user.role !== "admin") {
      throw new AppError(403, "FORBIDDEN", "Administrator role required.");
    }
    if (!user.mfa.enabled || !user.mfa.secretEncrypted) {
      throw new AppError(400, "MFA_NOT_ENABLED", "Complete MFA enrollment first.");
    }

    const base32 = decryptSecret(user.mfa.secretEncrypted, this.deps.mfaEncryptionKey);
    const totp = new OTPAuth.TOTP({
      issuer: "xzy.ai",
      label: user.email ?? user.name,
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(base32)
    });

    const delta = totp.validate({ token: code, window: 1 });
    if (delta === null) {
      throw new AppError(401, "INVALID_MFA_CODE", "Invalid authenticator code.");
    }

    const tokens = await this.rotateSession(sessionId, new Date());
    return { user: toAuthUserDto(user), tokens };
  }

  async verifyAdminMfaRecovery(
    userId: Types.ObjectId,
    sessionId: Types.ObjectId,
    recoveryCode: string
  ): Promise<{ user: AuthUserDto; tokens: SessionTokens }> {
    const codeHash = sha256Hex(normalizeRecoveryCode(recoveryCode));

    const user = await UserModel.findOneAndUpdate(
      {
        _id: userId,
        role: "admin",
        status: "active",
        "mfa.enabled": true,
        "mfa.recoveryCodeHashes": codeHash
      },
      {
        $pull: { "mfa.recoveryCodeHashes": codeHash }
      },
      { new: true }
    );

    if (!user) {
      throw new AppError(401, "INVALID_RECOVERY_CODE", "Invalid or already used recovery code.");
    }

    const tokens = await this.rotateSession(sessionId, new Date());

    if (user.email) {
      await this.deps.enqueueEmail({
        type: "security_alert",
        to: user.email,
        recipientName: user.name,
        eventSummary: "An administrator MFA recovery code was used to sign in.",
        idempotencyKey: `sec-mfa-rec-${user._id.toString()}-${Date.now()}`
      });
    }

    return { user: toAuthUserDto(user), tokens };
  }
}
