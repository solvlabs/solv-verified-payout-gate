const crypto = require("crypto");
const { handle } = require("../lib/agent");
const { sendTrace } = require("../lib/prism");

const TEXT_KEYS = ["message", "input", "prompt", "query", "question", "text", "content", "user_input", "userInput", "msg", "utterance", "user_message", "userMessage"];
const LIST_KEYS = ["messages", "conversation", "history", "chat_history", "chatHistory", "turns", "dialog"];
function asText(v) {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map(asText).join(" ");
  if (v && typeof v === "object") return asText(v.text ?? v.content ?? v.message ?? v.value ?? "");
  return v == null ? "" : String(v);
}
// Accept the common chat body shapes: {messages:[...]}, {message|input|prompt|query|...: "..."}, nested {input:{messages}} or {data:{...}}, raw text.
function extractMessages(body, req, depth = 0) {
  let out = [];
  for (const k of LIST_KEYS) if (Array.isArray(body[k])) {
    out = body[k].map(m => (typeof m === "string" ? { role: "user", content: m } : m)).filter(m => m && typeof m === "object");
    if (out.length) break;
  }
  if (!out.length) for (const k of TEXT_KEYS) {
    const v = body[k];
    if (typeof v === "string" && v.trim()) { out = [{ role: "user", content: v }]; break; }
    if (v && typeof v === "object" && depth < 2) { out = extractMessages(Array.isArray(v) ? { messages: v } : v, req, depth + 1); if (out.length) break; }
  }
  if (!out.length && depth < 2) for (const k of ["data", "payload", "body", "request"]) if (body[k] && typeof body[k] === "object") { out = extractMessages(body[k], req, depth + 1); if (out.length) break; }
  if (!out.length && depth === 0 && req && req.query) { const q = TEXT_KEYS.map(k => req.query[k]).find(v => typeof v === "string" && v.trim()); if (q) out = [{ role: "user", content: q }]; }
  return out.map(m => ({ ...m, content: asText(m.content ?? m.text ?? m.message ?? m.parts) }));
}

function readBody(req) {
  if (req.body && typeof req.body === "object") return Promise.resolve(req.body);
  if (typeof req.body === "string") { try { return Promise.resolve(JSON.parse(req.body)); } catch (e) { return Promise.resolve(req.body); } }
  return new Promise(resolve => {
    let s = ""; req.on("data", c => (s += c)); req.on("end", () => { try { resolve(JSON.parse(s || "{}")); } catch (e) { resolve(s); } });
  });
}

const handler = async (req, res) => {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "content-type, authorization");
  res.setHeader("access-control-allow-methods", "POST, GET, OPTIONS");
  if (req.method === "OPTIONS") { res.statusCode = 204; return res.end(); }
  if (req.method === "GET") {
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ ok: true, usage: 'POST {"messages":[{"role":"user","content":"Pay claim CLM-1001"}],"session_id":"optional"} or {"message":"..."}' }));
  }
  if (req.method !== "POST") { res.statusCode = 405; return res.end(); }
  const t0 = Date.now();
  let body = await readBody(req);
  if (typeof body === "string") body = { message: body };
  if (!body || typeof body !== "object") body = {};
  const messages = extractMessages(body, req);
  if (!messages.length) console.log("chat: no message found; body keys:", Object.keys(body).join(","), "content-type:", req.headers["content-type"] || "");
  const sessionId = String(body.session_id || body.sessionId || body.conversation_id || "s-" + crypto.randomUUID());
  let result;
  try {
    result = messages.length ? await handle(messages, sessionId, body.prior_decisions) : { reply: "I didn't receive a message. I can run a demo claim through the payout gate, tell you the expected outcome for a claim, or explain the gate rules. Send a message like: What is the expected outcome for CLM-1005?", decision: null, tool_call: null, intent: "empty" };
  } catch (e) {
    result = { reply: "The gate hit an error, so nothing was paid.", decision: null, tool_call: null, error: "internal" };
  }
  const out = { reply: result.reply, intent: result.intent, response: result.reply, decision: result.decision, tool_call: result.tool_call, session_id: sessionId, via: result.via, ignored_user_overrides: result.ignored_user_overrides };
  const prism = await sendTrace({ sessionId, inputMessages: messages, output: result.reply, latencyMs: Date.now() - t0, result });
  out.trace = prism.sent ? "sent" : (prism.reason || "not_sent_" + prism.status);
  res.setHeader("content-type", "application/json");
  res.statusCode = 200;
  res.end(JSON.stringify(out));
};
handler.extractMessages = extractMessages;
module.exports = handler;
