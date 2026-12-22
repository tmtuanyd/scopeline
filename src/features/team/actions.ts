"use server";

import { z } from "zod";
import * as s from "@/domain/schemas";
import { staffAction } from "@/server/action";
import { env } from "@/server/env";
import * as team from "@/server/services/team";

export const createInvite = staffAction(s.createInviteInput, async ({ actor }, input) => {
  const { token } = await team.createInvite(actor, input);
  return { link: `${env().APP_URL}/invite/${token}` };
});
export const cancelInvite = staffAction(s.inviteRef, ({ actor }, input) => team.cancelInvite(actor, input));
export const setCostRate = staffAction(s.setCostRateInput, ({ actor }, input) => team.setCostRate(actor, input));
export const setMemberActive = staffAction(s.memberRef.extend({ isActive: z.boolean() }), ({ actor }, input) => team.setMemberActive(actor, input));
