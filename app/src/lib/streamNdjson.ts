/** Reads a response of one JSON object per line, handing each to the callback as it arrives, even when a line is split across chunks. */
export async function readNdjson(res: Response, onMsg: (m: any) => void): Promise<void> {
  const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "";
  for (;;) { const { done, value } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); let nl: number; while ((nl = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1); if (line) onMsg(JSON.parse(line)); } }
  if (buf.trim()) onMsg(JSON.parse(buf.trim()));
}
