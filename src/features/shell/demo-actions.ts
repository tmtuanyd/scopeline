"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionResult } from "@/domain/result";
import { toResult } from "@/server/action";
import { enterDemo, restartDemo } from "@/server/demo/enter";
import { parse } from "@/server/parse";

const persona = z.enum(["owner", "member", "client"]);

/** Redirects on success, so a result only comes back when something went wrong. */
export async function enterDemoAction(role: z.input<typeof persona>): Promise<ActionResult<never>> {
  return go(() => enterDemo(parse(persona, role)));
}

export async function restartDemoAction(role: z.input<typeof persona>): Promise<ActionResult<never>> {
  return go(() => restartDemo(parse(persona, role)));
}

async function go(open: () => Promise<string>): Promise<ActionResult<never>> {
  const result = await toResult(open);
  if (!result.ok) return result;
  redirect(result.data);
}
