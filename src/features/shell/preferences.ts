"use client";

import { useRouter } from "next/navigation";
import { THEME_COOKIE, type Theme } from "@/domain/theme";

/** Applies at once on the page, and in a cookie so the server renders the next page the same way. */
export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=31536000; samesite=lax`;
}

export function useSignOut(): () => Promise<void> {
  const router = useRouter();
  return async () => {
    const { authClient } = await import("@/features/auth/auth-client");
    await authClient.signOut();
    router.push("/");
    router.refresh();
  };
}
