/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentTime */

/**
 * Sound of the plant, synthesised sample by sample on the audio thread. Nothing here is a
 * recording, and nothing is where a microphone could stand: it is the turbine hall, the pump
 * rooms and the control room's horn mixed as if heard through one open door.
 *
 * A turbogenerator at 3,000 rpm hums at 50 Hz, the turn of its rotor, and under load at 100 Hz,
 * twice for every turn of its field; over that lies the rush of the steam going through it. The
 * circulation pumps turn at 1,000 rpm and add a lower drone, with the water in their pipes. Steam
 * dumped to the condensers hisses; a safety valve roars. When something trips, the horn sounds.
 *
 * If the reactor is destroyed there is one long rumble, and then nothing.
 */

const TWO_PI = Math.PI * 2;
/** Turns per second of a turbogenerator, and of a circulation pump, at full speed. */
const TURBINE = 50;
const PUMP = 1000 / 60;

const KEYS = ['n7', 'n8', 'l7', 'l8', 's7', 's8', 'pumps', 'pumpSpeed', 'flow', 'bypass', 'relief', 'lapse', 'dead', 'gain'];

class PlantProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.target = {};
    this.now = {};
    for (const k of KEYS) this.target[k] = this.now[k] = 0;
    this.seed = 86042;
    this.ph7 = this.ph8 = this.phPump = 0;
    // filter states
    this.rushLo = this.rushHi = 0;
    this.waterA = this.waterB = 0;
    this.hissLo = 0;
    this.roarLo = this.roarHi = 0;
    this.dc = 0;
    // one-shots
    this.horn = null;
    this.chime = null;
    this.rumble = null;
    this.clicks = [];
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.p) for (const k in d.p) if (Number.isFinite(d.p[k]) && k in this.target) this.target[k] = d.p[k];
      if (d.ev) {
        for (const ev of d.ev) this.queue.push(ev);
        this.queue.sort((a, b) => a[1] - b[1]);
      }
      if (d.flush) {
        this.queue.length = 0;
        this.horn = this.chime = this.rumble = null;
        this.clicks.length = 0;
      }
    };
  }

  rand() {
    // xorshift: cheap white noise, -1..1
    let x = this.seed | 0;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    this.seed = x;
    return x / 2147483648;
  }

  start(ev) {
    const type = ev[0];
    // the horn: an alert in the control room. [0, time]
    if (type === 0) this.horn = { t: 0, phase: 0 };
    // a warning: one soft note. [1, time]
    else if (type === 1) this.chime = { t: 0, phase: 0 };
    // the end. [2, time]
    else if (type === 2) this.rumble = { t: 0, lp1: 0, lp2: 0, phase: 0 };
    // a breaker or a stop valve going over. [3, time]
    else if (type === 3) this.clicks.push({ t: 0, phase: 0 });
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    const left = out[0];
    const right = out[1] || out[0];
    const n = left.length;
    const dt = 1 / sampleRate;

    const end = currentTime + n * dt;
    while (this.queue.length && this.queue[0][1] < end) this.start(this.queue.shift());

    // the figures from the plant, followed smoothly: speeds and flows over a tenth of a second, the end at once
    const p = this.now;
    const t = this.target;
    const slow = 1 - Math.exp((-n * dt) / 0.12);
    const quick = 1 - Math.exp((-n * dt) / 0.03);
    for (const k of KEYS) {
      const rate = k === 'dead' || k === 'gain' ? quick : slow;
      p[k] += (t[k] - p[k]) * rate;
      if (p[k] !== p[k]) p[k] = 0;
    }
    const alive = (1 - p.dead) * p.gain * (1 - 0.55 * p.lapse);

    const w7 = TWO_PI * TURBINE * p.n7 * dt;
    const w8 = TWO_PI * TURBINE * p.n8 * dt;
    const wPump = TWO_PI * PUMP * p.pumpSpeed * dt;
    // a rotor turning hums whether or not it is loaded; the field adds its own note with the load
    const hum7 = p.n7 * p.n7 * (0.3 + 0.7 * p.l7);
    const hum8 = p.n8 * p.n8 * (0.3 + 0.7 * p.l8);
    const rush = 0.5 * (p.s7 + p.s8);
    const kRushLo = 1 - Math.exp(-TWO_PI * 500 * dt);
    const kRushHi = 1 - Math.exp(-TWO_PI * 2600 * dt);
    const kWater = 1 - Math.exp(-TWO_PI * 160 * dt);
    const kHiss = 1 - Math.exp(-TWO_PI * 3200 * dt);
    const kRoarLo = 1 - Math.exp(-TWO_PI * 700 * dt);
    const kRoarHi = 1 - Math.exp(-TWO_PI * 4500 * dt);

    for (let i = 0; i < n; i++) {
      const noise = this.rand();

      // --- turbogenerators
      this.ph7 += w7;
      this.ph8 += w8;
      if (this.ph7 > TWO_PI * 64) this.ph7 -= TWO_PI * 64;
      if (this.ph8 > TWO_PI * 64) this.ph8 -= TWO_PI * 64;
      const tg7 = hum7 * (0.5 * Math.sin(this.ph7) + (0.12 + 0.4 * p.l7) * Math.sin(2 * this.ph7) + 0.07 * Math.sin(3 * this.ph7) + 0.012 * Math.sin(23 * this.ph7));
      const tg8 = hum8 * (0.5 * Math.sin(this.ph8 + 1) + (0.12 + 0.4 * p.l8) * Math.sin(2 * this.ph8) + 0.07 * Math.sin(3 * this.ph8 + 2) + 0.012 * Math.sin(23 * this.ph8));

      // --- steam through the turbines: noise between some 500 and 2,600 Hz
      this.rushLo += (noise - this.rushLo) * kRushLo;
      this.rushHi += (noise - this.rushLo - this.rushHi) * kRushHi;
      const steam = this.rushHi * rush * 0.5;

      // --- circulation pumps: the turn of the shaft, its blades, and the water
      this.phPump += wPump;
      if (this.phPump > TWO_PI * 64) this.phPump -= TWO_PI * 64;
      this.waterA += (noise - this.waterA) * kWater;
      this.waterB += (this.waterA - this.waterB) * kWater;
      const pumps = p.pumps * (0.3 * Math.sin(2 * this.phPump) + 0.5 * Math.sin(7 * this.phPump) + 0.18 * Math.sin(14 * this.phPump + 1)) * 0.11 + this.waterB * p.flow * 1.6;

      // --- steam dumped to the condensers, and steam let go to the open air
      this.hissLo += (noise - this.hissLo) * kHiss;
      const hiss = (noise - this.hissLo) * p.bypass * 0.22;
      this.roarLo += (noise - this.roarLo) * kRoarLo;
      this.roarHi += (noise - this.roarLo - this.roarHi) * kRoarHi;
      const roar = this.roarHi * p.relief * 1.2;

      let l = alive * (0.2 * tg7 + 0.12 * tg8 + steam + pumps + hiss + roar);
      let r = alive * (0.12 * tg7 + 0.2 * tg8 + steam + pumps + hiss + roar);

      // --- the control room
      let room = 0;
      if (this.horn) {
        const h = this.horn;
        h.t += dt;
        // two notes in turn, four changes a second, for a second and a half
        const f = Math.floor(h.t * 4) % 2 ? 470 : 380;
        h.phase += TWO_PI * f * dt;
        const s = Math.sin(h.phase);
        room += 0.11 * (s > 0 ? 1 : -1) * Math.min(1, h.t / 0.01) * Math.min(1, (1.5 - h.t) / 0.05) * (0.6 + 0.4 * Math.abs(s));
        if (h.t >= 1.5) this.horn = null;
      }
      if (this.chime) {
        const c = this.chime;
        c.t += dt;
        c.phase += TWO_PI * 660 * dt;
        room += 0.1 * Math.sin(c.phase) * Math.min(1, c.t / 0.005) * Math.exp(-c.t / 0.18);
        if (c.t >= 0.9) this.chime = null;
      }
      for (let k = this.clicks.length - 1; k >= 0; k--) {
        const c = this.clicks[k];
        c.t += dt;
        c.phase += TWO_PI * 140 * dt;
        room += 0.25 * Math.sin(c.phase) * Math.exp(-c.t / 0.02);
        if (c.t >= 0.15) this.clicks.splice(k, 1);
      }
      room *= p.gain;

      // --- the end: no crack, no echo, only what a building would carry
      let end1 = 0;
      if (this.rumble) {
        const u = this.rumble;
        u.t += dt;
        const k = 1 - Math.exp(-TWO_PI * 55 * dt);
        u.lp1 += (noise - u.lp1) * k;
        u.lp2 += (u.lp1 - u.lp2) * k;
        u.phase += TWO_PI * (30 - 6 * Math.min(1, u.t)) * dt;
        const swell = Math.min(1, u.t / 0.06) * Math.exp(-u.t / 1.6);
        end1 = (9 * u.lp2 + 0.5 * Math.sin(u.phase) * Math.exp(-u.t / 0.7)) * swell * p.gain;
        if (u.t >= 9) this.rumble = null;
      }

      l += room + end1;
      r += room + end1;
      // keep the sum inside the range without a hard edge
      left[i] = Math.tanh(l);
      right[i] = Math.tanh(r);
    }
    return true;
  }
}

registerProcessor('rbmk-plant', PlantProcessor);
