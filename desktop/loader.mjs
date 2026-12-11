// 启动器：选用内置版本或已下载且验签通过的版本；新版本起不来就回退。这个文件不参与热更新
import { app, dialog } from 'electron'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url';
import { readTree, shaOf, checkInstalled, SHELL } from '../server/bundle.mjs';
if (process.env.BF_USER_DATA) app.setPath('userData', process.env.BF_USER_DATA);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), VD = path.join(app.getPath('userData'), 'versions'), SF = path.join(VD, 'state.json');
fs.mkdirSync(VD, { recursive: true, mode: 0o700 });
const pub = fs.existsSync(path.join(ROOT, 'seed', 'release-pub.pem')) ? fs.readFileSync(path.join(ROOT, 'seed', 'release-pub.pem'), 'utf8') : '';
let st = {}; try { st = JSON.parse(fs.readFileSync(SF, 'utf8')); } catch {}
const save = () => { fs.writeFileSync(SF + '.tmp', JSON.stringify(st), { mode: 0o600 }); fs.renameSync(SF + '.tmp', SF); };
const builtin = shaOf(readTree(ROOT));
if (st.builtin !== builtin) { st = { builtin, bad: [] }; save(); }            // 重新安装过外壳：从内置版本重新开始；必须立即落盘
st.bad ||= [];
const okDir = (c) => c && /^[0-9a-f]{64}$/.test(c.sha) && pub && checkInstalled(path.join(VD, c.sha), pub)?.sha === c.sha;
const fallBack = (why) => { if (st.cur) { st.bad = [...new Set([...st.bad, st.cur.seq])]; st.failed = { seq: st.cur.seq, version: st.cur.version, why: String(why).slice(0, 300), at: Date.now() }; } st.cur = okDir(st.prev) ? st.prev : null; st.prev = null; st.trying = 0; save(); };
if (st.cur && !okDir(st.cur)) fallBack('更新文件损坏或签名不符');
if (st.cur && !st.cur.ok) { if (st.trying >= 1) fallBack('上次启动没有成功'); else { st.trying = 1; save(); } }
const code = st.cur ? path.join(VD, st.cur.sha, 'app') : ROOT;
Object.assign(process.env, { BF_VERSIONS: VD, BF_SHELL: String(SHELL) });
globalThis.__bfBootOk = () => { if (!st.cur || st.cur.ok) return; st.cur.ok = true; st.trying = 0; st.failed = null; save(); try { for (const d of fs.readdirSync(VD)) if (/^[0-9a-f]{64}$/.test(d) && d !== st.cur.sha && d !== st.prev?.sha) fs.rmSync(path.join(VD, d), { recursive: true, force: true }); } catch {} };
globalThis.__bfBootFail = (e) => { if (!st.cur || st.cur.ok) return false; fallBack(e?.message || e); app.relaunch(); app.exit(0); return true; };
if (st.cur) { process.on('uncaughtException', (e) => { if (!globalThis.__bfBootFail(e)) { console.error(e); } }); }
try { await import(pathToFileURL(path.join(code, 'desktop', 'main.mjs')).href); }
catch (e) { if (!globalThis.__bfBootFail(e)) { dialog.showErrorBox('启动失败', String(e?.stack || e).slice(0, 800)); app.exit(1); } }
