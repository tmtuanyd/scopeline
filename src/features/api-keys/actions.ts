"use server";

import * as s from "@/domain/schemas";
import { staffAction } from "@/server/action";
import * as keys from "@/server/services/api-keys";

export const createApiKey = staffAction(s.createApiKeyInput, ({ actor }, input) => keys.createApiKey(actor, input));
export const deleteApiKey = staffAction(s.apiKeyRef, ({ actor }, input) => keys.deleteApiKey(actor, input));
