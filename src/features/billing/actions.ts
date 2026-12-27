"use server";

import { changePlanInput, pausePlanInput, resumePlanInput } from "@/domain/schemas";
import { staffAction } from "@/server/action";
import * as billing from "@/server/billing";

export const changePlan = staffAction(changePlanInput, ({ actor, workspace }, input) => billing.changePlan(actor, workspace, input.plan), { whilePaused: true });
export const pausePlan = staffAction(pausePlanInput, ({ actor, workspace }, input) => billing.pausePlan(actor, workspace, input.months), { whilePaused: true });
export const resumePlan = staffAction(resumePlanInput, ({ actor, workspace }) => billing.resumePlan(actor, workspace), { whilePaused: true });
