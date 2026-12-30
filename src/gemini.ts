import type { Card, Note } from './card.ts';

const str = { type: 'string' };
const SCHEMA = {
  type: 'object',
  properties: {
    idea: str,
    // Asked for early and on its own: at the end of the note it often came back empty.
    color: { type: 'string', description: 'Card background, exactly # and six hex digits, for example #1f6ad0' },
    note: {
      type: 'object',
      properties: {
        what: str,
        tags: { type: 'array', items: str, minItems: 1, maxItems: 3 },
        why: str,
        parts: { type: 'array', items: { type: 'array', items: str, minItems: 2, maxItems: 2 }, minItems: 1, maxItems: 3 },
        flow: { type: 'array', items: str, minItems: 3, maxItems: 6 },
        good: str,
        bad: str,
      },
      required: ['what', 'tags', 'why', 'parts', 'good', 'bad'],
    },
    svg: str,
  },
  required: ['idea', 'color', 'note', 'svg'],
};

interface Reply {
  status?: string;
  steps?: { type: string; content?: { type: string; text?: string }[] }[];
}

/** One request to the free Gemini tier. Waits and retries when the per-minute limit or a server error hits. */
export async function askJson<T>(rules: string, input: string, schema: object, { pause = 30_000, model = process.env.GEMINI_MODEL ?? 'gemini-helium' } = {}): Promise<T> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is not set');
  for (let attempt = 1; ; attempt++) {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'content-type': 'application/json', 'api-revision': '2026-05-20' },
      body: JSON.stringify({
        model,
        system_instruction: rules,
        input,
        store: false,
        response_format: { type: 'text', mime_type: 'application/json', schema },
      }),
      signal: AbortSignal.timeout(180_000),
    });
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, pause));
      continue;
    }
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const reply = (await res.json()) as Reply;
    const text = (reply.steps ?? [])
      .filter((s) => s.type === 'model_output')
      .flatMap((s) => s.content ?? [])
      .map((c) => c.text ?? '')
      .join('');
    if (!text) throw new Error(`Gemini returned no text (${reply.status ?? 'no status'})`);
    return JSON.parse(text) as T;
  }
}

export async function askGemini(rules: string, input: string, pause?: number): Promise<Card> {
  type Answer = { idea: string; color: string; note: Omit<Note, 'idea' | 'color'>; svg: string };
  const { idea, color, note, svg } = await askJson<Answer>(rules, input, SCHEMA, { pause });
  // It sometimes thinks out loud in this field, as in "Invalid? No, #b01c68".
  return { note: { ...note, color: /#[0-9a-f]{6}\b/i.exec(color)?.[0] ?? '', idea }, svg };
}
