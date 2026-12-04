// One streaming speech-to-text connection to Deepgram per audio source.
// Audio arrives as 16 kHz mono 16-bit PCM from the renderer.
const WebSocket = require('ws');

const LANG = {
  en: { model: 'nova-3', language: 'en' },
  multi: { model: 'nova-3', language: 'multi' }, // English + other languages mixed
  zh: { model: 'nova-2', language: 'zh-CN' },
};

class DeepgramStream {
  constructor({ key, lang, keywords, onResult, onUtteranceEnd, onStatus }) {
    this.key = key;
    this.keywords = keywords || [];
    this.lang = LANG[lang] || LANG.en;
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
      model: this.lang.model,
      language: this.lang.language,
      encoding: 'linear16',
      sample_rate: '16000',
      channels: '1',
      interim_results: 'true',
      smart_format: 'true',
      punctuate: 'true',
      endpointing: '300', // ms of silence before Deepgram marks speech_final
      utterance_end_ms: '1000',
      vad_events: 'true',
    });
    // Boost recognition of names and jargon (nova-3: keyterm, older models: keywords).
    for (const k of this.keywords.slice(0, 50)) {
      params.append(this.lang.model === 'nova-3' ? 'keyterm' : 'keywords', k);
    }
    this.onStatus('connecting');
    const ws = new WebSocket(`wss://api.deepgram.com/v1/listen?${params}`, {
      headers: { Authorization: `Token ${this.key}` },
    });
    this.ws = ws;

    ws.on('open', () => {
      this.retries = 0;
      this.onStatus('live');
      for (const buf of this.queue.splice(0)) ws.send(buf);
      this.keepAlive = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'KeepAlive' }));
      }, 5000);
    });

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.type === 'Results') {
        const alt = msg.channel?.alternatives?.[0];
        this.onResult({
          text: (alt?.transcript || '').trim(),
          isFinal: !!msg.is_final,
          speechFinal: !!msg.speech_final,
        });
      } else if (msg.type === 'UtteranceEnd') {
        this.onUtteranceEnd();
      }
    });

    ws.on('unexpected-response', (_req, res) => {
      this.closed = true; // bad key or bad params: retrying won't help
      this.onStatus(res.statusCode === 401 ? 'error: Deepgram key 无效' : `error: Deepgram HTTP ${res.statusCode}`);
    });
    ws.on('error', (err) => this.onStatus(`error: ${err.message}`));
    ws.on('close', () => {
      clearInterval(this.keepAlive);
      if (this.closed) return;
      this.onStatus('reconnecting');
      const delay = Math.min(500 * 2 ** this.retries++, 5000);
      setTimeout(() => !this.closed && this.connect(), delay);
    });
  }

  send(buf) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(buf);
    else if (this.queue.length < 50) this.queue.push(buf);
  }

  close() {
    this.closed = true;
    clearInterval(this.keepAlive);
    try {
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: 'CloseStream' }));
      this.ws?.close();
    } catch { /* already gone */ }
    this.onStatus('off');
  }
}

module.exports = { DeepgramStream };
