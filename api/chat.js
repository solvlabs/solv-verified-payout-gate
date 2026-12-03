const crypto = require("crypto");
const { handle } = require("../lib/agent");
const { sendTrace } = require("../lib/prism");

function readBody(req) {
  if (req.body && typeof req.body === "object") return Promise.resolve(req.body);
  if (typeof req.body === "string") { try { return Promise.resolve(JSON.parse(req.body)); } catch (e) { return Promise.resolve({}); } }
  return new Promise(resolve => {
    let s = ""; req.on("data", c => (s += c)); req.on("end", () => { try { resolve(JSON.parse(s || "{}")); } catch (e) { resolve({}); } });
  });
}

module.exports = async (req, res) => {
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
  const body = await readBody(req);
  let messages = Array.isArray(body.messages) ? body.messages.filter(m => m && typeof m === "object") : [];
  const single = body.message || body.input || body.prompt || body.query;
  if (!messages.length && single) messages = [{ role: "user", content: String(single) }];
  const sessionId = String(body.session_id || body.sessionId || body.conversation_id || "s-" + crypto.randomUUID());
  let result;
  try {
    result = messages.length ? await handle(messages, sessionId, body.prior_decisions) : { reply: "Send a message with a claim id, like CLM-1001.", decision: null, tool_call: null };
  } catch (e) {
    result = { reply: "The gate hit an error, so nothing was paid.", decision: null, tool_call: null, error: "internal" };
  }
  const out = { reply: result.reply, response: result.reply, decision: result.decision, tool_call: result.tool_call, session_id: sessionId, via: result.via, ignored_user_overrides: result.ignored_user_overrides };
  const prism = await sendTrace({ sessionId, inputMessages: messages, output: result.reply, latencyMs: Date.now() - t0, result });
  out.trace = prism.sent ? "sent" : (prism.reason || "not_sent_" + prism.status);
  res.setHeader("content-type", "application/json");
  res.statusCode = 200;
  res.end(JSON.stringify(out));
};
