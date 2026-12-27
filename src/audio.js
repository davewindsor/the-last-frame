// The Last Frame — WebAudio-synthesised sound. No audio files: every sound
// is generated. Ball clicks scale with impact force, as briefed.

export class SoundBank {
  constructor(enabled = true) {
    this.enabled = enabled;
    this.ctx = null;
    this.master = null;
  }

  ensure() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.55;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }

  setEnabled(on) {
    this.enabled = on;
    if (!on && this.ctx) this.ctx.suspend();
    if (on) this.ensure();
  }

  // Short burst of band-passed noise + a woody tick. vol 0..1.
  click(vol = 0.5) {
    const ctx = this.ensure(); if (!ctx) return;
    const t = ctx.currentTime;
    const dur = 0.045;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 2.2);
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2600 + Math.random() * 600;
    bp.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.value = Math.min(1, vol) * 0.9;
    src.connect(bp).connect(g).connect(this.master);
    src.start(t);
    // Low body knock underneath.
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(190, t);
    osc.frequency.exponentialRampToValueAtTime(70, t + 0.05);
    const og = ctx.createGain();
    og.gain.setValueAtTime(Math.min(1, vol) * 0.35, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    osc.connect(og).connect(this.master);
    osc.start(t); osc.stop(t + 0.07);
  }

  cushion(vol = 0.4) {
    const ctx = this.ensure(); if (!ctx) return;
    const t = ctx.currentTime;
    const dur = 0.09;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 1.6);
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 480;
    const g = ctx.createGain();
    g.gain.value = Math.min(1, vol) * 0.7;
    src.connect(lp).connect(g).connect(this.master);
    src.start(t);
  }

  pocket() {
    const ctx = this.ensure(); if (!ctx) return;
    const t = ctx.currentTime;
    // Ball rattling down into the pocket: two soft knocks + a drop.
    this.cushion(0.5);
    setTimeout(() => this.click(0.35), 55);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, t + 0.03);
    osc.frequency.exponentialRampToValueAtTime(90, t + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(g).connect(this.master);
    osc.start(t + 0.03); osc.stop(t + 0.2);
  }

  cueStrike(power = 0.5) {
    this.click(0.25 + power * 0.4);
  }

  uiTap() {
    const ctx = this.ensure(); if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = 660;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.06, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    osc.connect(g).connect(this.master);
    osc.start(t); osc.stop(t + 0.06);
  }
}
