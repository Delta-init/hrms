import { z } from "zod";

/** Any slug — the requester's schedule decides which ones exist. */
const typeEnum = z.string().min(1).max(40).regex(/^[a-z0-9_]+$/, "Invalid leave type");
const statusEnum = z.enum(["pending", "approved", "rejected", "cancelled"]);

export const createLeaveSchema = z.object({
  user: z.string().min(1, "User is required"),
  type: typeEnum,
  startDate: z.coerce.date({ errorMap: () => ({ message: "Valid start date is required" }) }),
  endDate: z.coerce.date({ errorMap: () => ({ message: "Valid end date is required" }) }),
  halfDay: z.boolean().default(false),
  timeZone: z.string().min(1).default("Asia/Dubai"),
  reason: z.string().max(500).optional(),
  status: statusEnum.optional(),
  /** Comp-off leave: the worked days (comp-off credit ids) it is taken against — required for comp_off. */
  compOffCredits: z.array(z.string().regex(/^[a-f0-9]{24}$/, "Invalid worked day")).max(31).optional(),
});

export const updateLeaveSchema = z.object({
  type: typeEnum.optional(),
  startDate: z.coerce.date().optional(),
  endDate: z.coerce.date().optional(),
  halfDay: z.boolean().optional(),
  timeZone: z.string().min(1).optional(),
  reason: z.string().max(500).optional().nullable(),
  compOffCredits: z.array(z.string().regex(/^[a-f0-9]{24}$/, "Invalid worked day")).max(31).optional(),
  // No status/reviewNote here — approving is a distinct action gated on the
  // `approve` permission, via reviewLeaveSchema below.
});

export const reviewLeaveSchema = z.object({
  status: z.enum(["approved", "rejected"]),
  reviewNote: z.string().max(500).optional().nullable(),
});

/** HR setting a request's status by hand — any status, always with a note. */
export const setLeaveStatusSchema = z.object({
  status: z.enum(["pending", "approved", "rejected", "cancelled"]),
  note: z.string().trim().min(3, "Say why the status is changing").max(500),
});

export type CreateLeaveInput = z.infer<typeof createLeaveSchema>;
export type SetLeaveStatusInput = z.infer<typeof setLeaveStatusSchema>;
export type UpdateLeaveInput = z.infer<typeof updateLeaveSchema>;
export type ReviewLeaveInput = z.infer<typeof reviewLeaveSchema>;
