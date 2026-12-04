// Streaming speech-to-text through the OpenAI Realtime API (transcription session).
// Same interface as DeepgramStream. Audio arrives as 16 kHz mono 16-bit PCM like the other
// recognizers (so they can replace each other mid-interview) and is upsampled to 24 kHz,
// the only rate a transcription session accepts.
const WebSocket = require('ws');

const SAMPLE_RATE = 24000;

// 16 kHz -> 24 kHz (3 output samples per 2 input samples), linear interpolation.
function upsample16to24(buf) {
  const src = new Int16Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 2));
  const out = new Int16Array(Math.floor((src.length * 3) / 2));
  for (let i = 0; i < out.length; i++) {
    const pos = (i * 2) / 3;
    const j = Math.floor(pos);
    const a = src[j];
    const b = j + 1 < src.length ? src[j + 1] : a;
    out[i] = Math.round(a + (b - a) * (pos - j));
  }
  return Buffer.from(out.buffer);
}
// Models that accept a `languages` list and `keywords`.
const MULTI_LANG_MODELS = new Set(['gpt-transcribe', 'gpt-live-transcribe']);

class OpenAIRealtimeStream {
  constructor({ key, lang, model, keywords, nearField, onResult, onUtteranceEnd, onStatus }) {
    this.key = key;
    this.lang = lang;
    this.model = model || 'gpt-transcribe';
    this.keywords = keywords || [];
    this.nearField = nearField;
    this.onResult = onResult;
    this.onUtteranceEnd = onUtteranceEnd;
    this.onStatus = onStatus;
    this.partial = new Map(); // item_id -> text so far
    this.queue = [];
    this.closed = false;
    this.retries = 0;
    this.connect();
  }

  transcriptionConfig() {
    const t = { model: this.model };
    const rich = MULTI_LANG_MODELS.has(this.model);
    if (this.lang === 'multi') {
      if (rich) t.languages = ['en', 'zh'];
    } else {
      t.language = this.lang === 'zh' ? 'zh' : 'en';
    }
    if (rich && this.keywords.length) t.keywords = this.keywords.slice(0, 100);
    return t;
  }

  connect() {
    this.onStatus('connecting');
    const ws = new WebSocket('wss://api.openai.com/v1/realtime?intent=transcription', {
      headers: { Authorization: `Bearer ${this.key}` },
    });
    this.ws = ws;
    this.ready = false;

    ws.on('open', () => {
      ws.send(JSON.stringify({
        type: 'session.update',
        session: {
          type: 'transcription',
          audio: {
            input: {
              format: { type: 'audio/pcm', rate: SAMPLE_RATE },
              transcription: this.transcriptionConfig(),
              turn_detection: {
                type: 'server_vad',
                threshold: 0.5,
                prefix_padding_ms: 300,
                silence_duration_ms: 400, // silence that ends a segment; lower = faster, more splits
              },
              // Loopback audio is clean; the mic benefits from close-talk noise reduction.
              noise_reduction: this.nearField ? { type: 'near_field' } : null,
            },
          },
        },
      }));
    });

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      switch (msg.type) {
        case 'session.created':
        case 'session.updated':
          if (!this.ready) {
            this.ready = true;
            this.retries = 0;
            this.onStatus('live');
            for (const b of this.queue.splice(0)) this.append(b);
          }
          break;
        case 'conversation.item.input_audio_transcription.delta': {
          const text = (this.partial.get(msg.item_id) || '') + (msg.delta || '');
          this.partial.set(msg.item_id, text);
          this.onResult({ text: text.trim(), isFinal: false, speechFinal: false });
          break;
        }
        case 'conversation.item.input_audio_transcription.completed':
          this.partial.delete(msg.item_id);
          // Server VAD already waited for silence, so a completed segment is the end of a phrase.
          this.onResult({ text: (msg.transcript || '').trim(), isFinal: true, speechFinal: true });
          break;
        case 'conversation.item.input_audio_transcription.failed':
          this.partial.delete(msg.item_id);
          if (/no credits|quota|billing/i.test(msg.error?.message || '')) {
            this.closed = true; // out of credit: let failover move on
            try { ws.close(); } catch { /* ignore */ }
          }
          this.onStatus(`error: 转写失败 ${msg.error?.message || ''}`.trim());
          break;
        case 'error':
          // Out of credit or a bad key won't fix itself: stop, so failover can take over.
          if (/insufficient_quota|invalid_api_key|billing|no credits|quota|not supported/i
            .test(`${msg.error?.code} ${msg.error?.type} ${msg.error?.message}`)) {
            this.closed = true;
            try { ws.close(); } catch { /* ignore */ }
          }
          this.onStatus(`error: OpenAI ${msg.error?.message || 'unknown error'}`);
          break;
        default:
      }
    });

    ws.on('unexpected-response', (_req, res) => {
      this.closed = true;
      this.onStatus(res.statusCode === 401 ? 'error: OpenAI key 无效' : `error: OpenAI HTTP ${res.statusCode}`);
    });
    ws.on('error', (err) => this.onStatus(`error: ${err.message}`));
    ws.on('close', () => {
      if (this.closed) return;
      this.onStatus('reconnecting');
      const delay = Math.min(500 * 2 ** this.retries++, 5000);
      setTimeout(() => !this.closed && this.connect(), delay);
    });
  }

  append(buf) {
    const audio = upsample16to24(buf);
    this.ws.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: audio.toString('base64') }));
  }

  send(buf) {
    if (this.ready && this.ws?.readyState === WebSocket.OPEN) this.append(buf);
    else if (this.queue.length < 50) this.queue.push(buf);
  }

  close() {
    this.closed = true;
    try { this.ws?.close(); } catch { /* already gone */ }
    this.onStatus('off');
  }
}

module.exports = { OpenAIRealtimeStream, SAMPLE_RATE };
