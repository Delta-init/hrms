import { z } from "zod";

const kind = z.enum(["payment", "deduction"]);
const month = z.string().regex(/^\d{4}-\d{2}$/, "Month must be YYYY-MM");

export const createOneTimeSchema = z.object({
  employee: z.string().min(1, "Employee is required"),
  kind,
  label: z.string().min(1, "Label is required").max(80),
  amount: z.coerce.number().min(0, "Amount cannot be negative"),
  month,
  notes: z.string().max(300).optional(),
  /** Payments only: "finance" sends it to finance to pay directly, off the payslip. */
  payVia: z.enum(["payslip", "finance"]).optional(),
  /** Settles everything with the person — finance-paid payments only. */
  finalSettlement: z.boolean().optional(),
}).refine((v) => v.kind === "payment" || v.payVia !== "finance", {
  message: "Only a payment can be sent to finance to pay",
  path: ["payVia"],
}).refine((v) => !v.finalSettlement || (v.kind === "payment" && v.payVia === "finance"), {
  message: "A final settlement is a payment finance pays",
  path: ["finalSettlement"],
});

export const updateOneTimeSchema = z.object({
  kind: kind.optional(),
  label: z.string().min(1).max(80).optional(),
  amount: z.coerce.number().min(0).optional(),
  month: month.optional(),
  notes: z.string().max(300).optional().nullable(),
  /** Can be changed at any time, even after finance paid it: it moves no money, only who payroll covers. */
  finalSettlement: z.boolean().optional(),
});

export type CreateOneTimeInput = z.infer<typeof createOneTimeSchema>;
export type UpdateOneTimeInput = z.infer<typeof updateOneTimeSchema>;
