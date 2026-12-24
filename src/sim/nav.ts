// Grid navigation for AI contestants: one clearance layer for shoppers on foot, one for carts.
import { StoreMap, deptAt } from './map';
import type { Piece } from './state';

const CELL = 0.5, ORG = -8, N = 200, HEAP = 1 << 17;
const idx = (c: number, r: number) => r * N + c;

export class Nav {
  ped = new Uint8Array(N * N); // 1 = blocked
  cart = new Uint8Array(N * N);
  cost = new Uint8Array(N * N); // extra cost (platform scrambles)
  dynPed = new Uint8Array(N * N);
  dynCart = new Uint8Array(N * N);
  dept = new Uint8Array(N * N);
  private g = new Float32Array(N * N);
  private from = new Int32Array(N * N);
  private stamp = new Uint32Array(N * N);
  private state = new Uint8Array(N * N);
  private gen = 0;
  private heap = new Int32Array(HEAP);
  private heapF = new Float32Array(HEAP);
  private hn = 0;
  private compPed = new Int32Array(N * N); // static connected regions, for instant "no route" answers
  private compCart = new Int32Array(N * N);
  version = 0; // bumps whenever a build piece changes the grid
  searches = 0; expanded = 0; // profiling counters

  constructor(map: StoreMap) {
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const x = ORG + (c + 0.5) * CELL, y = ORG + (r + 0.5) * CELL;
      const i = idx(c, r);
      this.dept[i] = deptAt(x, y);
      if (x < -6.5 || y < -6.5 || x > 90.5 || y > 90.5) { this.ped[i] = this.cart[i] = 1; continue; }
    }
    const mark = (arr: Uint8Array, x0: number, y0: number, x1: number, y1: number, pad: number, v = 1) => {
      const c0 = Math.max(0, Math.floor((x0 - pad - ORG) / CELL)), c1 = Math.min(N - 1, Math.floor((x1 + pad - ORG) / CELL));
      const r0 = Math.max(0, Math.floor((y0 - pad - ORG) / CELL)), r1 = Math.min(N - 1, Math.floor((y1 + pad - ORG) / CELL));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const x = ORG + (c + 0.5) * CELL, y = ORG + (r + 0.5) * CELL;
        const qx = x < x0 ? x0 : x > x1 ? x1 : x, qy = y < y0 ? y0 : y > y1 ? y1 : y;
        if ((x - qx) * (x - qx) + (y - qy) * (y - qy) <= pad * pad) arr[idx(c, r)] = v;
      }
    };
    for (const s of map.solids) {
      mark(this.cart, s.x0, s.y0, s.x1, s.y1, 0.8);
      if (s.walk) mark(this.cost, s.x0, s.y0, s.x1, s.y1, 0.3, 6);
      else mark(this.ped, s.x0, s.y0, s.x1, s.y1, 0.36);
    }
    // pedestals standing on platforms still block
    for (const s of map.solids) if (s.base > 0) mark(this.ped, s.x0, s.y0, s.x1, s.y1, 0.36);
    for (const s of map.slopes) mark(this.cart, s.x0, s.y0, s.x1, s.y1, 0.8);
    this.label(this.ped, this.compPed);
    this.label(this.cart, this.compCart);
  }

  private label(layer: Uint8Array, comp: Int32Array) {
    comp.fill(0);
    let next = 0;
    const q = new Int32Array(N * N);
    for (let i = 0; i < N * N; i++) {
      if (layer[i] || comp[i]) continue;
      comp[i] = ++next;
      let h = 0, t = 0; q[t++] = i;
      while (h < t) {
        const cur = q[h++], c = cur % N, r = (cur / N) | 0;
        if (c > 0 && !layer[cur - 1] && !comp[cur - 1]) { comp[cur - 1] = next; q[t++] = cur - 1; }
        if (c < N - 1 && !layer[cur + 1] && !comp[cur + 1]) { comp[cur + 1] = next; q[t++] = cur + 1; }
        if (r > 0 && !layer[cur - N] && !comp[cur - N]) { comp[cur - N] = next; q[t++] = cur - N; }
        if (r < N - 1 && !layer[cur + N] && !comp[cur + N]) { comp[cur + N] = next; q[t++] = cur + N; }
      }
    }
  }

  setPiece(p: Piece, add: boolean) {
    const upd = (arr: Uint8Array, pad: number) => {
      const c0 = Math.max(0, Math.floor((p.x0 - pad - ORG) / CELL)), c1 = Math.min(N - 1, Math.floor((p.x1 + pad - ORG) / CELL));
      const r0 = Math.max(0, Math.floor((p.y0 - pad - ORG) / CELL)), r1 = Math.min(N - 1, Math.floor((p.y1 + pad - ORG) / CELL));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const i = idx(c, r);
        if (add) arr[i]++; else if (arr[i] > 0) arr[i]--;
      }
    };
    upd(this.dynPed, 0.3); upd(this.dynCart, 0.75);
    this.version++;
  }

  /** Could a cart still get from one spot to another with a piece standing in this rectangle? */
  routeWith(r: { x0: number; y0: number; x1: number; y1: number }, sx: number, sy: number, tx: number, ty: number, closed: boolean[], out: number[]): boolean {
    const v = this.version;
    this.setPiece(r as Piece, true);
    const ok = this.findPath(sx, sy, tx, ty, true, closed, out);
    this.setPiece(r as Piece, false);
    this.version = v; // (nothing has changed)
    return ok;
  }

  blocked(x: number, y: number, cart: boolean): boolean {
    const c = Math.floor((x - ORG) / CELL), r = Math.floor((y - ORG) / CELL);
    if (c < 0 || r < 0 || c >= N || r >= N) return true;
    const i = idx(c, r);
    return cart ? (this.cart[i] | this.dynCart[i]) !== 0 : (this.ped[i] | this.dynPed[i]) !== 0;
  }

  /** the store as built: nothing anybody has put up since */
  blockedStatic(x: number, y: number, cart: boolean): boolean {
    const c = Math.floor((x - ORG) / CELL), r = Math.floor((y - ORG) / CELL);
    return c < 0 || r < 0 || c >= N || r >= N || (cart ? this.cart : this.ped)[idx(c, r)] !== 0;
  }

  private free(i: number, cart: boolean) { return cart ? (this.cart[i] | this.dynCart[i]) === 0 : (this.ped[i] | this.dynPed[i]) === 0; }

  // nearest unblocked cell centre (spiral search up to ~4 m)
  nearestFree(x: number, y: number, cart: boolean, out: { x: number; y: number }): boolean {
    const c = Math.floor((x - ORG) / CELL), r = Math.floor((y - ORG) / CELL);
    let best = -1, bd = 1e9;
    for (let rad = 0; rad <= 9 && best < 0; rad++) {
      for (let dr = -rad; dr <= rad; dr++) for (let dc = -rad; dc <= rad; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== rad) continue;
        const cc = c + dc, rr = r + dr;
        if (cc < 0 || rr < 0 || cc >= N || rr >= N) continue;
        const i = idx(cc, rr);
        if (!this.free(i, cart)) continue;
        const px = ORG + (cc + 0.5) * CELL, py = ORG + (rr + 0.5) * CELL;
        const d = (px - x) * (px - x) + (py - y) * (py - y);
        if (d < bd) { bd = d; best = i; }
      }
    }
    if (best < 0) return false;
    out.x = ORG + ((best % N) + 0.5) * CELL; out.y = ORG + (Math.floor(best / N) + 0.5) * CELL;
    return true;
  }

  // straight-line walkability between two points on a layer
  clear(x0: number, y0: number, x1: number, y1: number, cart: boolean, closed: boolean[]): boolean {
    const d = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(1, Math.ceil(d / (CELL * 0.5)));
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
      const c = Math.floor((x - ORG) / CELL), r = Math.floor((y - ORG) / CELL);
      if (c < 0 || r < 0 || c >= N || r >= N) return false;
      const k = idx(c, r);
      if (!this.free(k, cart) || this.cost[k] > 0 || closed[this.dept[k]]) return false;
    }
    return true;
  }

  private push(i: number, f: number) {
    const h = this.heap, hf = this.heapF;
    if (this.hn >= HEAP) return;
    let k = this.hn++;
    while (k > 0) { const p = (k - 1) >> 1; if (hf[p] <= f) break; h[k] = h[p]; hf[k] = hf[p]; k = p; }
    h[k] = i; hf[k] = f;
  }
  private pop(): number {
    const h = this.heap, hf = this.heapF;
    const top = h[0];
    const n = --this.hn;
    if (n > 0) {
      const li = h[n], lf = hf[n];
      let k = 0;
      for (;;) {
        let c = 2 * k + 1; if (c >= n) break;
        if (c + 1 < n && hf[c + 1] < hf[c]) c++;
        if (hf[c] >= lf) break;
        h[k] = h[c]; hf[k] = hf[c]; k = c;
      }
      h[k] = li; hf[k] = lf;
    }
    return top;
  }

  // Flood out over walkable floor from (x,y) to the first cell a cart can occupy: where to park for this spot.
  parkPoint(x: number, y: number, out: { x: number; y: number }, maxDist = 9): boolean {
    const sc = Math.floor((x - ORG) / CELL), sr = Math.floor((y - ORG) / CELL);
    if (sc < 0 || sr < 0 || sc >= N || sr >= N) return false;
    const gen = ++this.gen;
    const q: number[] = [idx(sc, sr)];
    this.stamp[q[0]] = gen;
    for (let h = 0; h < q.length; h++) {
      const cur = q[h], c = cur % N, r = (cur / N) | 0;
      const px = ORG + (c + 0.5) * CELL, py = ORG + (r + 0.5) * CELL;
      if (Math.hypot(px - x, py - y) > maxDist) continue;
      if (this.free(cur, true)) { out.x = px; out.y = py; return true; }
      for (let k = 0; k < 4; k++) {
        const nc = c + (k === 0 ? 1 : k === 1 ? -1 : 0), nr = r + (k === 2 ? 1 : k === 3 ? -1 : 0);
        if (nc < 0 || nr < 0 || nc >= N || nr >= N) continue;
        const ni = idx(nc, nr);
        if (this.stamp[ni] === gen || !this.free(ni, false) || this.cost[ni] !== 0) continue;
        this.stamp[ni] = gen; q.push(ni);
      }
    }
    return false;
  }

  private tmp = { x: 0, y: 0 };
  // A* with string pulling. Writes [x0,y0,x1,y1,...] (excluding the start) into out.
  findPath(sx: number, sy: number, tx: number, ty: number, cart: boolean, closed: boolean[], out: number[]): boolean {
    out.length = 0;
    if (this.blocked(sx, sy, cart)) { if (!this.nearestFree(sx, sy, cart, this.tmp)) return false; sx = this.tmp.x; sy = this.tmp.y; }
    if (this.blocked(tx, ty, cart)) { if (!this.nearestFree(tx, ty, cart, this.tmp)) return false; tx = this.tmp.x; ty = this.tmp.y; }
    const sc = Math.floor((sx - ORG) / CELL), sr = Math.floor((sy - ORG) / CELL);
    const tc = Math.floor((tx - ORG) / CELL), tr = Math.floor((ty - ORG) / CELL);
    const start = idx(sc, sr), goal = idx(tc, tr);
    // instant rejections: different static regions, or a closed department that can only be left, never entered
    const comp = cart ? this.compCart : this.compPed;
    if (comp[start] !== comp[goal]) return false;
    if (closed[this.dept[goal]] && !closed[this.dept[start]]) return false;
    this.searches++;
    const gen = ++this.gen;
    this.hn = 0;
    this.g[start] = 0; this.from[start] = -1; this.stamp[start] = gen; this.state[start] = 1;
    this.push(start, 0);
    let found = false, iter = 0;
    while (this.hn > 0 && iter++ < 24000) {
      const cur = this.pop();
      if (this.state[cur] === 2) continue;
      this.state[cur] = 2;
      if (cur === goal) { found = true; break; }
      const c = cur % N, r = (cur / N) | 0;
      const gc = this.g[cur];
      const curClosed = closed[this.dept[cur]];
      for (let k = 0; k < 8; k++) {
        const dc = k === 0 ? 1 : k === 1 ? -1 : k === 2 ? 0 : k === 3 ? 0 : k === 4 ? 1 : k === 5 ? 1 : -1;
        const dr = k === 0 ? 0 : k === 1 ? 0 : k === 2 ? 1 : k === 3 ? -1 : k === 4 ? 1 : k === 5 ? -1 : k === 6 ? 1 : -1;
        const nc = c + dc, nr = r + dr;
        if (nc < 0 || nr < 0 || nc >= N || nr >= N) continue;
        const ni = idx(nc, nr);
        if (!this.free(ni, cart)) continue;
        if (k >= 4 && (!this.free(idx(nc, r), cart) || !this.free(idx(c, nr), cart))) continue;
        // shutters are one-way: never plan into a closed department from an open one
        if (closed[this.dept[ni]] && !curClosed) continue;
        const stepCost = (k >= 4 ? 1.4142 : 1) + this.cost[ni] + (closed[this.dept[ni]] ? 0.5 : 0);
        const ng = gc + stepCost;
        if (this.stamp[ni] === gen) { if (this.state[ni] === 2 || ng >= this.g[ni]) continue; }
        this.stamp[ni] = gen; this.state[ni] = 1; this.g[ni] = ng; this.from[ni] = cur;
        const hx = Math.abs(nc - tc), hy = Math.abs(nr - tr);
        this.push(ni, ng + ((hx + hy) + (1.4142 - 2) * Math.min(hx, hy)) * 1.3);
      }
    }
    this.expanded += iter;
    if (!found) return false;
    // reconstruct
    const cells: number[] = [];
    for (let cur = goal; cur !== -1; cur = this.from[cur]) cells.push(cur);
    cells.reverse();
    // string pull
    let ax = sx, ay = sy;
    let i = 1;
    while (i < cells.length) {
      let j = cells.length - 1;
      // farthest visible cell from the anchor (coarse-to-fine)
      let stepBack = 1;
      for (; j > i; j -= stepBack) {
        const cx = ORG + ((cells[j] % N) + 0.5) * CELL, cy = ORG + (((cells[j] / N) | 0) + 0.5) * CELL;
        if (this.clear(ax, ay, cx, cy, cart, NOCLOSED)) break;
        stepBack = Math.max(1, ((j - i) / 6) | 0);
      }
      if (j < i) j = i;
      const cx = ORG + ((cells[j] % N) + 0.5) * CELL, cy = ORG + (((cells[j] / N) | 0) + 0.5) * CELL;
      out.push(cx, cy);
      ax = cx; ay = cy;
      i = j + 1;
    }
    if (out.length >= 2) { out[out.length - 2] = tx; out[out.length - 1] = ty; } else out.push(tx, ty);
    return true;
  }
}
const NOCLOSED: boolean[] = new Array(9).fill(false);
