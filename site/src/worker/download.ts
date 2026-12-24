/** A file fetched whole, saying how far it has got; a silent connection is given up. */
const STALL_MS = 20_000;

export async function download(
  url: string,
  progress: (loaded: number, total: number) => void,
  { stallMs = STALL_MS, request = fetch } = {},
): Promise<ArrayBuffer> {
  const abort = new AbortController();
  let timer = setTimeout(() => abort.abort(), stallMs);
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => abort.abort(), stallMs);
  };
  try {
    const response = await request(url, { signal: abort.signal });
    if (!response.ok || !response.body) throw new Error(`${url}: ${response.status}`);
    // 0 where the server does not say. Behind compression it is the smaller figure.
    const total = Number(response.headers.get('content-length')) || 0;
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      alive();
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      loaded += value.length;
      progress(loaded, total);
    }
    const whole = new Uint8Array(loaded);
    let at = 0;
    for (const part of parts) {
      whole.set(part, at);
      at += part.length;
    }
    return whole.buffer;
  } finally {
    clearTimeout(timer);
  }
}
