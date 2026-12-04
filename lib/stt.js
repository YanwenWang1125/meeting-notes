// Picks a speech-to-text service and fails over to the next one that has a key when the
// current one stops for good (bad key, credit used up). Network drops are retried by each
// service itself and don't trigger a switch.
const { DeepgramStream } = require('./deepgram');
const { AssemblyAIStream } = require('./assemblyai');
const { OpenAIRealtimeStream } = require('./openai-stt');

const PROVIDERS = {
  deepgram: { label: 'Deepgram', key: (s) => s.deepgramKey, make: (c) => new DeepgramStream(c) },
  assemblyai: {
    label: 'AssemblyAI',
    key: (s) => s.assemblyaiKey,
    make: (c, s) => new AssemblyAIStream({ ...c, model: s.assemblyaiModel }),
  },
  openai: {
    label: 'OpenAI',
    key: (s) => s.openaiKey,
    make: (c, s, who) => new OpenAIRealtimeStream({ ...c, model: s.openaiSttModel, nearField: who === 'me' }),
  },
};

// The chosen service first, then the others that have a key.
function providerOrder(s) {
  const first = PROVIDERS[s.sttProvider] ? s.sttProvider : 'assemblyai';
  return [first, ...Object.keys(PROVIDERS).filter((p) => p !== first)]
    .filter((p) => PROVIDERS[p].key(s));
}

class FailoverStt {
  constructor({ settings, who, onResult, onUtteranceEnd, onStatus }) {
    this.s = settings;
    this.who = who;
    this.onResult = onResult;
    this.onUtteranceEnd = onUtteranceEnd;
    this.onStatus = onStatus;
    this.order = providerOrder(settings);
    this.index = -1;
    this.stopped = false;
    this.next();
  }

  get label() {
    return PROVIDERS[this.order[this.index]]?.label || '';
  }

  next() {
    this.index += 1;
    const id = this.order[this.index];
    if (!id) {
      this.onStatus('error: 所有语音识别服务都不可用（key 无效或额度用完）');
      return;
    }
    const s = this.s;
    const slot = {}; // identifies this attempt; callbacks can fire before make() returns
    this.slot = slot;
    slot.stream = PROVIDERS[id].make({
      key: PROVIDERS[id].key(s),
      lang: s.sttLanguage,
      keywords: s.sttKeywords.split(/[,，\n]/).map((k) => k.trim()).filter(Boolean),
      onResult: (r) => { if (this.slot === slot) this.onResult(r); },
      onUtteranceEnd: () => { if (this.slot === slot) this.onUtteranceEnd(); },
      onStatus: (status) => {
        if (this.slot !== slot || this.stopped || slot.done) return;
        if (status.startsWith('error') && slot.stream?.closed) {
          slot.done = true;
          // This service is done for this session: report why and move on.
          const rest = this.order.slice(this.index + 1).map((p) => PROVIDERS[p].label);
          this.onStatus(rest.length ? `switch: ${this.label} 不可用（${status.replace(/^error:\s*/, '')}），换成 ${PROVIDERS[this.order[this.index + 1]].label}` : status);
          setImmediate(() => this.next());
          return;
        }
        this.onStatus(status, this.label);
      },
    }, s, this.who);
  }

  send(buf) {
    this.slot?.stream?.send(buf);
  }

  close() {
    this.stopped = true;
    this.slot?.stream?.close();
    this.slot = null;
    this.onStatus('off');
  }
}

module.exports = { FailoverStt, providerOrder, PROVIDERS };
