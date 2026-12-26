// Where a server of our own keeps its rooms while they are open: a folder with a file to a room, written over every few
// seconds, and gone when the room closes. What is in one is what Room.keep says, in Node's own notation for such things.
// It has in it what gets people their places back, so nobody else on the machine may read it.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import type { KeptRoom } from './room';

const MINE = 0o600;

export class Shelf {
  private readonly next = new Map<string, Buffer | null>(); private readonly busy = new Set<string>(); private shut = false;
  constructor(private readonly dir: string) { mkdirSync(dir, { recursive: true, mode: 0o700 }); }
  private file(code: string) { return join(this.dir, `${code}.room`); }

  /** the rooms that are here, and when each was last written down */
  list(): { code: string; at: number }[] {
    return readdirSync(this.dir).flatMap(f => { const code = /^([A-Z0-9]+)\.room$/.exec(f)?.[1]; return code ? [{ code, at: statSync(join(this.dir, f)).mtimeMs }] : []; });
  }
  /** Null when it cannot be read: a room that has been lost is one that nobody can come back to, and no more than that. */
  read(code: string): KeptRoom | null {
    try { const k = deserialize(readFileSync(this.file(code))) as KeptRoom; return k.code === code ? k : null; } catch (e) { console.error(`room ${code} could not be read:`, e); return null; }
  }
  put(k: KeptRoom) { this.next.set(k.code, serialize(k)); void this.work(k.code); }
  drop(code: string) { this.next.set(code, null); void this.work(code); }
  /** The last time, before the program ends: nothing that is still being written comes after it. */
  last(k: KeptRoom) { this.shut = true; const f = this.file(k.code); writeFileSync(`${f}.last`, serialize(k), { mode: MINE }); renameSync(`${f}.last`, f); }
  /** (one at a time to a room, and only the newest: a slow disk is no reason to fall behind) */
  private async work(code: string) {
    if (this.busy.has(code) || this.shut) return;
    this.busy.add(code); const f = this.file(code);
    try {
      for (let m; (m = this.next.get(code)) !== undefined && !this.shut;) {
        this.next.delete(code);
        // (written next to it and moved into its place: a file is a whole room or it is not there)
        if (m) { await writeFile(`${f}.part`, m, { mode: MINE }); if (!this.shut) await rename(`${f}.part`, f); } else await rm(f, { force: true });
      }
    } catch (e) { console.error(`room ${code} could not be written down:`, e); } finally { this.busy.delete(code); }
  }
  /** for a room that nobody came back to */
  forget(code: string) { rmSync(this.file(code), { force: true }); }
}
