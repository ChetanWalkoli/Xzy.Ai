import type { Request, Response } from "express";
import type { CreateDeletionRequestInput } from "@xzy/validation";
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from "../../middleware/csrf.js";
import type { CookieConfig } from "../auth/auth.controller.js";
import type { PrivacyService } from "./privacy.service.js";

export class PrivacyController {
  constructor(
    private readonly service: PrivacyService,
    private readonly cookieConfig: CookieConfig
  ) {}

  exportData = async (req: Request, res: Response): Promise<void> => {
    const payload = await this.service.exportUserData(
      req.auth!.user._id,
      req.auth!.session._id,
      req.ip ?? null
    );
    const dateStamp = new Date().toISOString().slice(0, 10);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="xzy-data-export-${dateStamp}.json"`
    );
    res.setHeader("Cache-Control", "no-store");
    res.status(200).send(JSON.stringify(payload, null, 2));
  };

  getDeletionRequest = async (req: Request, res: Response): Promise<void> => {
    const deletionRequest = await this.service.getLatestDeletionRequest(req.auth!.user._id);
    res.status(200).json({
      success: true,
      data: { deletionRequest },
      meta: { requestId: String(res.locals.requestId) }
    });
  };

  requestDeletion = async (req: Request, res: Response): Promise<void> => {
    const deletionRequest = await this.service.requestAccountDeletion(
      req.auth!.user._id,
      req.body as CreateDeletionRequestInput,
      req.ip ?? null
    );

    const clearOpts = {
      path: "/",
      sameSite: this.cookieConfig.sameSite,
      secure: this.cookieConfig.secure,
      ...(this.cookieConfig.domain ? { domain: this.cookieConfig.domain } : {})
    };
    res.clearCookie(SESSION_COOKIE_NAME, { ...clearOpts, httpOnly: true });
    res.clearCookie(CSRF_COOKIE_NAME, { ...clearOpts, httpOnly: false });

    res.status(201).json({
      success: true,
      data: { deletionRequest },
      meta: { requestId: String(res.locals.requestId) }
    });
  };
}
