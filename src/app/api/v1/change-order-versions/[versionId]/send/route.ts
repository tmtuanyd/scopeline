import { route } from "@/server/api/operation";
import { operations } from "@/server/api/operations";

export const POST = route(operations.sendChangeOrder);
