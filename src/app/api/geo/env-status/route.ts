import { NextResponse } from "next/server";
import { getEnvConfiguredEngineIds } from "@/lib/llm/adapter";

/**
 * Exposes ONLY which engine IDs have environment variables configured on the local server.
 * Never returns API key values.
 */
export async function GET() {
  return NextResponse.json({
    envConfiguredIds: getEnvConfiguredEngineIds(),
  });
}
