import { route } from "@/server/api/operation";
import { operations } from "@/server/api/operations";

export const GET = route(operations.listProjects);
export const POST = route(operations.createProject);
