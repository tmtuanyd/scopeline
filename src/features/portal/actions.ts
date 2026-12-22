"use server";

import * as s from "@/domain/schemas";
import { clientAction } from "@/server/action";
import { decideChangeOrder } from "@/server/services/change-orders";
import { createRequest as createRequestService } from "@/server/services/requests";

export const decide = clientAction(s.decideInput, ({ actor }, input) => decideChangeOrder(actor, input));
export const createRequest = clientAction(s.createRequestInput, ({ actor }, input) => createRequestService(actor, input));
