import { registerOutcome } from "@/lib/business/referrals";
import { workspacePost } from "@/lib/server/workspaceRoute";

// Never accept commercial outcomes through the public cross-origin visit beacon.
export const POST = workspacePost(async (req, customerId) => {
  const body: unknown = await req.json().catch(() => null);
  return Response.json(registerOutcome(body, customerId));
});
