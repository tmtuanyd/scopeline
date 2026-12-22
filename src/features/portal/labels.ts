import type { PortalVersion } from "@/server/services/portal";

export const PORTAL_STATUS: Record<PortalVersion["status"], string> = {
  sent: "Waiting for your decision",
  approved: "Approved and part of the project",
  declined: "Declined",
  withdrawn: "Withdrawn by the agency",
};
