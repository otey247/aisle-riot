// Who is who. Every contestant always plays their own way: how they shop, how easily they start something, what they
// reach for, and one move that is theirs and nobody else's (moves.ts). It changes what they do, never what they can do:
// speed, reach, damage and composure are the same for all sixteen, and how sharp they are follows the difficulty.
import type { GadgetKind } from './defs';

export type Persona = 'sweeper' | 'raider' | 'builder' | 'brawler' | 'dummy';
export type MoveKind = 'orders' | 'freeze' | 'pen' | 'list' | 'send' | 'first' | 'rewind' | 'trade' | 'initials' | 'behind' | 'toll' | 'torch' | 'return' | 'mow' | 'mint';

export interface Temper {
  is: string; // in a word or two, for their card
  move: MoveKind | ''; call: string; does: string; beat: string; // what it is called, what it is, and what to do about it
  persona: Persona; aggr: number; greed: number;
  gear: number; likes: GadgetKind | ''; // how likely they are to go looking for a weapon, and which
  ramps: boolean; edge: number; // builds ramps; a nudge to how sharp they are, to keep the field level
}

/** indexed like CONTESTANTS in defs.ts */
export const TEMPER: Temper[] = [
  { is: 'The all-rounder', move: '', call: '', does: '', beat: '', persona: 'raider', aggr: 0.5, greed: 0.7, gear: 0.8, likes: '', ramps: false, edge: -0.03 },
  { is: 'The closer', move: 'orders', call: 'Last orders', does: 'Goes for the fullest cart in the store in the last minute.', beat: 'Be at your cart at the end.', persona: 'sweeper', aggr: 0.3, greed: 1, gear: 0.1, likes: '', ramps: false, edge: -0.05 },
  { is: 'The statue', move: 'freeze', call: 'Freeze', does: 'Stands dead still when chased, slips the first swing and answers it.', beat: 'Wait, or charge straight through.', persona: 'sweeper', aggr: 0.2, greed: 0.75, gear: 0.05, likes: '', ramps: false, edge: -0.02 },
  { is: 'The engineer', move: 'pen', call: 'By the book', does: 'Builds a pen, parks the cart in it and stands at the gate.', beat: 'Smash a wall.', persona: 'builder', aggr: 0.25, greed: 0.7, gear: 0.1, likes: '', ramps: false, edge: 0.05 },
  { is: 'The grudge', move: 'list', call: 'The list', does: 'Whoever floored them last is next, however far away.', beat: 'Stand your ground. They come straight at you.', persona: 'brawler', aggr: 0.9, greed: 0.55, gear: 1, likes: 'bat', ramps: false, edge: 0.18 },
  { is: 'The battering ram', move: 'send', call: 'Full send', does: 'Backs up for a long run and rams at top speed.', beat: 'Step aside, and the cart spills.', persona: 'brawler', aggr: 1, greed: 0.45, gear: 0.1, likes: '', ramps: true, edge: 0.04 },
  { is: 'The show-off', move: 'first', call: 'First in line', does: 'First to every segment, and takes a bow for it.', beat: 'Wait for the bow.', persona: 'sweeper', aggr: 0.45, greed: 0.85, gear: 0.5, likes: '', ramps: true, edge: -0.07 },
  { is: 'The rewinder', move: 'rewind', call: 'Rewind', does: 'Goes straight back for whatever was just taken.', beat: 'Keep moving, or get it into a bin.', persona: 'raider', aggr: 0.6, greed: 0.65, gear: 0.9, likes: 'noodle', ramps: false, edge: 0.05 },
  { is: 'The trader', move: 'trade', call: 'Trade up', does: 'Leaves a light cart and takes a fuller one.', beat: 'Empty yours into the bin.', persona: 'raider', aggr: 0.5, greed: 0.9, gear: 0.1, likes: '', ramps: false, edge: -0.07 },
  { is: 'The high score', move: 'initials', call: 'Three initials', does: 'Keeps their distance and goes for three darts in a row.', beat: 'Guard, and close in.', persona: 'raider', aggr: 0.65, greed: 0.6, gear: 1, likes: 'blaster', ramps: false, edge: 0.07 },
  { is: 'The shadow', move: 'behind', call: 'Behind you', does: 'Comes from where you are not looking and helps themselves.', beat: 'Look round when it goes quiet.', persona: 'raider', aggr: 0.6, greed: 0.7, gear: 0.05, likes: '', ramps: false, edge: 0.08 },
  { is: 'The landlord', move: 'toll', call: 'Zoning', does: 'Walls off a doorway and charges people for using it.', beat: 'Go round, or through the wall.', persona: 'builder', aggr: 0.55, greed: 0.7, gear: 0.3, likes: '', ramps: false, edge: 0.08 },
  { is: 'The night shift', move: 'torch', call: 'Torch time', does: 'Does nothing much until the lights go out. Then everything.', beat: 'Watch your bin in the dark.', persona: 'sweeper', aggr: 0.25, greed: 0.8, gear: 0.8, likes: 'marbles', ramps: false, edge: 0.03 },
  { is: 'The postal service', move: 'return', call: 'Return to sender', does: 'Whatever hits them comes back by air.', beat: 'Catch it.', persona: 'sweeper', aggr: 0.4, greed: 0.7, gear: 0.9, likes: 'balls', ramps: false, edge: 0.02 },
  { is: 'The mower', move: 'mow', call: 'Mowing the lawn', does: 'Drives up and down one aisle until it is clear.', beat: 'Gunk on the driver.', persona: 'sweeper', aggr: 0.45, greed: 0.95, gear: 0.1, likes: '', ramps: false, edge: 0.1 },
  { is: 'The collector', move: 'mint', call: 'Mint condition', does: 'From ten boxes on, never leaves them.', beat: 'Draw them off, or go for the bin.', persona: 'sweeper', aggr: 0.4, greed: 0.9, gear: 0.9, likes: 'noodle', ramps: false, edge: 0 },
];
export const temper = (id: number): Temper => TEMPER[id % TEMPER.length];
