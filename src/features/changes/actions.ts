"use server";

import * as s from "@/domain/schemas";
import { staffAction } from "@/server/action";
import * as orders from "@/server/services/change-orders";
import * as requests from "@/server/services/requests";

export const createChangeOrder = staffAction(s.createChangeOrderInput, ({ actor }, input) => orders.createChangeOrder(actor, input));
export const draftForOverrun = staffAction(s.scopeItemRef, ({ actor }, input) => orders.draftForOverrun(actor, input));
export const saveDraft = staffAction(s.saveDraftInput, ({ actor }, input) => orders.saveDraft(actor, input));
export const discardDraft = staffAction(s.versionRef, ({ actor }, input) => orders.discardDraft(actor, input));
export const sendChangeOrder = staffAction(s.versionRef, ({ actor }, input) => orders.sendChangeOrder(actor, input));
export const withdrawChangeOrder = staffAction(s.versionRef, ({ actor }, input) => orders.withdrawChangeOrder(actor, input));
export const reviseChangeOrder = staffAction(s.changeOrderRef, ({ actor }, input) => orders.reviseChangeOrder(actor, input));
export const acceptInScope = staffAction(s.acceptInScopeInput, ({ actor }, input) => requests.acceptInScope(actor, input));
