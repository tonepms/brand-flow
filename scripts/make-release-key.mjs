// 生成发布签名密钥（只需一次）。私钥在数据目录 0600，公钥写进 seed 随应用分发
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';
const dir = process.env.BF_DATA || path.join(os.homedir(), '.brand-flow'), k = path.join(dir, 'release-key.pem'), p = new URL('../seed/release-pub.pem', import.meta.url);
if (fs.existsSync(k)) { console.log('已有发布密钥，不重复生成'); fs.writeFileSync(p, crypto.createPublicKey(fs.readFileSync(k, 'utf8')).export({ type: 'spki', format: 'pem' })); }
else { const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519'); fs.writeFileSync(k, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' }); fs.writeFileSync(p, publicKey.export({ type: 'spki', format: 'pem' })); console.log('已生成', k); }
