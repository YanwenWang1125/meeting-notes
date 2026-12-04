// Streaming speech-to-text through AssemblyAI (Streaming API v3). Same interface as
// DeepgramStream. Audio arrives as 16 kHz mono 16-bit PCM in ~100 ms binary frames.
const WebSocket = require('ws');

const SAMPLE_RATE = 16000;
const LANGS = { en: ['en'], zh: ['zh'], multi: null }; // null = auto-detect, handles code-switching

class AssemblyAIStream {
  constructor({ key, lang, model, keywords, onResult, onUtteranceEnd, onStatus }) {
    this.key = key;
    this.lang = lang;
    this.model = model || 'assemblyai-stt-3-7-realtime';
    this.keywords = keywords || [];
    this.onResult = onResult;
    this.onUtteranceEnd = onUtteranceEnd;
    this.onStatus = onStatus;
    this.queue = [];
    this.closed = false;
    this.retries = 0;
    this.connect();
  }

  connect() {
    const params = new URLSearchParams({
      speech_model: this.model,
      encoding: 'pcm_s16le',
      sample_rate: String(SAMPLE_RATE),
      mode: 'min_latency', // shortest silence before a turn is closed
    });
    this.onStatus('connecting');
    const ws = new WebSocket(`wss://streaming.assemblyai.com/v3/ws?${params}`, {
      headers: { Authorization: this.key },
    });
    this.ws = ws;
    this.ready = false;

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.type === 'Begin') {
        // Language bias and key terms go in as JSON arrays, the documented form.
        const update = { type: 'UpdateConfiguration' };
        if (LANGS[this.lang]) update.language_codes = LANGS[this.lang];
        if (this.keywords.length) update.keyterms_prompt = this.keywords.slice(0, 100);
        if (Object.keys(update).length > 1) ws.send(JSON.stringify(update));
        this.ready = true;
        this.retries = 0;
        this.onStatus('live');
        for (const b of this.queue.splice(0)) ws.send(b);
      } else if (msg.type === 'Turn') {
        // Each Turn message replaces the previous text of the same turn.
        const text = (msg.transcript || '').trim();
        if (msg.end_of_turn) {
          this.onResult({ text, isFinal: true, speechFinal: true });
        } else if (text) {
          this.onResult({ text, isFinal: false, speechFinal: false });
        }
      } else if (msg.type === 'Error') {
        this.onStatus(`error: AssemblyAI ${msg.error || msg.error_code}`);
      }
    });

    ws.on('error', (err) => this.onStatus(`error: ${err.message}`));
    ws.on('close', (code, reason) => {
      if (this.closed) return;
      const why = reason.toString();
      // 1008 = auth or billing problem; retrying only helps for the concurrency limit.
      if (code === 1008 && !/concurrent/i.test(why)) {
        this.closed = true;
        this.onStatus(/api key/i.test(why) ? 'error: AssemblyAI key 无效' : `error: AssemblyAI ${why}`);
        return;
      }
      this.onStatus('reconnecting');
      const delay = Math.min(500 * 2 ** this.retries++, 5000);
      setTimeout(() => !this.closed && this.connect(), delay);
    });
  }

  send(buf) {
    if (this.ready && this.ws?.readyState === WebSocket.OPEN) this.ws.send(buf);
    else if (this.queue.length < 50) this.queue.push(buf);
  }

  close() {
    this.closed = true;
    const ws = this.ws;
    try {
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'Terminate' }));
        setTimeout(() => ws.close(), 1000); // the server closes after Termination; this is a backstop
      } else {
        ws?.close();
      }
    } catch { /* already gone */ }
    this.onStatus('off');
  }
}

module.exports = { AssemblyAIStream, SAMPLE_RATE };
