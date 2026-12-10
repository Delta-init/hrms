import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().email("Please enter a valid email address"),
  password: z.string().min(1, "Password is required"),
});

const strongPassword = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .regex(/[A-Z]/, "Must contain at least one uppercase letter")
  .regex(/[a-z]/, "Must contain at least one lowercase letter")
  .regex(/[0-9]/, "Must contain at least one number");

export const setPasswordSchema = z
  .object({
    email: z.string().email("Please enter a valid email address"),
    temporaryPassword: z.string().min(1, "Temporary password is required"),
    newPassword: strongPassword,
    confirmPassword: z.string().min(1, "Please confirm your new password"),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

/** Forgot password (2026-12-10). */
export const forgotPasswordSchema = z.object({ email: z.string().email("Please enter a valid email address") });
export const resetPasswordSchema = z
  .object({ newPassword: strongPassword, confirmPassword: z.string().min(1, "Please confirm your new password") })
  .refine((data) => data.newPassword === data.confirmPassword, { message: "Passwords do not match", path: ["confirmPassword"] });
export type ForgotPasswordFormValues = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordFormValues = z.infer<typeof resetPasswordSchema>;

export type LoginFormValues = z.infer<typeof loginSchema>;
export type SetPasswordFormValues = z.infer<typeof setPasswordSchema>;
