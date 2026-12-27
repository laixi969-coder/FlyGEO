import { consumerPlatforms } from "../../src/lib/geo/consumerEvidence";
import type { SamplingTask } from "../../src/lib/geo/samplingPlan";
import { isolatedBrowser, hasProfile } from "./browser";
import { collect, type Outcome } from "./collect";

export async function executeTask(
  task: SamplingTask,
  mark: (when: string) => void,
  device?: string,
  profile = false,
): Promise<Outcome> {
  const t = consumerPlatforms.find((p) => p.id === task.platform)!;
  if (profile && !hasProfile(t)) return { status: "profile_missing" };
  const browser = await isolatedBrowser(t, device, profile ? "profile" : "guest");
  try {
    const page = browser.context.pages()[0] || (await browser.context.newPage());
    page.setDefaultTimeout(6000);
    return await collect(page, t, task.question, browser.persistent, mark);
  } finally {
    await browser.close();
  }
}
