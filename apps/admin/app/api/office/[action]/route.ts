import { forward } from "../../../../lib/proxy";
export const dynamic = "force-dynamic";
async function handle(req: Request, ctx: { params: Promise<{ action: string }> }) {
  return forward(req, (await ctx.params).action, false);
}
export { handle as GET, handle as POST };
