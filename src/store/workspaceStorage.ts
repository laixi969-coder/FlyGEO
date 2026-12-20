import type { PersistStorage, StorageValue } from "zustand/middleware";
import type { ProbeResult } from "@/types/geo";

type Saved = { probes: ProbeResult[] };
export const storageError = "本机存储失败，最近的更改尚未保存。请保留此页，导出备份或释放空间后重试。";
type Status = "loading" | "ready" | "writing" | "error" | "unavailable";
let status: Status = "loading";
const listeners = new Set<() => void>();
export const storageStatus = () => status;
export function subscribeStorage(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function changeStatus(next: Status) {
  if (status === next) return;
  status = next;
  listeners.forEach((fn) => fn());
}

const keyOf = (p: ProbeResult) => JSON.stringify([p.brandId, p.roundId ?? "", p.id]);
export function mergeSamples(existing: ProbeResult[], incoming: ProbeResult[]) {
  const seen = new Set(existing.map(keyOf));
  const fresh = incoming.filter((p) => {
    const key = keyOf(p);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return fresh.length ? [...fresh, ...existing] : existing;
}

function open(name: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("workspace");
      request.result.createObjectStore("samples");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("请关闭其他工作台标签页后重试"));
  });
}
function committed(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error(storageError));
  });
}

let pending = Promise.resolve();
export async function savedLocally() {
  await pending;
  if (status === "error" || status === "unavailable") throw Error(storageError);
}

// A workspace and its sample changes commit together. Each tab removes only rows it previously read.
export function workspaceStorage<T extends Saved>(
  preview?: (value: StorageValue<T>) => StorageValue<T>,
): PersistStorage<T> {
  let database: Promise<IDBDatabase> | undefined;
  const connect = (name: string) =>
    (database ??= open(name).catch((error) => {
      database = undefined;
      throw error;
    }));
  let previous = new Map<string, ProbeResult>();
  let lastList: ProbeResult[] | undefined;
  let writes = 0;
  async function read(name: string) {
    const db = await connect(name);
    const tx = db.transaction(["workspace", "samples"]);
    const header = tx.objectStore("workspace").get("current");
    const samples = tx.objectStore("samples").getAll();
    await committed(tx);
    const data = header.result as StorageValue<T> | undefined;
    if (!data) return null;
    data.state.probes = (samples.result as ProbeResult[]).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
    return data;
  }
  async function write(name: string, value: StorageValue<T>) {
    const db = await connect(name);
    const { probes, ...state } = value.state;
    const tx = db.transaction(["workspace", "samples"], "readwrite");
    let next = previous;
    try {
      tx.objectStore("workspace").put({ version: value.version, state }, "current");
      if (probes !== lastList) {
        const rows = tx.objectStore("samples");
        next = new Map(probes.map((p) => [keyOf(p), p]));
        for (const [key, p] of next) if (previous.get(key) !== p) rows.put(p, key);
        for (const key of previous.keys()) if (!next.has(key)) rows.delete(key);
      }
    } catch (e) {
      tx.abort();
      throw e;
    }
    await committed(tx);
    previous = next;
    lastList = probes;
    if (typeof window !== "undefined" && !document.documentElement.dataset.customer) {
      // Signal other local workspace tabs without putting the workspace or credentials in localStorage.
      try {
        localStorage.setItem(name + ":changed", String(Date.now()));
      } catch {
        /* IndexedDB committed. */
      }
    }
  }
  return {
    async getItem(name) {
      await pending;
      let data = await read(name);
      if (!data) {
        const legacy = localStorage.getItem(name);
        if (legacy) {
          const old = JSON.parse(legacy) as StorageValue<T>;
          if (old.version !== 2 || !Array.isArray(old.state?.probes)) throw Error("备份版本不支持");
          if (preview) return preview(old);
          // Keep the original localStorage value as a recovery copy.
          await write(name, old);
          data = await read(name);
          const expected = new Set(old.state.probes.map(keyOf));
          if (
            !data ||
            data.state.probes.length !== expected.size ||
            data.state.probes.some((p) => !expected.has(keyOf(p)))
          )
            throw Error(storageError);
        }
      }
      if (data && preview) return preview(data);
      lastList = data?.state.probes;
      previous = new Map(lastList?.map((p) => [keyOf(p), p]));
      return data;
    },
    setItem(name, value) {
      if (preview || status === "unavailable") return;
      writes++;
      changeStatus("writing");
      pending = pending
        .then(() => write(name, value))
        .then(
          () => {
            if (!--writes) changeStatus("ready");
          },
          () => {
            if (!--writes) changeStatus("error");
          },
        );
      return pending;
    },
    async removeItem(name) {
      if (preview) return;
      await pending;
      const db = await connect(name);
      const tx = db.transaction(["workspace", "samples"], "readwrite");
      tx.objectStore("workspace").clear();
      tx.objectStore("samples").clear();
      await committed(tx);
      localStorage.removeItem(name);
      previous.clear();
      lastList = undefined;
    },
  };
}
