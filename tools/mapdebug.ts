import { buildMap } from '../src/sim/map';
import { ITEMS, DEPT_SHORT } from '../src/sim/defs';
import { writeFileSync } from 'fs';
const m = buildMap();
const S = 10, O = 8;
const col: Record<string,string> = { outer:'#222', partition:'#444', gondola:'#2a6', wallshelf:'#283', lowrack:'#6a4', counter:'#8a6', softbin:'#e9a', platform:'#99c', pedestal:'#55a', house:'#c6a', belt:'#888', kiosk:'#555', standee:'#b84', table:'#dc4', tower:'#a44', island:'#777', endcap:'#264', season:'#4ac', rack:'#f80' };
let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${100*S}" height="${100*S}" viewBox="${-O} ${-O} 100 100"><rect x="-8" y="-8" width="100" height="100" fill="#f4f1ea"/>`;
for (const l of m.lanes) s += `<rect x="${l.x0}" y="${l.y0}" width="${l.x1-l.x0}" height="${l.y1-l.y0}" fill="#fd0" opacity=".35"/>`;
for (const l of m.doorZones) s += `<rect x="${l.x0}" y="${l.y0}" width="${l.x1-l.x0}" height="${l.y1-l.y0}" fill="#0af" opacity=".25"/>`;
for (const l of m.pads) s += `<rect x="${l.x0}" y="${l.y0}" width="${l.x1-l.x0}" height="${l.y1-l.y0}" fill="#f0f" opacity=".2"/>`;
for (const b of m.solids) s += `<rect x="${b.x0}" y="${b.y0}" width="${b.x1-b.x0}" height="${b.y1-b.y0}" fill="${col[b.kind]}"/>`;
for (const b of m.slopes) s += `<rect x="${b.x0}" y="${b.y0}" width="${b.x1-b.x0}" height="${b.y1-b.y0}" fill="#c9f" stroke="#000" stroke-width=".05"/>`;
for (const b of m.bays) s += `<circle cx="${b.x+b.nx*0.25}" cy="${b.y+b.ny*0.25}" r=".22" fill="hsl(${ITEMS[b.kind].hue},90%,45%)"/>`;
for (const p of m.spawns) s += `<circle cx="${p.x}" cy="${p.y}" r=".32" fill="#00f"/><rect x="${p.cartX-.3}" y="${p.cartY-.5}" width=".6" height="1" fill="#f00"/>`;
for (const r of m.rideSpots) s += `<circle cx="${r.x}" cy="${r.y}" r=".55" fill="#0cc"/>`;
for (let i=0;i<9;i++) s += `<text x="${(i%3)*28+14}" y="${Math.floor(i/3)*28+14.5}" font-size="1.6" text-anchor="middle" fill="#0008">${DEPT_SHORT[i]}</text>`;
s += '</svg>';
writeFileSync('out/map.svg', s);
const cnt: Record<string, number> = {}; let total = 0, bulk = 0;
for (const st of m.startStock) { cnt[st.kind] = (cnt[st.kind]||0)+1; total++; bulk += ITEMS[st.kind].bulk; }
const per: number[] = Array(9).fill(0); for (const st of m.startStock) per[m.bays[st.bay].dept]++;
console.log(cnt, 'total', total, 'bulk', bulk, 'bays', m.bays.length, 'solids', m.solids.length);
console.log('per dept', per.map((n,i)=>DEPT_SHORT[i]+':'+n).join(' '));
// overlap checks: fixtures vs lanes
for (const b of m.solids) { if (b.kind==='outer'||b.kind==='partition') continue; for (const l of m.lanes) if (b.x0<l.x1&&b.x1>l.x0&&b.y0<l.y1&&b.y1>l.y0) console.log('LANE OVERLAP', b.kind, b.x0,b.y0,b.x1,b.y1); }
for (let i=0;i<m.solids.length;i++) for (let j=i+1;j<m.solids.length;j++){const a=m.solids[i],b=m.solids[j]; if (a.base!==b.base) continue; if (a.x0<b.x1-0.01&&a.x1>b.x0+0.01&&a.y0<b.y1-0.01&&a.y1>b.y0+0.01) console.log('SOLID OVERLAP', a.kind,[a.x0,a.y0,a.x1,a.y1], b.kind,[b.x0,b.y0,b.x1,b.y1]);}
const bk: Record<string, number> = {}; for (const b of m.bays) bk[b.kind] = (bk[b.kind]||0)+1; console.log('bays per kind', bk);
