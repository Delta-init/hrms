"use client";
import { useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, MailCheck } from "lucide-react";
import axios from "axios";
import { forgotPasswordSchema, type ForgotPasswordFormValues } from "@/lib/validations/authSchema";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthShell } from "./AuthShell";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5055/api/v1";
const enter = "animate-in fade-in-0 slide-in-from-bottom-3 duration-500 fill-mode-both ease-out";

/** Forgot password (2026-12-10): asks for a reset link. Says the same whether or not the email has an account. */
export function ForgotPasswordForm() {
  const [submitting, setSubmitting] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors } } = useForm<ForgotPasswordFormValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  });

  const onSubmit = async (data: ForgotPasswordFormValues) => {
    setSubmitting(true);
    try {
      await axios.post(`${API_URL}/auth/forgot-password`, { email: data.email });
      setSentTo(data.email);
    } catch (err) {
      const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message
        ?? (err instanceof Error ? err.message : "Could not send the reset link");
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell>
      <div className={enter}>
        <div className="mb-8 text-center">
          <h1 className="text-4xl font-bold tracking-tight text-neutral-900">Forgot password</h1>
          <p className="mt-3 text-sm text-neutral-500">Enter your email and we&apos;ll send you a link to choose a new password.</p>
        </div>

        {sentTo ? (
          <div className="space-y-4 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary"><MailCheck className="h-6 w-6" /></div>
            <p className="text-sm text-neutral-700">
              If <span className="font-semibold">{sentTo}</span> has an HRMS account, a reset link is on its way. It works once and expires in 30 minutes.
            </p>
            <p className="text-xs text-neutral-500">Nothing arrived? Check spam, or ask HR.</p>
            <Link href="/login" className="inline-block text-sm font-semibold text-primary hover:underline">Back to sign in</Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="email" className="text-neutral-700">Email</Label>
              <Input id="email" type="email" autoComplete="email" placeholder="you@company.com" className="h-12 rounded-lg border-neutral-200 bg-white" {...register("email")} />
              {errors.email && <p className="text-xs text-destructive">{errors.email.message}</p>}
            </div>
            <Button type="submit" disabled={submitting} className="h-12 w-full rounded-lg text-sm font-semibold">
              {submitting ? <><Loader2 className="h-4 w-4 animate-spin" />Sending...</> : "Send reset link"}
            </Button>
            <p className="text-center text-sm text-neutral-500">
              Remembered it? <Link href="/login" className="font-semibold text-primary hover:underline">Back to sign in</Link>
            </p>
          </form>
        )}
      </div>
    </AuthShell>
  );
}
