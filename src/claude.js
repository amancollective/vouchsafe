// Matching with Claude, when you add a Claude API key. For a question that word matching
// couldn't settle, Claude reads the question and up to five answers from your library and says
// which one answers it, or that none does. It never writes or changes an answer, and whatever it
// picks still waits for a person to approve.
// Uses the official Anthropic SDK (@anthropic-ai/sdk), loaded only when a key is set.

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['choice'],
  properties: {
    choice: { type: ['integer', 'null'], description: 'The number of the library answer that fully answers the question, or null if none does.' },
  },
};

const SYSTEM = `You help a software company answer a customer's security questionnaire from its own approved answers.
You are given one question from the customer and a numbered list of approved answers.
Choose the answer that truly answers the question as asked. If no answer does, or an answer covers only part of the question, choose null. Never choose an answer just because it is about a similar topic.`;

/** Makes a matcher that asks Claude (the model you chose). Returns a library id or null. log(level, text) reports problems. */
export function claudeMatcher({ apiKey, model, log = () => {}, timeoutMs = 20000, client = null }) {
  async function getClient() {
    if (!client) { const { default: Anthropic } = await import('@anthropic-ai/sdk'); client = new Anthropic({ apiKey, timeout: timeoutMs, maxRetries: 1 }); }
    return client;
  }
  return async function match({ question, candidates }) {
    if (!candidates.length) return null;
    try {
      const c = await getClient();
      const list = candidates.map((e, i) => `${i + 1}. Question: ${e.question}\n   Answer: ${e.answer}`).join('\n');
      const msg = await c.beta.messages.create({
        model,
        max_tokens: 2000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: SYSTEM,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
        messages: [{ role: 'user', content: `The customer's question:\n${question}\n\nApproved answers:\n${list}` }],
      });
      if (msg.stop_reason === 'refusal' || msg.stop_reason === 'max_tokens') throw new Error(`Claude stopped (${msg.stop_reason})`);
      const out = JSON.parse(msg.content.find((b) => b.type === 'text')?.text ?? '{}');
      const n = out.choice;
      return Number.isInteger(n) && n >= 1 && n <= candidates.length ? candidates[n - 1].id : null;
    } catch (e) {
      log('warn', `Claude couldn't be reached for one question, so it was left for a person: ${e.message}`);
      return null;
    }
  };
}
