import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm'; // 使用 AES-256-GCM 算法
const IV_LENGTH = 12; // 初始化向量长度
const AUTH_TAG_LENGTH = 16; // 认证标签长度
const KEY_LENGTH = 32; // 密钥长度
const VERSION = 'v1'; // 版本号

export function decodeCredentialsKey(base64Key: string): Buffer {
  // 解码凭证密钥
  const key = Buffer.from(base64Key, 'base64');
  if (key.length !== KEY_LENGTH) {
    throw new Error('CREDENTIALS_ENCRYPTION_KEY 必须是 32 字节的 Base64');
  }
  return key;
}

export function makeKeyHint(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (trimmed.length < 4) {
    throw new Error('API Key 太短，无法生成掩码');
  }
  return trimmed.slice(-4);
}

//加密函数
export function encryptApiKey(plainApiKey: string, key: Buffer): string {
  const iv = randomBytes(IV_LENGTH); //每次加密都生成新的随机 iv。同一把 DeepSeek Key 存两次，密文也不同。这样别人不能靠“密文相同”判断两个空间用了同一把 Key。
  const cipher = createCipheriv(ALGORITHM, key, iv); //创建加密器
  const encrypted = Buffer.concat([cipher.update(plainApiKey, 'utf8'), cipher.final()]); //把明文变成密文字节
  const authTag = cipher.getAuthTag(); //GCM 的校验值。密文被改过，解密会失败。

  return [
    VERSION,
    iv.toString('base64'),
    authTag.toString('base64'),
    encrypted.toString('base64'),
  ].join(':');
}

//解密函数
export function decryptApiKey(packed: string, key: Buffer): string {
  const parts = packed.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('密文格式无效');
  }

  const iv = Buffer.from(parts[1], 'base64');
  const authTag = Buffer.from(parts[2], 'base64');
  const encrypted = Buffer.from(parts[3], 'base64');

  if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
    throw new Error('密文格式无效');
  }

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}
