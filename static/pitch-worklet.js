// Simple real-time pitch shifter (two crossfaded delay taps). Rougher than the laptop's,
// but it changes the key without changing the speed.
class PitchShift extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [{ name: 'ratio', defaultValue: 1, minValue: 0.5, maxValue: 2 }]; }
  constructor() {
    super();
    this.size = 1 << 14; this.win = 2048;
    this.buf = [new Float32Array(this.size), new Float32Array(this.size)];
    this.w = 0; this.phase = 0;
  }
  read(b, pos) {
    const s = this.size, i = Math.floor(pos), f = pos - i;
    const a = b[(i % s + s) % s], c = b[((i + 1) % s + s) % s];
    return a + (c - a) * f;
  }
  process(inputs, outputs, params) {
    const inp = inputs[0], out = outputs[0], n = out[0].length, ratio = params.ratio[0];
    const W = this.win, step = (1 - ratio) / W;
    for (let k = 0; k < n; k++) {
      for (let ch = 0; ch < 2; ch++) this.buf[ch][this.w] = inp[ch] ? inp[ch][k] : (inp[0] ? inp[0][k] : 0);
      let p1 = this.phase, p2 = (p1 + 0.5) % 1;
      const g1 = Math.sin(Math.PI * p1) ** 2, g2 = Math.sin(Math.PI * p2) ** 2;
      for (let ch = 0; ch < out.length; ch++) {
        const b = this.buf[Math.min(ch, 1)];
        out[ch][k] = this.read(b, this.w - p1 * W - 1) * g1 + this.read(b, this.w - p2 * W - 1) * g2;
      }
      this.phase = (this.phase + step + 1) % 1;
      this.w = (this.w + 1) % this.size;
    }
    return true;
  }
}
registerProcessor('pitch-shift', PitchShift);
