export class BodyTooLarge extends Error {
  constructor() { super("数据超过单次处理上限"); }
}

// Both the Fetch API and the Node transport expose this reader contract.
type BodySource = {
  body: { getReader(): {
    read(): Promise<{ done: boolean; value?: Uint8Array }>;
    cancel(): Promise<void>;
    releaseLock(): void;
  } } | null;
  headers: { get(name: string): string | null };
};

export async function readBodyBytes(source: BodySource, limit: number, truncate = false) {
  const reader = source.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    if (!truncate && Number(source.headers.get("content-length")) > limit) throw new BodyTooLarge();
    while (true) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      if (value.byteLength > limit - total) {
        if (!truncate) throw new BodyTooLarge();
        chunks.push(value.subarray(0, limit - total));
        break;
      }
      chunks.push(value);
      total += value.byteLength;
      if (truncate && total === limit) break;
    }
    return Buffer.concat(chunks);
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
