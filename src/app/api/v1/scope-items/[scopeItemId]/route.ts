import { route } from "@/server/api/operation";
import { operations } from "@/server/api/operations";

export const PUT = route(operations.updateScopeItem);
export const DELETE = route(operations.deleteScopeItem);
