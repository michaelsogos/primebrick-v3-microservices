/**
 * clamd — minimal INSTREAM protocol client over the unix socket.
 * Zero dependencies: the protocol is `z<COMMAND>\0` framing, then for
 * INSTREAM a sequence of 4-byte big-endian length-prefixed chunks closed
 * by a zero-length chunk. Replies are NUL-terminated lines:
 *   `stream: OK` / `stream: <signature> FOUND` / `<detail> ERROR`.
 * Reference: clamd protocol documentation (man clamd + clamav docs).
 */
import { createConnection } from "node:net";

const CHUNK_SIZE = 1024 * 1024; // 1 MiB per wire chunk — well under any StreamMaxLength

function command(socketPath: string, cmd: string, payload?: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const conn = createConnection(socketPath);
    const chunks: Buffer[] = [];
    let settled = false;
    const fail = (err: Error) => {
      if (!settled) {
        settled = true;
        conn.destroy();
        reject(err);
      }
    };
    conn.on("error", fail);
    conn.on("connect", () => {
      conn.write(`z${cmd}\0`);
      if (payload) {
        for (let off = 0; off < payload.length; off += CHUNK_SIZE) {
          const slice = payload.subarray(off, Math.min(off + CHUNK_SIZE, payload.length));
          const len = Buffer.alloc(4);
          len.writeUInt32BE(slice.length, 0);
          conn.write(len);
          conn.write(slice);
        }
        conn.write(Buffer.alloc(4)); // zero-length terminator
      }
    });
    conn.on("data", (data) => {
      chunks.push(data);
      const buf = Buffer.concat(chunks);
      const nul = buf.indexOf(0);
      if (nul !== -1) {
        if (!settled) {
          settled = true;
          conn.end();
          resolve(buf.subarray(0, nul).toString("utf8"));
        }
      }
    });
    conn.on("end", () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks).toString("utf8").replace(/\0.*$/s, ""));
      }
    });
    setTimeout(() => fail(new Error(`clamd ${cmd} timed out`)), 120_000).unref();
  });
}

export async function clamdPing(socketPath: string): Promise<boolean> {
  try {
    const reply = await command(socketPath, "PING");
    return reply.trim() === "PONG";
  } catch {
    return false;
  }
}

export async function clamdVersion(socketPath: string): Promise<string> {
  const reply = await command(socketPath, "VERSION");
  return reply.trim();
}

export type ClamdScanVerdict =
  | { status: "clean" }
  | { status: "infected"; signature: string }
  | { status: "error"; detail: string };

/** Scan a byte buffer through INSTREAM. Transport failures throw;
 *  scan-engine failures (oversize, corrupt archive bombs, ...) come back
 *  as `{status:"error"}` — the caller owns retry semantics. */
export async function clamdScanBytes(socketPath: string, bytes: Buffer): Promise<ClamdScanVerdict> {
  const reply = await command(socketPath, "INSTREAM", bytes);
  const text = reply.trim();
  if (/^stream:\s*OK$/i.test(text)) return { status: "clean" };
  const found = /^stream:\s*(.+?)\s+FOUND$/i.exec(text);
  if (found) return { status: "infected", signature: found[1]! };
  return { status: "error", detail: text.length > 0 ? text : "empty clamd reply" };
}
