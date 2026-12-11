import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type {
  AuthUserDto,
  NotificationPreferencesDto,
  UserRole,
  UserStatus
} from "@xzy/shared-types";

export interface UserMfaSubdoc {
  enabled: boolean;
  secretEncrypted: string | null;
  recoveryCodeHashes: string[];
  enrolledAt: Date | null;
}

export interface UserDocument extends Document {
  _id: Types.ObjectId;
  name: string;
  email: string | null;
  emailNormalized: string | null;
  passwordHash: string;
  role: UserRole;
  status: UserStatus;
  emailVerifiedAt: Date | null;
  emailVerificationTokenHash: string | null;
  emailVerificationExpiresAt: Date | null;
  passwordResetTokenHash: string | null;
  passwordResetExpiresAt: Date | null;
  mfa: UserMfaSubdoc;
  notificationPreferences: NotificationPreferencesDto;
  acceptedTermsAt: Date;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const userMfaSchema = new Schema<UserMfaSubdoc>(
  {
    enabled: { type: Boolean, required: true, default: false },
    secretEncrypted: { type: String, default: null, select: false },
    recoveryCodeHashes: { type: [String], default: [], select: false },
    enrolledAt: { type: Date, default: null }
  },
  { _id: false }
);

const notificationPreferencesSchema = new Schema<NotificationPreferencesDto>(
  {
    emailProduct: { type: Boolean, required: true, default: true },
    emailBilling: { type: Boolean, required: true, default: true },
    inAppAll: { type: Boolean, required: true, default: true }
  },
  { _id: false }
);

const userSchema = new Schema<UserDocument>(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    email: { type: String, default: null, trim: true, lowercase: true },
    emailNormalized: { type: String, default: null, trim: true, lowercase: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ["user", "admin"], required: true, default: "user" },
    status: {
      type: String,
      enum: ["active", "suspended", "pending_deletion", "anonymized"],
      required: true,
      default: "active"
    },
    emailVerifiedAt: { type: Date, default: null },
    emailVerificationTokenHash: { type: String, default: null, select: false },
    emailVerificationExpiresAt: { type: Date, default: null },
    passwordResetTokenHash: { type: String, default: null, select: false },
    passwordResetExpiresAt: { type: Date, default: null },
    mfa: { type: userMfaSchema, required: true, default: () => ({ enabled: false, secretEncrypted: null, recoveryCodeHashes: [], enrolledAt: null }) },
    notificationPreferences: {
      type: notificationPreferencesSchema,
      required: true,
      default: () => ({ emailProduct: true, emailBilling: true, inAppAll: true })
    },
    acceptedTermsAt: { type: Date, required: true },
    lastLoginAt: { type: Date, default: null }
  },
  {
    timestamps: true,
    collection: "users"
  }
);

userSchema.index(
  { emailNormalized: 1 },
  {
    unique: true,
    partialFilterExpression: { emailNormalized: { $type: "string" } }
  }
);
userSchema.index({ status: 1, createdAt: -1 });

export function toAuthUserDto(user: UserDocument): AuthUserDto {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    emailVerified: user.emailVerifiedAt !== null,
    mfaEnabled: Boolean(user.mfa?.enabled),
    createdAt: user.createdAt.toISOString()
  };
}

export const UserModel: Model<UserDocument> =
  (mongoose.models.User as Model<UserDocument> | undefined) ??
  mongoose.model<UserDocument>("User", userSchema);
