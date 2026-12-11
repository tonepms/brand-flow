// 密钥只存服务端：AES-256-GCM，主密钥在数据目录 0600，接口永不回传明文
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
export function makeVault(dir) {
  const f = path.join(dir, 'master.key'); if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32), { mode: 0o600 }); const key = fs.readFileSync(f);
  return { seal: (s) => { if (!s) return ''; const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv), b = Buffer.concat([c.update(String(s), 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]).toString('base64'); },
    open: (s) => { if (!s) return ''; const b = Buffer.from(s, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); } };
}
