// 给 Windows exe 换图标。用法: node scripts/win-icon.cjs <exe> <ico>；需要 resedit（RESEDIT 指定路径）
const fs = require('fs'), path = require('path'); const [exeP, icoP] = process.argv.slice(2);
const { load } = require(process.env.RESEDIT || 'resedit');
load().then((RE) => {
  const exe = RE.NtExecutable.from(fs.readFileSync(exeP), { ignoreCert: true }), res = RE.NtExecutableResource.from(exe), ico = RE.Data.IconFile.from(fs.readFileSync(icoP));
  const items = ico.icons.map(i => ({ w: i.width, h: i.height, bin: Buffer.from(i.data.bin) }));
  for (const e of res.entries.filter(x => x.type === 3 || x.type === 14)) res.removeResourceEntry(e.type, e.id, e.lang);
  const g = Buffer.alloc(6 + 14 * items.length); g.writeUInt16LE(1, 2); g.writeUInt16LE(items.length, 4);
  items.forEach((it, i) => { res.replaceResourceEntry({ type: 3, id: i + 1, lang: 1033, codepage: 1200, bin: new Uint8Array(it.bin).buffer }); const o = 6 + 14 * i; g.writeUInt8(it.w >= 256 ? 0 : it.w, o); g.writeUInt8(it.h >= 256 ? 0 : it.h, o + 1); g.writeUInt16LE(1, o + 4); g.writeUInt16LE(32, o + 6); g.writeUInt32LE(it.bin.length, o + 8); g.writeUInt16LE(i + 1, o + 12); });
  res.replaceResourceEntry({ type: 14, id: 1, lang: 1033, codepage: 1200, bin: new Uint8Array(g).buffer });
  res.outputResource(exe); fs.writeFileSync(exeP, Buffer.from(exe.generate()));
  const chk = RE.NtExecutableResource.from(RE.NtExecutable.from(fs.readFileSync(exeP), { ignoreCert: true })); const grp = chk.entries.filter(x => x.type === 14), n = chk.entries.filter(x => x.type === 3).length;
  if (grp.length !== 1 || n !== items.length) throw new Error('图标写入校验失败'); console.log('图标已写入', n, '个尺寸');
}).catch(e => { console.error(e.message); process.exit(1); });
