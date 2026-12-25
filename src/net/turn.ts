// Sines and angles that come out the same everywhere. Browsers round Math.sin and Math.atan2 differently in the last
// place, and what one end works out for itself the other has to work out too, to the last bit. These use nothing but
// adding, multiplying and dividing, which every machine does alike. Good to about a hundred-thousandth.
const PI = Math.PI, TAU = PI * 2;

export function sin(a: number): number {
  a -= TAU * Math.round(a / TAU);
  if (a > PI / 2) a = PI - a; else if (a < -PI / 2) a = -PI - a;
  const q = a * a;
  return a * (1 + q * (-1 / 6 + q * (1 / 120 + q * (-1 / 5040 + q * (1 / 362880 - q / 39916800)))));
}
export const cos = (a: number) => sin(a + PI / 2);

export function atan2(y: number, x: number): number {
  const ax = x < 0 ? -x : x, ay = y < 0 ? -y : y;
  if (ax + ay === 0) return 0;
  const t = ax > ay ? ay / ax : ax / ay, q = t * t;
  let a = t * (0.99986601 + q * (-0.33029950 + q * (0.18014100 + q * (-0.08513300 + q * 0.02083510))));
  if (ay >= ax) a = PI / 2 - a;
  if (x < 0) a = PI - a;
  return y < 0 ? -a : a;
}
export const wrap = (a: number) => a - TAU * Math.round(a / TAU);
