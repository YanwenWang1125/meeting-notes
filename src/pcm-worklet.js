// Runs in the audio thread. The AudioContext is created at the recognizer's rate
// (16 kHz Deepgram, 24 kHz OpenAI), so input is already resampled; this converts float
// samples to 16-bit PCM and posts ~100 ms chunks.
class PcmWriter extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Int16Array(Math.round(sampleRate / 10));
    this.n = 0;
    this.sumSq = 0;
  }

  process(inputs) {
    const ch = inputs[0]?.[0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      const v = Math.max(-1, Math.min(1, ch[i]));
      this.sumSq += v * v;
      this.buf[this.n++] = v < 0 ? v * 0x8000 : v * 0x7fff;
      if (this.n === this.buf.length) {
        const rms = Math.sqrt(this.sumSq / this.n);
        const out = this.buf.buffer.slice(0);
        this.port.postMessage({ pcm: out, rms }, [out]);
        this.n = 0;
        this.sumSq = 0;
      }
    }
    return true;
  }
}

registerProcessor('pcm-writer', PcmWriter);
