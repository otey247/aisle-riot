// The show's sponsors. Every product here is invented for Aisle Riot: banners on the set, the host's reads,
// the commercial-break card and the prize packages all draw from this one list.

export interface Sponsor {
  id: string;
  name: string; // as lettered on the banner
  kind: string; // what it is, in three or four words
  tag: string; // banner tagline
  read: string[]; // host reads, each ≤ ~90 characters
  hue: number; // banner ground
}

export const SPONSORS: Sponsor[] = [
  {
    id: 'orbits', name: 'SUGAR ORBITS', kind: 'Breakfast cereal', tag: 'Part of a breakfast. Technically.', hue: 356,
    read: [
      'Brought to you by Sugar Orbits. Part of a breakfast. Technically.',
      'Sugar Orbits: now with a prize inside. The prize is more Sugar Orbits.',
      'Sugar Orbits. The milk turns a colour. That is the vitamins.',
    ],
  },
  {
    id: 'glorp', name: 'GLORP', kind: 'Soft drink', tag: 'It is a colour, not a flavour.', hue: 128,
    read: [
      'This segment is sponsored by Glorp. It is a colour, not a flavour.',
      'Glorp: the official drink of staying up past nine.',
      'Thirsty? Glorp. Still thirsty? That is how Glorp works.',
    ],
  },
  {
    id: 'laces', name: 'TURBO LACES', kind: 'Light-up sneakers', tag: 'Basically already running.', hue: 222,
    read: [
      'Turbo Laces. The shoes are basically already running.',
      'Turbo Laces: they light up, so everyone can see you losing.',
      'Sponsored by Turbo Laces. Batteries not replaceable. Ever.',
    ],
  },
  {
    id: 'megachew', name: 'MEGA-CHEW', kind: 'Bubble gum', tag: 'Nine seconds of flavour. Then it is a job.', hue: 318,
    read: [
      'Mega-Chew gum. Nine seconds of flavour, then it is just a job.',
      'Mega-Chew: comes with a comic nobody has ever finished.',
    ],
  },
  {
    id: 'pouches', name: 'PIZZA POUCHES', kind: 'Frozen snack', tag: 'Lava outside. Ice inside. Dinner.', hue: 18,
    read: [
      'Pizza Pouches. Lava outside, ice inside. Dinner is served.',
      'Pizza Pouches: let stand two minutes. Nobody has ever let stand two minutes.',
    ],
  },
  {
    id: 'dialup', name: "DIAL-UP DAN'S", kind: 'Internet by the hour', tag: 'Online by Thursday.', hue: 196,
    read: [
      "Dial-Up Dan's Internet. Get online by Thursday.",
      "Dial-Up Dan's: nobody pick up the phone. NOBODY PICK UP THE PHONE.",
      "Dial-Up Dan's. One picture of a dinosaur, loading since lunch.",
    ],
  },
  {
    id: 'rewind', name: 'REWIND RANCH', kind: 'Video rental', tag: 'Be kind. Or it is a dollar.', hue: 268,
    read: [
      'Rewind Ranch Video. Be kind, rewind. Or it is a dollar.',
      'Rewind Ranch: the one you wanted is out. It is always out.',
    ],
  },
  {
    id: 'kapow', name: 'KAPOW! DISCS', kind: 'Collectable cardboard', tag: 'Worth nothing by 1997. Collect them all.', hue: 48,
    read: [
      'Kapow Discs! Worth nothing by 1997. Collect them all.',
      'Kapow Discs: keep them mint. Your future self has a garage sale to run.',
    ],
  },
  {
    id: 'fruitish', name: 'FRUIT-ISH', kind: 'Chewy snacks', tag: 'Legally distinct from fruit.', hue: 96,
    read: [
      'Fruit-ish Snacks. Shaped like fruit. Legally distinct from fruit.',
      'Fruit-ish: the lunchbox currency. Two pouches gets you a pudding.',
    ],
  },
  {
    id: 'blip', name: 'POCKET BLIP', kind: 'Handheld game', tag: 'Four batteries. Forty minutes. Worth it.', hue: 172,
    read: [
      'Pocket Blip. Four batteries, forty minutes. Worth it.',
      'Pocket Blip: best played under a street lamp from the back seat.',
    ],
  },
];

// Prize packages for the closing segment. Period-accurate, proudly useless.
export const GRAND_PRIZES = [
  "A year's supply of Sugar Orbits (one box) and a trip to Space-Adjacent Camp",
  'A bedroom-sized trampoline, delivered to an adult who did not agree to this',
  'A home computer with a turbo button and nine hours of Dial-Up Dan',
  'A mountain bike with nineteen more gears than anyone needs',
  'A stereo with a detachable face, for the car you are eleven years away from',
  'A set of encyclopaedias, volumes A through Sm',
  'A waterbed. Studio lawyers have asked us to stop offering the waterbed',
  'A go-kart, plus a savings bond that matures when you are forty',
];
export const CONSOLATION_PRIZES = [
  'a Glorp six-pack, flat',
  'a Mega-Chew bucket, no comics',
  'the home version of the game',
  'a Kapow Disc slammer, slightly bent',
  'a show T-shirt, adult XL only',
  'Turbo Laces, left shoe',
  'a Rewind Ranch gift card with late fees pre-applied',
  'a Pizza Pouch, still frozen in the middle',
  'a Fruit-ish variety pack, all grape',
  'a Pocket Blip carry case, no Pocket Blip',
  'a studio tour, of the parking lot',
  'a firm handshake from the host',
  'a certificate of participation, name misspelled',
  'a twelve-month supply of Sugar Orbits coupons, expired',
  'a signed photo of the rocket',
];

// Deterministic pick so a card or prize stays put for one match.
export function pickBy<T>(list: T[], seed: number): T {
  let x = (seed | 0) * 374761393 + 668265263; x = (x ^ (x >>> 13)) * 1274126177;
  return list[((x ^ (x >>> 16)) >>> 0) % list.length];
}

/** Tonight's prizes, the same on the podium (finale.ts) as on the receipt (ui/results.ts). */
export const grandPrize = (seed: number) => pickBy(GRAND_PRIZES, seed | 0);
export function consolationPrize(seed: number, id: number): string {
  const n = CONSOLATION_PRIZES.length, off = (((seed | 0) % n) + n) % n;
  return CONSOLATION_PRIZES[(off + id * 4) % n]; // 4 is coprime with the list: no repeats in a row of the table
}
