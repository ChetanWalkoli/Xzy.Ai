import type { CookieOptions, Request, Response } from "express";
import { toAuthUserDto } from "@xzy/database";
import type {
  ChangePasswordInput,
  ForgotPasswordInput,
  LoginInput,
  MfaCodeInput,
  MfaRecoveryInput,
  RegisterInput,
  ResetPasswordInput,
  VerifyEmailInput
} from "@xzy/validation";
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from "../../middleware/csrf.js";
import type { AuthService, SessionTokens } from "./auth.service.js";

export interface CookieConfig {
  domain: string;
  secure: boolean;
  sameSite: "lax" | "strict" | "none";
}

export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly cookieConfig: CookieConfig
  ) {}

  private setAuthCookies(res: Response, tokens: SessionTokens): void {
    const shared: CookieOptions = {
      path: "/",
      secure: this.cookieConfig.secure,
      sameSite: this.cookieConfig.sameSite,
      expires: tokens.expiresAt,
      ...(this.cookieConfig.domain ? { domain: this.cookieConfig.domain } : {})
    };

    res.cookie(SESSION_COOKIE_NAME, tokens.rawSessionToken, {
      ...shared,
      httpOnly: true
    });

    res.cookie(CSRF_COOKIE_NAME, tokens.csrfToken, {
      ...shared,
      httpOnly: false
    });
  }

  private clearAuthCookies(res: Response): void {
    const shared: CookieOptions = {
      path: "/",
      secure: this.cookieConfig.secure,
      sameSite: this.cookieConfig.sameSite,
      ...(this.cookieConfig.domain ? { domain: this.cookieConfig.domain } : {})
    };

    res.clearCookie(SESSION_COOKIE_NAME, { ...shared, httpOnly: true });
    res.clearCookie(CSRF_COOKIE_NAME, { ...shared, httpOnly: false });
  }

  private sendSuccess<T>(res: Response, status: number, data: T): void {
    res.status(status).json({
      success: true,
      data,
      meta: { requestId: String(res.locals.requestId) }
    });
  }

  register = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.register(req.body as RegisterInput);
    this.sendSuccess(res, 201, data);
  };

  verifyEmail = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.verifyEmail((req.body as VerifyEmailInput).token);
    this.sendSuccess(res, 200, data);
  };

  resendVerification = async (req: Request, res: Response): Promise<void> => {
    await this.authService.resendVerification(req.auth!.user);
    this.sendSuccess(res, 200, { sent: true });
  };

  login = async (req: Request, res: Response): Promise<void> => {
    const { result, tokens } = await this.authService.login(req.body as LoginInput, {
      userAgent: req.header("user-agent") ?? "unknown",
      ipAddress: req.ip ?? "unknown"
    });
    this.setAuthCookies(res, tokens);
    this.sendSuccess(res, 200, result);
  };

  logout = async (req: Request, res: Response): Promise<void> => {
    await this.authService.logout(req.auth!.session._id);
    this.clearAuthCookies(res);
    this.sendSuccess(res, 200, { loggedOut: true });
  };

  logoutAll = async (req: Request, res: Response): Promise<void> => {
    await this.authService.logoutAll(req.auth!.user._id);
    this.clearAuthCookies(res);
    this.sendSuccess(res, 200, { loggedOutAll: true });
  };

  me = async (req: Request, res: Response): Promise<void> => {
    this.sendSuccess(res, 200, {
      user: toAuthUserDto(req.auth!.user),
      mfaPending: !req.auth!.mfaVerified
    });
  };

  listSessions = async (req: Request, res: Response): Promise<void> => {
    const sessions = await this.authService.listSessions(
      req.auth!.user._id,
      req.auth!.session._id.toString()
    );
    this.sendSuccess(res, 200, { sessions });
  };

  revokeSession = async (req: Request, res: Response): Promise<void> => {
    const sessionId = String(req.params.sessionId);
    await this.authService.revokeSession(req.auth!.user._id, sessionId);
    if (sessionId === req.auth!.session._id.toString()) {
      this.clearAuthCookies(res);
    }
    this.sendSuccess(res, 200, { revoked: true });
  };

  forgotPassword = async (req: Request, res: Response): Promise<void> => {
    await this.authService.forgotPassword((req.body as ForgotPasswordInput).email);
    this.sendSuccess(res, 200, {
      message: "If an account with that email exists, a password reset link has been sent."
    });
  };

  resetPassword = async (req: Request, res: Response): Promise<void> => {
    await this.authService.resetPassword(req.body as ResetPasswordInput);
    this.clearAuthCookies(res);
    this.sendSuccess(res, 200, { reset: true });
  };

  changePassword = async (req: Request, res: Response): Promise<void> => {
    const { tokens } = await this.authService.changePassword(
      req.auth!.user._id,
      req.auth!.session._id,
      req.body as ChangePasswordInput
    );
    this.setAuthCookies(res, tokens);
    this.sendSuccess(res, 200, { changed: true });
  };

  enrollMfa = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.enrollAdminMfa(req.auth!.user._id);
    this.sendSuccess(res, 200, data);
  };

  verifyMfaEnrollment = async (req: Request, res: Response): Promise<void> => {
    const { result, tokens } = await this.authService.verifyAdminMfaEnrollment(
      req.auth!.user._id,
      req.auth!.session._id,
      (req.body as MfaCodeInput).code
    );
    this.setAuthCookies(res, tokens);
    this.sendSuccess(res, 200, result);
  };

  verifyMfa = async (req: Request, res: Response): Promise<void> => {
    const { user, tokens } = await this.authService.verifyAdminMfaLogin(
      req.auth!.user._id,
      req.auth!.session._id,
      (req.body as MfaCodeInput).code
    );
    this.setAuthCookies(res, tokens);
    this.sendSuccess(res, 200, { user });
  };

  verifyMfaRecovery = async (req: Request, res: Response): Promise<void> => {
    const { user, tokens } = await this.authService.verifyAdminMfaRecovery(
      req.auth!.user._id,
      req.auth!.session._id,
      (req.body as MfaRecoveryInput).recoveryCode
    );
    this.setAuthCookies(res, tokens);
    this.sendSuccess(res, 200, { user });
  };
}
