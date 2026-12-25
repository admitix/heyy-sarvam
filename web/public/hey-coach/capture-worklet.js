// "Hey Coach" microphone capture. Runs on the audio thread.
//
// Downsamples the AudioContext's native rate (44.1 or 48 kHz) to 16 kHz mono and posts 100 ms chunks (1600 samples)
// to the page, which feeds the wake-word model and the end-of-speech detector. The context is NOT created at 16 kHz:
// Firefox refuses to connect a microphone stream to a context at a different rate.
//
// Downsampling: each output sample is the mean of the input samples it covers (a box low-pass, enough below the
// model's 8 kHz mel ceiling), with fractional positions carried across render quanta so 44.1 kHz works too.
class HeyCoachCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.chunk = new Float32Array(1600);
    this.n = 0;
    this.acc = 0;
    this.count = 0;
    this.pos = 0; // input samples consumed toward the next output sample
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.acc += ch[i];
      this.count++;
      this.pos += 1;
      if (this.pos >= this.ratio) {
        this.pos -= this.ratio;
        this.chunk[this.n++] = this.acc / this.count;
        this.acc = 0;
        this.count = 0;
        if (this.n === this.chunk.length) {
          this.port.postMessage(this.chunk, [this.chunk.buffer]);
          this.chunk = new Float32Array(1600);
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("hey-coach-capture", HeyCoachCapture);
