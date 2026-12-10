import type { UsageReceipt } from "./apiUsage";

let opening: Promise<IDBDatabase> | undefined;
function database() {
  if (!opening) {
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("flygeo-api-usage", 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore("receipts", { keyPath: "id" });
        store.createIndex("at", "at");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => { opening = undefined; throw error; });
  }
  return opening;
}

export async function readUsageJson(response: Response) {
  const body = await response.json();
  const receipt = body?.usageReceipt as UsageReceipt | undefined;
  if (receipt?.id && receipt.items?.length) {
    try {
      const db = await database();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("receipts", "readwrite");
        tx.objectStore("receipts").put(receipt);
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      window.dispatchEvent(new Event("flygeo-usage"));
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("flygeo-usage");
        channel.postMessage(receipt.id);
        channel.close();
      }
    } catch {
      // A full or disabled browser database must not discard the business response.
      console.warn("FlyGEO 无法保存本次 API 用量回执。");
    }
  }
  return body;
}

export async function readUsageSince(start: number): Promise<UsageReceipt[]> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const req = db.transaction("receipts").objectStore("receipts").index("at").getAll(IDBKeyRange.lowerBound(start));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
