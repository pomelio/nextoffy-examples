// Tells the caller's voice from the bot's own coming back: a phone on
// speaker, or an app without echo cancelling, sends what it plays into its
// microphone. Taken for the caller, the bot would cut itself off mid-sentence
// and answer its own words.

import { FRAME_SAMPLES } from "./lib.mjs";

/** Speech is compared at 4 kHz: most of its sound is below 2 kHz. */
const STEP = 6;
const RATE = 4;
const FRAME = FRAME_SAMPLES / STEP;
/** What is compared at once. */
const WINDOW_MS = 400;
const WINDOW = WINDOW_MS * RATE;
/** The echo comes back at most this long after it was sent (the network, twice, and the phone's buffers). */
const MAX_DELAY_MS = 1_500;
const KEEP = (MAX_DELAY_MS + WINDOW_MS + 600) * RATE;
/** Look this often. */
const EVERY = 5;

/** 24 kHz PCM16 to 4 kHz, with the low hum taken out so the pitch alone never matches. */
function reduce(pcm, state) {
  const out = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i += 1) {
    let sum = 0;
    for (let k = 0; k < STEP; k += 1) {
      const at = (i * STEP + k) * 2;
      if (at + 2 <= pcm.length) sum += pcm.readInt16LE(at);
    }
    const value = sum / STEP;
    out[i] = value - 0.9 * state.last;
    state.last = value;
  }
  return out;
}

export class EchoGuard {
  /**
   * How alike (0 to 1) what is heard and what was said must be to be an echo:
   * echoes measure 0.43 to 0.9, another voice mostly below 0.3. Near a delay
   * already found, less will do, but not much less than this call's echo
   * usually measures (`share`): then the caller is talking over it.
   */
  constructor({ match = 0.45, near = 0.35, share = 0.65 } = {}) {
    Object.assign(this, { match, near, share });
    /** What this call's echo usually measures. */
    this.usual = 0;
    this.said = new Float32Array(KEEP);
    /** The time (ms × RATE) just after the newest sample in `said`. */
    this.end = 0;
    this.saidState = { last: 0 };
    this.heardState = { last: 0 };
    this.window = new Float32Array(WINDOW);
    this.frames = 0;
    this.delay = null;
    this.echo = false;
    /** The last comparison, for tuning. */
    this.score = 0;
  }

  /** The bot's frame `pcm` plays at `at` (ms). */
  sent(pcm, at) {
    const samples = reduce(pcm, this.saidState);
    const start = Math.max(this.end, Math.round(at * RATE));
    // Silence since the last frame.
    if (start - this.end >= KEEP) this.said.fill(0);
    else for (let i = this.end; i < start; i += 1) this.said[i % KEEP] = 0;
    for (let i = 0; i < FRAME; i += 1) this.said[(start + i) % KEEP] = samples[i];
    this.end = start + FRAME;
  }

  /** Whether the bot's own voice may still be coming back. */
  audible(now) {
    return this.end > 0 && now * RATE < this.end + (MAX_DELAY_MS + WINDOW_MS) * RATE;
  }

  /** A frame from the call; true while what is heard is the bot's own voice. */
  heard(pcm, now) {
    this.window.copyWithin(0, FRAME);
    this.window.set(reduce(pcm, this.heardState), WINDOW - FRAME);
    this.frames += 1;
    if (!this.audible(now)) {
      this.echo = false;
      return false;
    }
    if (this.frames % EVERY === 0) {
      this.echo = this.compare(Math.round(now * RATE));
    }
    return this.echo;
  }

  compare(now) {
    // Near the delay found before is enough, most times.
    if (this.delay !== null) {
      this.score = this.search(now, this.delay - 40 * RATE, this.delay + 40 * RATE);
      if (this.score >= Math.max(this.near, this.usual * this.share)) return this.found();
    }
    this.score = this.search(now, -80 * RATE, MAX_DELAY_MS * RATE);
    return this.score >= Math.max(this.match, this.usual * this.share) && this.found();
  }

  found() {
    this.usual = this.usual ? this.usual * 0.9 + this.score * 0.1 : this.score;
    return true;
  }

  /** The best match of the window with what was said `from` to `to` samples before. */
  search(now, from, to) {
    const { window, said } = this;
    let power = 0;
    for (let i = 0; i < WINDOW; i += 1) power += window[i] * window[i];
    if (power / WINDOW < 400) return 0;
    // What was said, oldest first, from the longest delay to the shortest.
    const first = now - to - WINDOW;
    const length = to - from + WINDOW;
    const line = new Float32Array(length);
    for (let i = 0; i < length; i += 1) {
      const at = first + i;
      if (at >= 0 && at < this.end && at >= this.end - KEEP) line[i] = said[at % KEEP];
    }
    let energy = 0;
    for (let i = 0; i < WINDOW; i += 1) energy += line[i] * line[i];
    let best = 0;
    for (let lag = 0; lag + WINDOW <= length; lag += 1) {
      if (energy / WINDOW > 100) {
        let sum = 0;
        for (let i = 0; i < WINDOW; i += 1) sum += window[i] * line[lag + i];
        const score = Math.abs(sum) / Math.sqrt(power * energy);
        if (score > best) {
          best = score;
          if (score >= this.match) this.delay = to - lag;
        }
      }
      if (lag + WINDOW < length) energy += line[lag + WINDOW] ** 2 - line[lag] ** 2;
    }
    return best;
  }
}
