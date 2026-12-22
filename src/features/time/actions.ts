"use server";

import * as s from "@/domain/schemas";
import { staffAction } from "@/server/action";
import * as time from "@/server/services/time";

export const logTime = staffAction(s.logTimeInput, ({ actor }, input) => time.logTime(actor, input));
export const deleteTimeEntry = staffAction(s.timeEntryRef, ({ actor }, input) => time.deleteTimeEntry(actor, input));
