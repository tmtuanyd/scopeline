"use server";

import * as s from "@/domain/schemas";
import { staffAction } from "@/server/action";
import * as projects from "@/server/services/projects";

export const createProject = staffAction(s.createProjectInput, ({ actor }, input) => projects.createProject(actor, input));
export const setProjectArchived = staffAction(s.setArchivedInput, ({ actor }, input) => projects.setProjectArchived(actor, input));
export const addScopeItem = staffAction(s.addScopeItemInput, ({ actor }, input) => projects.addScopeItem(actor, input));
export const updateScopeItem = staffAction(s.updateScopeItemInput, ({ actor }, input) => projects.updateScopeItem(actor, input));
export const deleteScopeItem = staffAction(s.scopeItemRef, ({ actor }, input) => projects.deleteScopeItem(actor, input));
export const agreeScope = staffAction(s.projectRef, ({ actor }, input) => projects.agreeScope(actor, input));
