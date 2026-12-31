// Mikrofon: porcje 32 ms przy 16 kHz. Głośnik: kolejka PCM 24 kHz odtwarzana na bieżąco.
class MicCapture extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(512); this.i = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) for (let k = 0; k < ch.length; k++) {
      this.buf[this.i++] = ch[k];
      if (this.i === 512) { this.port.postMessage(this.buf.slice()); this.i = 0; }
    }
    return true;
  }
}

class PcmPlayer extends AudioWorkletProcessor {
  constructor() {
    super(); this.q = []; this.off = 0; this.playing = false; this.quiet = 0;
    this.port.onmessage = ({ data }) => {
      if (data === 'flush') { this.q = []; this.off = 0; } else this.q.push(data);
    };
  }
  process(_, outputs) {
    const out = outputs[0][0]; let i = 0;
    while (i < out.length && this.q.length) {
      const b = this.q[0], n = Math.min(out.length - i, b.length - this.off);
      out.set(b.subarray(this.off, this.off + n), i); i += n; this.off += n;
      if (this.off >= b.length) { this.q.shift(); this.off = 0; }
    }
    if (i > 0) { this.quiet = 0; if (!this.playing) { this.playing = true; this.port.postMessage('start'); } }
    else if (this.playing && (this.quiet += out.length) > sampleRate * .25) {
      this.playing = false; this.port.postMessage('end');
    }
    return true;
  }
}
registerProcessor('mic-capture', MicCapture);
registerProcessor('pcm-player', PcmPlayer);
