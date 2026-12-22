import type { Role } from "@/domain/permissions";
import type { Workspace } from "@/server/session";
import { DemoBar } from "./demo-bar";

export function DemoBanner({ role, workspace }: { role: Role; workspace: Workspace }) {
  if (!workspace.isDemo || !workspace.expiresAt) return null;
  return <DemoBar role={role} hoursLeft={hoursUntil(workspace.expiresAt)} />;
}

const hoursUntil = (date: Date) => Math.max(1, Math.ceil((date.getTime() - Date.now()) / 3_600_000));
