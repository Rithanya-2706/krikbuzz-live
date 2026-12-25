// Any OpenAI-compatible chat API (Groq, Gemini, OpenRouter). Returns null on any failure:
// every caller must work without the model.
const { llm } = require('./config');
const cooling = new Map(); // model -> time it may be used again

async function complete(system, user, { maxTokens = 600, timeoutMs = 4000 } = {}) {
  if (!llm.key) return null;
  for (const model of llm.models) {
    if ((cooling.get(model) || 0) > Date.now()) continue;
    try {
      const res = await fetch(`${llm.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${llm.key}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model, temperature: 0.4, max_tokens: maxTokens,
          ...(model.includes('gpt-oss') ? { reasoning_effort: 'low' } : {}),
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        cooling.set(model, Date.now() + (Number(res.headers.get('retry-after')) || 30) * 1000);
        console.warn(`LLM ${model}: HTTP ${res.status}`);
        continue;
      }
      const text = (await res.json()).choices?.[0]?.message?.content;
      if (text) return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    } catch (e) {
      console.warn(`LLM ${model}: ${e.message}`);
    }
  }
  return null;
}

function parseJson(text) {
  try { return JSON.parse(text.match(/[[{][\s\S]*[\]}]/)[0]); } catch { return null; }
}

module.exports = { complete, parseJson };
