// Every sound is synthesised: struck stone and wood are a noise burst exciting a few damped modes.

export type Material = "marble" | "stone" | "glass";

/** Mode frequencies in Hz with their decay in seconds. */
const MODES: Record<Material, [hz: number, decay: number][]> = {
  marble: [[540, 0.07], [1280, 0.045], [2950, 0.03]],
  stone: [[760, 0.06], [1900, 0.05], [4100, 0.035]],
  glass: [[1240, 0.16], [2870, 0.13], [5300, 0.08]],
};

export class Sfx {
  muted = false;
  material: Material = "marble";
  private context: AudioContext | undefined;
  private output: GainNode | undefined;
  private noise: AudioBuffer | undefined;

  /** Browsers only allow sound after a gesture, so call this from one. */
  unlock(): void {
    if (!this.context) {
      this.context = new AudioContext();
      this.output = this.context.createGain();
      this.output.gain.value = 0.55;
      this.output.connect(this.context.destination);
      this.noise = this.context.createBuffer(1, this.context.sampleRate * 0.1, this.context.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === "suspended") void this.context.resume();
  }

  /** The sound of a move, from its SAN, after `delay` seconds. */
  move(san: string, delay = 0): void {
    if (san.includes("x")) this.capture(delay);
    else this.clack(delay);
    if (san.startsWith("O-O")) this.clack(delay + 0.13);
    if (san.endsWith("#")) this.fanfare(delay + 0.25);
    else if (san.endsWith("+")) this.chime(delay + 0.08);
  }

  private clack(delay: number, loudness = 1): void {
    this.burst(delay, 3200, 0.018, 0.5 * loudness);
    for (const [hz, decay] of MODES[this.material]) {
      this.tone("sine", hz * (0.97 + Math.random() * 0.06), delay, decay, 0.3 * loudness);
    }
  }

  private capture(delay: number): void {
    this.tone("sine", 145, delay, 0.16, 0.8, 62);
    this.burst(delay, 500, 0.07, 0.6);
    this.clack(delay + 0.045, 0.8);
  }

  private chime(delay: number): void {
    this.tone("sine", 880, delay, 0.5, 0.13);
    this.tone("sine", 1318.5, delay + 0.07, 0.6, 0.1);
  }

  private fanfare(delay: number): void {
    [392, 523.25, 659.25, 783.99, 1046.5].forEach((hz, i) => {
      this.tone("triangle", hz, delay + i * 0.11, i === 4 ? 1.2 : 0.4, 0.2);
      this.tone("sine", hz * 2, delay + i * 0.11, i === 4 ? 0.9 : 0.25, 0.05);
    });
  }

  private tone(type: OscillatorType, hz: number, delay: number, decay: number, gain: number, endHz = hz): void {
    if (this.muted || !this.context || !this.output) return;
    const start = this.context.currentTime + delay;
    const oscillator = new OscillatorNode(this.context, { type, frequency: hz });
    if (endHz !== hz) oscillator.frequency.exponentialRampToValueAtTime(endHz, start + decay);
    this.shape(oscillator, start, decay, gain);
  }

  private burst(delay: number, hz: number, decay: number, gain: number): void {
    if (this.muted || !this.context || !this.noise) return;
    const source = new AudioBufferSourceNode(this.context, { buffer: this.noise });
    const filter = new BiquadFilterNode(this.context, { type: "bandpass", frequency: hz, Q: 0.8 });
    source.connect(filter);
    this.shape(source, this.context.currentTime + delay, decay, gain, filter);
  }

  private shape(source: AudioScheduledSourceNode, start: number, decay: number, gain: number, tail: AudioNode = source): void {
    const envelope = new GainNode(this.context!, { gain: 0 });
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(gain, start + 0.002);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + decay * 3);
    tail.connect(envelope).connect(this.output!);
    source.start(start);
    source.stop(start + decay * 3 + 0.02);
  }
}
