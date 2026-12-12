import { workspacePost } from "@/lib/server/workspaceRoute";
import { handleProbe } from "@/lib/server/probe";

export const POST = workspacePost(handleProbe);
