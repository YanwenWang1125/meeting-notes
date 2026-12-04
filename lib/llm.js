// AI write-ups of a meeting: a summary (minutes) and a cleaned-up script. Streams from Claude,
// falls back to OpenAI (or the other way round) when the first provider fails.
const AnthropicMod = require('@anthropic-ai/sdk');
const OpenAIMod = require('openai');
const { formatTime } = require('./format');

const Anthropic = AnthropicMod.default || AnthropicMod;
const OpenAI = OpenAIMod.default || OpenAIMod;

const clients = {};
function client(kind, key) {
  const id = `${kind}:${key}`;
  if (!clients[id]) {
    clients[id] = kind === 'anthropic'
      ? new Anthropic({ apiKey: key, maxRetries: 2 })
      : new OpenAI({ apiKey: key, maxRetries: 2 });
  }
  return clients[id];
}

const FALLBACK_MODELS = /^claude-(opus-5|sonnet-5-5|fable)/;

async function streamClaude(s, { system, user, signal, onDelta }) {
  const c = client('anthropic', s.anthropicKey);
  const params = {
    model: s.anthropicModel,
    max_tokens: 64000,
    output_config: { effort: s.effort || 'medium' },
    system,
    messages: [{ role: 'user', content: user }],
  };
  const stream = FALLBACK_MODELS.test(s.anthropicModel)
    ? c.beta.messages.stream({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, { signal })
    : c.messages.stream(params, { signal });
  for await (const ev of stream) {
    if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') onDelta(ev.delta.text);
  }
  const final = await stream.finalMessage();
  if (final.stop_reason === 'refusal') throw new Error('模型拒绝处理这段内容');
  if (final.stop_reason === 'max_tokens') onDelta('\n\n（输出过长被截断）');
}

async function streamOpenAI(s, { system, user, signal, onDelta }) {
  const c = client('openai', s.openaiKey);
  const body = {
    model: s.openaiModel,
    stream: true,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
  };
  if (/^(gpt-5|o\d)/.test(s.openaiModel)) body.reasoning_effort = 'low';
  const stream = await c.chat.completions.create(body, { signal });
  for await (const chunk of stream) {
    const t = chunk.choices?.[0]?.delta?.content;
    if (t) onDelta(t);
  }
}

// Tries the chosen provider, then the other one if it has a key and nothing was written yet.
async function streamText(s, args) {
  const order = s.provider === 'openai' ? ['openai', 'anthropic'] : ['anthropic', 'openai'];
  const usable = order.filter((p) => (p === 'openai' ? s.openaiKey : s.anthropicKey));
  if (!usable.length) throw new Error('还没填 Anthropic 或 OpenAI 的 API key（设置里）');
  let lastErr;
  for (const p of usable) {
    let wrote = false;
    const onDelta = (t) => { wrote = true; args.onDelta(t); };
    try {
      if (p === 'anthropic') await streamClaude(s, { ...args, onDelta });
      else await streamOpenAI(s, { ...args, onDelta });
      return;
    } catch (err) {
      if (args.signal?.aborted || wrote) throw err;
      lastErr = err;
    }
  }
  throw lastErr;
}

const LANG = {
  zh: 'Write in Simplified Chinese (keep names, product names and technical terms in their original language).',
  en: 'Write in English.',
  auto: 'Write in the main language of the meeting.',
};

function transcriptText(page) {
  const name = (who) => page.speakers?.[who] || who;
  return page.transcript.map((l) => `[${formatTime(l.t)}] ${name(l.who)}: ${l.text}`).join('\n');
}

function header(page) {
  const d = new Date(page.startedAt || page.createdAt);
  return `Meeting title: ${page.title}\nDate: ${d.toLocaleString()}\nSpeakers: "${page.speakers.me}" is the note taker (microphone); "${page.speakers.them}" is everyone heard through the computer's speakers, which may be several people.`;
}

function summaryPrompt(s, page) {
  const system = `You turn meeting transcripts into concise, accurate meeting minutes in Markdown.
The transcript comes from live speech recognition, so expect misheard words, missing punctuation and fragments; infer the intended meaning from context, but never invent facts, names, numbers or commitments that are not supported by the transcript.
${LANG[s.notesLanguage] || LANG.zh}

Use exactly these sections (omit a section only if it would be empty; for Chinese use the Chinese headings):
## 概要 / Summary — 2-5 sentences: purpose of the meeting and the outcome.
## 讨论要点 / Key points — grouped bullets by topic, with short sub-bullets for details.
## 决定 / Decisions — bullets.
## 待办 / Action items — task list lines "- [ ] **Owner** — task (due date if stated)". Use "待定"/"TBD" when no owner was named.
## 未决问题 / Open questions — bullets.
Output only the Markdown, no preamble.`;
  let user = `${header(page)}\n\n<transcript>\n${transcriptText(page)}\n</transcript>`;
  if (page.notes.trim()) user += `\n\n<my_notes>\n${page.notes}\n</my_notes>\nUse my notes as extra context; they are reliable.`;
  return { system, user };
}

// The cleaned script is produced in chunks so long meetings stay within output limits.
function scriptChunks(page, maxChars = 12000) {
  const chunks = [];
  let cur = [];
  let size = 0;
  for (const l of page.transcript) {
    const len = l.text.length + 30;
    if (size + len > maxChars && cur.length) { chunks.push(cur); cur = []; size = 0; }
    cur.push(l);
    size += len;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

function scriptPrompt(s, page, lines, part, total) {
  const system = `You clean up raw speech-recognition transcripts into a readable meeting script.
Rules:
- Keep every substantive thing that was said, in order. Do not summarize, shorten or reorder content.
- Fix obvious recognition errors, punctuation and casing; remove filler words (um, uh, 嗯, 那个) and false starts; merge fragments of the same speaker's sentence.
- Keep each speaker's own language (do not translate).
- Format each turn as a paragraph: **[mm:ss] Speaker:** text — use the time of the first line of that turn and the speaker names exactly as given.
- If the "${page.speakers.them}" channel clearly contains several different people in a row, you may start a new paragraph for each, but keep the same speaker name.
- Output only the script lines, no headings or commentary.`;
  const sub = page.transcript.length ? { ...page, transcript: lines } : page;
  const user = `${header(page)}\nThis is part ${part} of ${total}.\n\n<transcript>\n${transcriptText(sub)}\n</transcript>`;
  return { system, user };
}

module.exports = { streamText, summaryPrompt, scriptPrompt, scriptChunks, transcriptText };
