import { headers } from "next/headers";
import { WorkspaceLogin } from "@/components/shell/WorkspaceLogin";

export default async function Login() {
  const host = (await headers()).get("host") || "";
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const office = process.env.FLYGEO_OFFICE_ORIGIN || (local ? "http://localhost:3101" : "");
  return <WorkspaceLogin office={office} />;
}
