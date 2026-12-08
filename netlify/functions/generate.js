exports.handler = async function(event, context) {
  var headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json"
  };

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers: headers, body: "" };
  }

  if (event.httpMethod !== "POST") {
    return { statusCode: 405, headers: headers, body: JSON.stringify({ error: "Method Not Allowed" }) };
  }

  var apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return { statusCode: 500, headers: headers, body: JSON.stringify({ error: "ANTHROPIC_API_KEY not configured" }) };
  }

  var body;
  try {
    body = JSON.parse(event.body);
  } catch(e) {
    return { statusCode: 400, headers: headers, body: JSON.stringify({ error: "Invalid JSON" }) };
  }

  try {
    var response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        // Model is overridable from the client (body.model) so a future model
        // retirement can be fixed without redeploying this function. Default is
        // the current Sonnet; claude-sonnet-4-5 was retired on 2026-11-30.
        model: body.model || "claude-sonnet-5-5",
        max_tokens: body.max_tokens || 1500,
        // claude-sonnet-5-5 runs extended thinking by default, which on the long
        // post prompt ate the whole token budget and returned an empty post
        // (stop_reason max_tokens, only a thinking block). These posts do not need
        // thinking, so turn it off: the model writes the post directly, fast, with
        // no wasted tokens. The client can re-enable it by sending body.thinking.
        thinking: body.thinking || { type: "between_tools" },
        system: body.system,
        messages: body.messages
      })
    });
    var data = await response.json();
    return { statusCode: 200, headers: headers, body: JSON.stringify(data) };
  } catch(err) {
    return { statusCode: 500, headers: headers, body: JSON.stringify({ error: err.message }) };
  }
};
