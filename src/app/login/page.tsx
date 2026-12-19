import { signupPlan } from "@/lib/business/entitlements";
import { customerMode } from "@/lib/business/access";
import { headers } from "next/headers";
import { WorkspaceLogin } from "@/components/shell/WorkspaceLogin";

export default async function Login({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const host = (await headers()).get("host") || "";
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const office = process.env.FLYGEO_OFFICE_ORIGIN || (local ? "http://localhost:3101" : "");
  return (
    <WorkspaceLogin
      office={office}
      signup={customerMode() && !!signupPlan()}
      handoff={(await searchParams).from === "check"}
    />
  );
}
