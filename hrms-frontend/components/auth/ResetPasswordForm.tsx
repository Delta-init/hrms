"use client";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import axios from "axios";
import { resetPasswordSchema, type ResetPasswordFormValues } from "@/lib/validations/authSchema";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthShell } from "./AuthShell";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5055/api/v1";
const enter = "animate-in fade-in-0 slide-in-from-bottom-3 duration-500 fill-mode-both ease-out";

/** The page the reset email links to (2026-12-10): choose a new password, then sign in with it. */
export function ResetPasswordForm() {
  const router = useRouter();
  const params = useSearchParams();
  const email = params.get("email") ?? "";
  const token = params.get("token") ?? "";
  const [show, setShow] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const { register, handleSubmit, formState: { errors } } = useForm<ResetPasswordFormValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { newPassword: "", confirmPassword: "" },
  });

  const onSubmit = async (data: ResetPasswordFormValues) => {
    setSubmitting(true);
    try {
      await axios.post(`${API_URL}/auth/reset-password`, { email, token, newPassword: data.newPassword });
      toast.success("Password reset — sign in with your new password");
      router.push(`/login?email=${encodeURIComponent(email)}`);
    } catch (err) {
      const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message
        ?? (err instanceof Error ? err.message : "Could not reset the password");
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  const inputCls = "h-12 rounded-lg border-neutral-200 bg-white";
  const broken = !email || !token;

  return (
    <AuthShell>
      <div className={enter}>
        <div className="mb-8 text-center">
          <h1 className="text-4xl font-bold tracking-tight text-neutral-900">Choose a new password</h1>
          {!broken && <p className="mt-3 text-sm text-neutral-500">For <span className="font-medium text-neutral-700">{email}</span></p>}
        </div>

        {broken ? (
          <div className="space-y-4 text-center">
            <p className="text-sm text-neutral-700">This reset link is incomplete. Open the link from the email again, or ask for a new one.</p>
            <Link href="/forgot-password" className="inline-block text-sm font-semibold text-primary hover:underline">Get a new link</Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="newPassword" className="text-neutral-700">New Password</Label>
              <div className="relative">
                <Input id="newPassword" type={show ? "text" : "password"} autoComplete="new-password" placeholder="Min 8 chars, upper, lower, number" className={`${inputCls} pr-11`} {...register("newPassword")} />
                <button type="button" onClick={() => setShow((v) => !v)} tabIndex={-1} aria-label={show ? "Hide password" : "Show password"}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-neutral-400 transition-colors hover:text-neutral-700">
                  {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {errors.newPassword && <p className="text-xs text-destructive">{errors.newPassword.message}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirmPassword" className="text-neutral-700">Confirm New Password</Label>
              <Input id="confirmPassword" type="password" autoComplete="new-password" placeholder="Re-enter your new password" className={inputCls} {...register("confirmPassword")} />
              {errors.confirmPassword && <p className="text-xs text-destructive">{errors.confirmPassword.message}</p>}
            </div>
            <Button type="submit" disabled={submitting} className="h-12 w-full rounded-lg text-sm font-semibold">
              {submitting ? <><Loader2 className="h-4 w-4 animate-spin" />Saving...</> : "Reset password"}
            </Button>
            <p className="text-center text-sm text-neutral-500">
              Link expired? <Link href="/forgot-password" className="font-semibold text-primary hover:underline">Get a new one</Link>
            </p>
          </form>
        )}
      </div>
    </AuthShell>
  );
}
