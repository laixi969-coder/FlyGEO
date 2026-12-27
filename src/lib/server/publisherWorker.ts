import { customerMode } from "@/lib/business/access";
import { pollNextPublication } from "@/lib/business/publishers";
import { logEvent } from "./logger";

const runtime = globalThis as typeof globalThis & { flygeoPublisherWorker?: boolean };
export function startPublisherWorker() {
  if (runtime.flygeoPublisherWorker) return;
  runtime.flygeoPublisherWorker = true;
  const tick = async () => {
    let delay = 30000;
    try {
      if (await pollNextPublication(!customerMode())) delay = 1500;
    } catch {
      // Do not log provider URLs. WeChat authenticates in the query string.
      logEvent("warn", "publisher.lookup_failed", {});
    }
    setTimeout(tick, delay).unref();
  };
  setTimeout(tick, 10000).unref();
}
