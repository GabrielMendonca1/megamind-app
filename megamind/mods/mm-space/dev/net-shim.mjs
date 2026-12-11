import net from "node:net";
export function connect(host, port) {
  return new Promise((ok, fail) => {
    const s = net.connect(port, host), queue = [], waiting = [];
    let ended = false;
    s.on("data", (b) => waiting.length ? waiting.shift()(new Uint8Array(b)) : queue.push(new Uint8Array(b)));
    s.on("close", () => { ended = true; while (waiting.length) waiting.shift()(null); });
    s.on("end", () => { ended = true; while (waiting.length) waiting.shift()(null); });
    s.on("error", fail);
    s.on("connect", () => ok({
      write: (d) => new Promise((r) => s.write(d, r)),
      read: () => queue.length ? Promise.resolve(queue.shift()) : ended ? Promise.resolve(null) : new Promise((r) => waiting.push(r)),
      close: () => s.destroy(),
    }));
  });
}
export default { connect };
