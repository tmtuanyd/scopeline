"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/button";
import { FormError, TextField } from "@/components/field";
import { authClient } from "./auth-client";

type Props = { mode: "sign-in" | "sign-up"; next: string; email?: string };

const MIN_PASSWORD = 10;

export function AuthForm({ mode, next, email }: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const isNew = mode === "sign-up";

  const submit = async (form: FormData) => {
    const credentials = { email: String(form.get("email")), password: String(form.get("password")) };
    setIsPending(true);
    setError(null);
    const result = await (isNew ? authClient.signUp.email({ ...credentials, name: String(form.get("name")) }) : authClient.signIn.email(credentials)).catch(() => null);
    if (result && !result.error) {
      router.push(next);
      router.refresh();
      return;
    }
    setIsPending(false);
    setError(messageFor(result?.error.status, isNew));
  };

  const query = next === "/start" ? "" : `?next=${encodeURIComponent(next)}`;
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(new FormData(event.currentTarget));
      }}
    >
      <FormError message={error} />
      {isNew && <TextField name="name" label="Your name" required maxLength={80} autoComplete="name" />}
      <TextField name="email" type="email" label="Email" required autoComplete="email" defaultValue={email} readOnly={email !== undefined} />
      <TextField name="password" type="password" label="Password" required minLength={isNew ? MIN_PASSWORD : 1} autoComplete={isNew ? "new-password" : "current-password"} hint={isNew ? `At least ${MIN_PASSWORD} characters. There is no reset by email yet, so keep it somewhere safe.` : undefined} />
      <Button type="submit" variant="primary" aria-busy={isPending}>
        {isNew ? "Create account" : "Sign in"}
      </Button>
      <p className="text-ink-2">
        {isNew ? "Already have an account? " : "New here? "}
        <Link href={isNew ? `/sign-in${query}` : `/sign-up${query}`} className="text-ink underline underline-offset-4">
          {isNew ? "Sign in" : "Create an account"}
        </Link>
      </p>
    </form>
  );
}

function messageFor(status: number | undefined, isNew: boolean): string {
  if (status === undefined || status === 0) return "Could not reach the server. Check your connection and try again.";
  if (status === 429) return "Too many attempts. Wait a minute and try again.";
  if (status >= 500) return "Something went wrong on our side. Try again in a minute.";
  return isNew ? "This account could not be created. If you already have one with this email, sign in instead." : "The email or the password is not right.";
}
