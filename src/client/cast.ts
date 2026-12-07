// Contestant cards, read out by the host before the horn. Indexed like CONTESTANTS in sim/defs.ts
// (slot 0 is the local player, who gets the generic "you" card).

export interface CastCard { age: number; from: string; bio: string; skill: string; }

export const CAST: CastCard[] = [
  { age: 11, from: 'Right here', bio: 'Has been training for this since the commercial break.', skill: 'Reading the controls screen' },
  { age: 11, from: 'Maple Fork', bio: 'Sold the most fundraiser chocolate three years running. Ate some.', skill: 'Closing a deal' },
  { age: 11, from: 'Port Halley', bio: 'Has never once lost at freeze tag. Claims.', skill: 'Standing very still' },
  { age: 10, from: 'Dunmore', bio: 'Reads the instructions first. Nobody knows why.', skill: 'Assembling things correctly' },
  { age: 12, from: 'East Wickett', bio: 'Three-time spelling bee runner-up. Can spell "vengeance".', skill: 'Holding a grudge' },
  { age: 10, from: 'Cutter Bay', bio: 'Banned from two bouncy castles. Appealing both.', skill: 'Momentum' },
  { age: 11, from: 'Larkspur', bio: 'Wakes up at five on Saturdays for cartoons. On purpose.', skill: 'Relentless optimism' },
  { age: 12, from: 'Stoney Hollow', bio: 'Owns one cassette. Knows every word, both sides.', skill: 'Rewinding with a pencil' },
  { age: 10, from: 'Alder Point', bio: 'Traded a sandwich up to a bicycle over one lunch period.', skill: 'Lunchbox economics' },
  { age: 11, from: 'North Tamsin', bio: 'High score on the pizza-place cabinet since March.', skill: 'Entering three initials' },
  { age: 12, from: 'Greywater', bio: 'Quietest kid in class. The teacher is a little afraid.', skill: 'Appearing behind you' },
  { age: 11, from: 'Brick Landing', bio: 'Built a treehouse with a second floor and a lease agreement.', skill: 'Zoning disputes' },
  { age: 10, from: 'Halloway', bio: 'Stays up past bedtime with a torch under the covers.', skill: 'Operating in the dark' },
  { age: 11, from: 'Pendle Green', bio: 'Has a pen pal in every time zone. Writes back to all of them.', skill: 'Correspondence' },
  { age: 12, from: 'Ashby Cross', bio: 'Mows four lawns a week. Saving for something. Will not say what.', skill: 'Compound interest' },
  { age: 10, from: 'Juniper Falls', bio: 'Sticker collection insured by a note from Grandma.', skill: 'Never peeling one' },
];

export function castCard(id: number): CastCard { return CAST[id % CAST.length]; }

// "Ren, 11. Has never once lost at freeze tag. Claims."
export function castLine(name: string, id: number): string {
  const c = castCard(id);
  return `${name}, ${c.age}. ${c.bio}`;
}
