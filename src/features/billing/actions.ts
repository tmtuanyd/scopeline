"use server";

import { changePlanInput } from "@/domain/schemas";
import { staffAction } from "@/server/action";
import * as billing from "@/server/billing";

export const changePlan = staffAction(changePlanInput, ({ actor, workspace }, input) => billing.changePlan(actor, workspace, input.plan));
