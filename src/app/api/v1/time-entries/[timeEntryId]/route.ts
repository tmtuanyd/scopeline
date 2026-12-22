import { route } from "@/server/api/operation";
import { operations } from "@/server/api/operations";

export const DELETE = route(operations.deleteTimeEntry);
