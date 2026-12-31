// Pictures of what there is to be had, all on one sheet (assets/ui/looks.webp, made by tools/look-sheet.cjs from the
// models themselves), cut out as they are asked for.
import { assets } from '../assets';

const CELL = 192, COLS = 6;
/** where on it they begin: the hats by contestant, and after them the paper crown; what goes on a cart; on a back; the cup; and the bag with nothing on it */
export const SHEET = { hats: 0, parts: 17, backs: 25, cup: 31, bag: 32 };
let sheet: Promise<ImageBitmap | null> | null = null;
/** picture n of the sheet, as large as its place on the page is */
export function thing(parent: HTMLElement, n: number): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.className = 'thing'; c.width = c.height = CELL; parent.appendChild(c);
  void (sheet ??= assets.init().then(() => assets.image('ui/looks.webp')).catch(() => null)).then(b => { if (b) c.getContext('2d')!.drawImage(b, (n % COLS) * CELL, Math.floor(n / COLS) * CELL, CELL, CELL, 0, 0, CELL, CELL); });
  return c;
}
