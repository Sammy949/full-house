/**
 * A JSON-RPC proxy for testing the relayer against network faults on the local fork. Fork only.
 *
 *   anvil --fork-url https://rpc-test.qday.info --hardfork shanghai --chain-id 440050 --port 8556
 *   pnpm example fault-proxy          # listens on 127.0.0.1:8555 (where the app expects `make fork`)
 *
 * POST /__mode with {"mode": "..."} to switch:
 *   pass             forward everything (default)
 *   dropSendReply    forward eth_sendRawTransaction to the node, then answer 502: the tx is sent, the reply is lost
 *   failReceipts     answer 500 to eth_getTransactionReceipt
 */
import http from "node:http";

const UPSTREAM = process.env.UPSTREAM ?? "http://127.0.0.1:8556";
const PORT = Number(process.env.PORT ?? 8555);
type Mode = "pass" | "dropSendReply" | "failReceipts";
let mode: Mode = "pass";

http
  .createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (req.url === "/__mode") {
      mode = (JSON.parse(raw).mode as Mode) ?? "pass";
      console.log(`mode: ${mode}`);
      res.writeHead(200).end(mode);
      return;
    }
    const msg = JSON.parse(raw);
    const methods: string[] = (Array.isArray(msg) ? msg : [msg]).map((m: { method: string }) => m.method);
    if (mode === "failReceipts" && methods.includes("eth_getTransactionReceipt")) {
      res.writeHead(500).end("upstream hiccup");
      return;
    }
    let up: Response, text: string;
    try {
      up = await fetch(UPSTREAM, { method: "POST", headers: { "content-type": "application/json" }, body: raw });
      text = await up.text();
    } catch {
      res.writeHead(502).end("upstream unreachable");
      return;
    }
    if (mode === "dropSendReply" && methods.includes("eth_sendRawTransaction")) {
      res.writeHead(502).end("bad gateway");
      return;
    }
    res.writeHead(up.status, { "content-type": "application/json" }).end(text);
  })
  .listen(PORT, "127.0.0.1", () => console.log(`fault proxy 127.0.0.1:${PORT} -> ${UPSTREAM}`));
