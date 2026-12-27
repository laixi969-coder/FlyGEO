// Product Node runtime only. No browser heartbeat, external cron token or admin process required.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { startRetestWorker } = await import("./lib/server/retestWorker");
    startRetestWorker();
    if (process.env.FLYGEO_PUBLISHER_POLLING !== "0") {
      const { startPublisherWorker } = await import("./lib/server/publisherWorker");
      startPublisherWorker();
    }
  }
}
