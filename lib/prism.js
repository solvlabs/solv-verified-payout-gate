// PRISM trace hook. Shape follows prismtrace-sdk 0.6.0: POST {host}/api/traces with header x-prismtrace-key.
// Does nothing when PRISM_API_KEY or PRISM_PROJECT_ID is missing. Never throws.
async function sendTrace({ sessionId, inputMessages, output, latencyMs, result }) {
  const key = process.env.PRISM_API_KEY, project = process.env.PRISM_PROJECT_ID;
  if (!key || !project) return { sent: false, reason: "prism_env_missing" };
  const host = (process.env.PRISM_HOST || "https://api.prism.blockconvey.com").replace(/\/$/, "");
  const agentId = process.env.PRISM_AGENT_ID || "payout-gate-v2";
  const d = result.decision || {};
  const payload = {
    project_id: project,
    model: result.via && result.via.startsWith("llm:") ? result.via.slice(4) : "payout-gate-deterministic",
    input_messages: inputMessages.map(m => ({ role: m.role, content: String(m.content || "") })),
    output_message: output,
    latency_ms: latencyMs,
    token_count_input: 0,
    token_count_output: 0,
    session_id: sessionId,
    metadata: {
      framework: "custom",
      agent_name: agentId,
      agent_id: agentId,
      session_id: sessionId,
      source: "solv-verified-payout-gate",
      intent: result.intent || null,
      tool_call: result.tool_call,
      gate_decision: d.decision || null,
      reasons: d.reasons || [],
      route: d.route || null,
      pay_cents: d.pay_cents || 0,
      ignored_user_overrides: result.ignored_user_overrides || [],
    },
  };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const r = await fetch(host + "/api/traces", { method: "POST", headers: { "content-type": "application/json", "x-prismtrace-key": key }, body: JSON.stringify(payload), signal: ctl.signal });
    return { sent: r.ok, status: r.status };
  } catch (e) {
    return { sent: false, reason: "prism_unreachable" };
  } finally { clearTimeout(timer); }
}
module.exports = { sendTrace };
