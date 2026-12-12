// Caption bus: the voice director posts the lines it speaks (with word times on the audio clock) and the caption
// strip (ui/hud.ts Captions) shows them, revealing each word as it is spoken. PA texts the director voices are
// "claimed", so the plain copy main.ts sends for every PA line is not shown twice.
import type { Word } from './bank';

export interface VoCaption {
  id: number;
  /** caption kind for the strip: 'color' (host) | 'host' | 'closure' | 'alert' (PA) */
  kind: string;
  text: string;
  /** word times on the audio clock (null: show the whole line at once) */
  words: Word[] | null;
  /** audio-clock start / end of the speech */
  start: number;
  end: number;
  /** the audio clock (AudioContext.currentTime) */
  clock: () => number;
  /** set by the strip when the line was cut short */
  cut?: boolean;
}
type Sub = { post(c: VoCaption): void; cancel(id: number, at?: number): void; clear(): void };

let sub: Sub | null = null;
const claims = new Map<string, number>(); // text -> performance.now() of the claim

export const capBus = {
  /** the caption strip registers itself (one strip) */
  attach(s: Sub) { sub = s; },
  attached(): boolean { return !!sub; },
  post(c: VoCaption) { sub?.post(c); },
  /** the line was cut: its caption ends now, or at `at` on the audio clock */
  cancel(id: number, at?: number) { sub?.cancel(id, at); },
  clear() { sub?.clear(); },
  /** this PA text is voiced (or deliberately silent) by the director: its plain copy is not shown */
  claim(text: string) { claims.set(text, performance.now()); },
  /** consumed by the strip's push(): true once per claim, within two seconds */
  claimed(text: string): boolean {
    const t = claims.get(text);
    if (t === undefined) return false;
    claims.delete(text);
    return performance.now() - t < 2000;
  },
};
