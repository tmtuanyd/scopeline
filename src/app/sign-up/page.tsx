import type { Metadata } from "next";
import { AuthCard } from "@/features/auth/auth-card";
import { AuthForm } from "@/features/auth/auth-form";
import { safePath } from "@/features/auth/safe-path";

export const metadata: Metadata = { title: "Create your account" };

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  return (
    <AuthCard title="Create your account">
      <AuthForm mode="sign-up" next={safePath((await searchParams).next, "/start")} />
    </AuthCard>
  );
}
