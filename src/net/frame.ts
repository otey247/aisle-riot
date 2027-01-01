// What a message starts with, and the parts of the welcome that are not the state of the match.
import type { Mode } from '../sim/defs';
import type { Rules } from '../sim/rules';

/** the first byte: which kind it is in the low two bits. An update also says there whether to forget (4) and the low four
 *  bits of the step it starts at, so that one gone missing is noticed */
export const UPDATE = 1, WELCOME = 2, INPUT = 3;
/** matches are told apart by number, and the numbers go round after this many: commands say in their top four bits which
 *  match they are for, because the last of the one before are still on their way when the next one starts */
export const RUNS = 16;

/** The match a browser has come into, and which contestant it plays (-1: only watching). */
export interface Welcome { mode: Mode; seed: number; duration: number; shoppers: number; names: string[]; me: number; tick: number; now: number; run: number; rules?: Rules; floor?: number }
