// 代码包：确定性打包、校验、解包、签名。启动器和更新服务共用（启动器只用内置的这一份）
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import zlib from 'node:zlib';
export const SHELL = 1;                                              // 外壳版本；启动器或 Electron 有不兼容变化时 +1，需重新安装
const DIRS = ['server', 'web', 'desktop', 'seed'], SKIP = /(^|\/)(\.DS_Store|history\.json)$|\.(icns|ico)$/;
const OKPATH = /^(package\.json|(server|web|desktop|seed)\/[A-Za-z0-9_\-./]+)$/;
export const okPath = (p) => OKPATH.test(p) && !p.includes('..') && !p.includes('//') && !path.isAbsolute(p);
export function readTree(root) {
  const out = {}, walk = (rel) => { for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) { const r = `${rel}/${e.name}`; if (e.isSymbolicLink()) continue; if (e.isDirectory()) walk(r); else if (e.isFile() && !SKIP.test(r) && okPath(r)) out[r] = fs.readFileSync(path.join(root, r)); } };
  for (const d of DIRS) if (fs.existsSync(path.join(root, d))) walk(d); out['package.json'] = fs.readFileSync(path.join(root, 'package.json')); return out;
}
export function shaOf(files) { const h = crypto.createHash('sha256'); for (const k of Object.keys(files).sort()) { h.update(k + '\0' + files[k].length + '\0'); h.update(files[k]); } return h.digest('hex'); }
export const pack = (files) => zlib.brotliCompressSync(Buffer.from(JSON.stringify(Object.fromEntries(Object.keys(files).sort().map(k => [k, files[k].toString('base64')])))), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).toString('base64');
export function unpack(text) { const o = JSON.parse(zlib.brotliDecompressSync(Buffer.from(text, 'base64'), { maxOutputLength: 40e6 }).toString('utf8')), f = {}; for (const [k, v] of Object.entries(o)) { if (!okPath(k) || typeof v !== 'string') throw new Error('更新包含有不允许的路径'); f[k] = Buffer.from(v, 'base64'); } for (const k of ['package.json', 'desktop/main.mjs', 'server/index.mjs', 'web/index.html']) if (!f[k]) throw new Error('更新包不完整：' + k); return f; }
export function writeTree(dir, files) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); for (const [k, v] of Object.entries(files)) { if (!okPath(k)) throw new Error('路径不允许'); const p = path.join(dir, k); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, v); } }
export const sign = (text, pem) => crypto.sign(null, Buffer.from(text), pem).toString('base64');
export const verify = (text, sig, pub) => { try { return crypto.verify(null, Buffer.from(text), pub, Buffer.from(sig, 'base64')); } catch { return false; } };
/** 校验清单：签名正确且字段合法才返回 */
export function readManifest(text, sig, pub) { if (typeof text !== 'string' || text.length > 20000 || !verify(text, String(sig || ''), pub)) return null; try { const m = JSON.parse(text); return m.app === 'brand-flow' && Number.isInteger(m.seq) && m.seq > 0 && /^[0-9a-f]{64}$/.test(m.sha) && Number.isInteger(m.chunks) && m.chunks > 0 && m.chunks < 200 && typeof m.version === 'string' ? m : null; } catch { return null; } }
/** 已装版本是否完好（每次启动都验） */
export function checkInstalled(dir, pub) { try { const m = readManifest(fs.readFileSync(path.join(dir, 'manifest.txt'), 'utf8'), fs.readFileSync(path.join(dir, 'manifest.sig'), 'utf8'), pub); return m && shaOf(readTree(path.join(dir, 'app'))) === m.sha ? m : null; } catch { return null; } }
