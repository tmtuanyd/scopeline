import "server-only";
import { notFound } from "next/navigation";
import { cache } from "react";
import { z } from "zod";
import { AppError } from "@/domain/errors";
import { getProjectOverview, listProjects } from "./services/projects";
import { listTasks } from "./services/tasks";
import { getTeam } from "./services/team";
import { requireStaffPage } from "./session";

/** Pages answer "no such thing" and "not yours" with the same 404. */
export async function orNotFound<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  }
}

/** An id from the URL. Anything else would reach Postgres as a cast error. */
export function idParam(value: string): string {
  return z.uuid().safeParse(value).success ? value : notFound();
}

/* Layouts and pages ask for the same data in one request; `cache` makes that one query. */

export const loadActiveProjects = cache(async (slug: string) => listProjects((await requireStaffPage(slug)).actor, { archived: false }));
export const loadOverview = cache(async (slug: string, projectId: string) => orNotFound(getProjectOverview((await requireStaffPage(slug)).actor, idParam(projectId))));
export const loadTasks = cache(async (slug: string, projectId: string) => listTasks((await requireStaffPage(slug)).actor, idParam(projectId)));
export const loadTeam = cache(async (slug: string) => getTeam((await requireStaffPage(slug)).actor));
