"use client";

import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";
import { LogTimeForm } from "./log-time-form";

/** Opened by a link from the command menu, so closing it goes back to the plain address. */
export function OpenLogTime({ returnTo, ...props }: Omit<ComponentProps<typeof LogTimeForm>, "onClose"> & { returnTo: string }) {
  const router = useRouter();
  return <LogTimeForm {...props} onClose={() => router.replace(returnTo)} />;
}
