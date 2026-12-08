import { z } from "zod";

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sortOrder: z.enum(["asc", "desc"]).default("desc")
});

export const idempotencyKeySchema = z.string().uuid("Idempotency-Key must be a valid UUID v4");

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;
