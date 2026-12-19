import { ownKeysOnly } from "@/lib/server/usageReceipt";
import { workspaceGet } from "@/lib/server/workspaceRoute";
import { NextResponse } from "next/server";
import { getEnvConfiguredEngineIds } from "@/lib/llm/adapter";

/**
 * Exposes ONLY which engine IDs have environment variables configured on the local server.
 * Never returns API key values.
 */
async function handleGet() {
  return NextResponse.json({
    envConfiguredIds: getEnvConfiguredEngineIds(),
    api5118EnvConfigured: !ownKeysOnly.getStore()&&Boolean(process.env.API_5118_KEY?.trim()),
  });
}

export const GET = workspaceGet(handleGet);
