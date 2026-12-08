import { Router, type Request, type Response } from "express";
import { UserModel, toAuthUserDto } from "@xzy/database";
import { updateProfileSchema, type UpdateProfileInput } from "@xzy/validation";
import { requireAuth } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { asyncHandler } from "../../utils/errors.js";

export function createUsersRouter(): Router {
  const router = Router();

  router.get(
    "/me",
    asyncHandler(requireAuth),
    asyncHandler(async (req: Request, res: Response) => {
      res.status(200).json({
        success: true,
        data: { user: toAuthUserDto(req.auth!.user) },
        meta: { requestId: String(res.locals.requestId) }
      });
    })
  );

  router.patch(
    "/me",
    asyncHandler(requireAuth),
    validateBody(updateProfileSchema),
    asyncHandler(async (req: Request, res: Response) => {
      const { name } = req.body as UpdateProfileInput;
      const updated = await UserModel.findByIdAndUpdate(
        req.auth!.user._id,
        { $set: { name } },
        { new: true }
      );
      res.status(200).json({
        success: true,
        data: { user: toAuthUserDto(updated!) },
        meta: { requestId: String(res.locals.requestId) }
      });
    })
  );

  return router;
}
