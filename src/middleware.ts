import { workspaceAccess } from "@/lib/server/workspaceAccess";

export function middleware(req: Request) {
  return workspaceAccess(req) ?? undefined;
}

// Authorize APIs in their handlers so Next does not clone uploads or large report bodies.
export const config = {
  runtime: "nodejs",
  matcher: ["/((?!api/|_next/|client-report/|icon\\.svg$).*)"],
};
