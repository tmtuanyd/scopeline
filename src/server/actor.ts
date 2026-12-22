import type { StaffRole } from "@/domain/permissions";

type Identity = { userId: string; userName: string; membershipId: string; orgId: string };

export type StaffActor = Identity & { role: StaffRole };
export type ClientActor = Identity & { role: "client"; clientId: string };
/** Who is asking, in which workspace. Built once per request from the session or the API key. */
export type Actor = StaffActor | ClientActor;
