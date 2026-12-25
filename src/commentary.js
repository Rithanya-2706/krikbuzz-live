// Every ball gets a template line instantly. The LLM upgrades lines in batches afterwards,
// so the live feed never waits for it.
const { complete, parseJson } = require('./llm');

function template(b) {
  const who = `${b.bowler} to ${b.batter}`;
  if (b.wicket) return `${who}, OUT! ${b.dismissed} is ${b.wicket}.`;
  if (b.extra === 'wide') return `${who}, wide.`;
  if (b.extra === 'noball') return `${who}, no-ball!`;
  if (b.extra) return `${who}, ${b.extra === 'bye' ? 'byes' : 'leg byes'} taken.`;
  if (b.batRuns === 6) return `${who}, SIX! That is huge.`;
  if (b.batRuns === 4) return `${who}, FOUR! Races to the rope.`;
  if (b.batRuns === 0) return `${who}, no run.`;
  return `${who}, ${b.batRuns} run${b.batRuns > 1 ? 's' : ''}.`;
}

const facts = (b) => ({ seq: b.seq, batter: b.batter, bowler: b.bowler, runs: b.runs, extra: b.extra, wicket: b.wicket, over: b.over, ball: b.ball });

/** Guardrail: reject a line containing a number that is not in the ball data, or event words that contradict it. */
function grounded(line, b) {
  if (typeof line !== 'string' || !line.trim() || line.length > 160) return false;
  const allowed = new Set([b.runs, b.batRuns, b.over, b.ball]);
  const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, hundred: 100, fifty: 50, century: 100 };
  const l = line.toLowerCase();
  const numbers = [...(l.match(/\d+/g) || []).map(Number), ...Object.keys(words).filter((w) => new RegExp(`\\b${w}s?\\b`).test(l)).map((w) => words[w])];
  if (numbers.some((n) => !allowed.has(n))) return false;
  if (!b.wicket && /\b(out|wicket|bowled him|caught|lbw)\b/.test(l)) return false;
  if (b.batRuns !== 6 && /\b(six|sixer|maximum)\b/.test(l)) return false;
  if (b.batRuns !== 4 && /\b(four|boundary)\b/.test(l)) return false;
  return true;
}

let queue = [];
let busy = false;
function enqueue(ball, onLine) {
  queue.push({ ball, onLine });
  if (queue.length > 12) queue = queue.slice(-12); // rate limited: older balls keep their template
}

async function flush() {
  if (busy || !queue.length) return;
  busy = true;
  const batch = queue.splice(0, 8);
  try {
    const text = await complete(
      'You are a lively cricket commentator. For each ball write ONE line under 20 words using only the given facts. Never mention totals, scores, statistics or anything not in the data. Reply only with JSON: [{"seq":1,"line":"..."}]',
      JSON.stringify(batch.map((x) => facts(x.ball))), { maxTokens: 900, timeoutMs: 8000 });
    const lines = text && parseJson(text);
    if (Array.isArray(lines)) {
      for (const { ball, onLine } of batch) {
        const line = lines.find((x) => x?.seq === ball.seq)?.line;
        if (grounded(line, ball)) await onLine(line.trim());
      }
    }
  } catch (e) {
    console.error('commentary', e.message);
  } finally {
    busy = false;
  }
}

module.exports = { template, grounded, enqueue, flush };
