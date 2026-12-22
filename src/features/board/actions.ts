"use server";

import * as s from "@/domain/schemas";
import { staffAction } from "@/server/action";
import * as tasks from "@/server/services/tasks";

export const createTask = staffAction(s.createTaskInput, ({ actor }, input) => tasks.createTask(actor, input));
export const updateTask = staffAction(s.updateTaskInput, ({ actor }, input) => tasks.updateTask(actor, input));
export const deleteTask = staffAction(s.taskRef, ({ actor }, input) => tasks.deleteTask(actor, input));
export const moveTask = staffAction(s.moveTaskInput, ({ actor }, input) => tasks.moveTask(actor, input));
