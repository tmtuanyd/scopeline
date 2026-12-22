import { route } from "@/server/api/operation";
import { operations } from "@/server/api/operations";

export const GET = route(operations.listScopeItems);
export const POST = route(operations.addScopeItem);
