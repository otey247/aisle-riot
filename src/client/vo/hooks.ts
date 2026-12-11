// The seam between the audio engine (audio.ts) and the voice director (vo/director.ts). audio.ts fills `engine` when
// its Engine is built; the director fills the callbacks. No DOM or audio work happens at import time.
import type { VoiceOut } from '../audio';
import type { World } from '../../sim/world';
import type { Settings } from '../settings';

export interface VoEngine {
  /** the voice outputs (host / PA chains, ducking, clip playback) */
  out: VoiceOut;
  settings(): Settings;
  /** the music the engine wants: 'menu' | 'match' | 'final' | 'results' | 'off' */
  want(): string;
}

export const voHooks: {
  /** called when the audio engine exists (after the first user gesture) */
  attach?: (e: VoEngine) => void;
  /** a PA line from the sim. `at`: when the chime leaves room for the voice. true = the recorded PA voices it (or
   *  will: the caption is the director's), false = not voiced here (speech synthesis may stand in) */
  pa?: (text: string, kind: string, at: number) => boolean;
  /** every frame the engine runs (the match screens; not the title) */
  frame?: (w: World, me: number, dt: number, paused: boolean) => void;
  /** stopAll(): a scene change (new match, restart, quit to title) */
  scene?: () => void;
} = {};
