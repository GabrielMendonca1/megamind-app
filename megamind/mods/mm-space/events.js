// mm's local event stream (GET /v1/events, SSE) over a raw loopback socket: fetch() only returns
// whole bodies. HTTP/1.0 keeps the body unchunked. handle=inbox_open makes this App the one that
// opens agents for incoming items (mm falls back to a headless agent when no App listens).
import net from "net";
import { Buffer } from "buffer";

export async function openEvents(api, handle, onEvent) {
  const url = new URL(api.url);
  const sock = await net.connect(url.hostname, Number(url.port));
  await sock.write(`GET /v1/events?handle=${handle} HTTP/1.0\r\nHost: ${url.host}\r\nAuthorization: Bearer ${api.token}\r\nAccept: text/event-stream\r\n\r\n`);
  let buf = new Uint8Array(0), headers = false;
  const take = (bytes) => { const next = new Uint8Array(buf.length + bytes.length); next.set(buf); next.set(bytes, buf.length); buf = next; };
  const cut = (at, skip) => { const part = Buffer.from(buf.slice(0, at)).toString("utf8"); buf = buf.slice(at + skip); return part; };
  const find = (seq) => { outer: for (let i = 0; i + seq.length <= buf.length; i++) { for (let j = 0; j < seq.length; j++) if (buf[i + j] !== seq[j]) continue outer; return i; } return -1; };
  return {
    close: () => sock.close(),
    // Resolves when the stream ends; throws on a refused stream.
    async run() {
      for (;;) {
        const chunk = await sock.read(65536);
        if (chunk === null) return;
        take(chunk);
        if (!headers) {
          const end = find([13, 10, 13, 10]);
          if (end < 0) continue;
          const head = cut(end, 4);
          if (!/^HTTP\/1\.[01] 200/.test(head)) throw Error("mm recusou o stream: " + head.split("\r\n")[0]);
          headers = true;
        }
        for (let end; (end = find([10, 10])) >= 0;) {
          const frame = cut(end, 2).replace(/\r/g, "");
          let kind = "message", data = "";
          for (const line of frame.split("\n")) {
            if (line.startsWith("event:")) kind = line.slice(6).trim();
            else if (line.startsWith("data:")) data += line.slice(5).trim();
          }
          if (!data) continue;
          try { onEvent(kind, JSON.parse(data)); } catch (e) { console.warn("mm event", kind, e); }
        }
      }
    },
  };
}
