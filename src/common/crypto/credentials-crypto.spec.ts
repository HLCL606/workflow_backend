import {
  decodeCredentialsKey,
  decryptApiKey,
  encryptApiKey,
  makeKeyHint,
} from './credentials-crypto.js';

const key = decodeCredentialsKey(Buffer.alloc(32, 7).toString('base64'));

describe('credentials-crypto', () => {
  it('加密后再解密，能还原原文', () => {
    const packed = encryptApiKey('sk-test-deepseek-key', key);
    expect(packed.startsWith('v1:')).toBe(true);
    expect(packed).not.toContain('sk-test-deepseek-key');
    expect(decryptApiKey(packed, key)).toBe('sk-test-deepseek-key');
  });

  it('同一段原文加密两次，密文不同', () => {
    const first = encryptApiKey('sk-test-deepseek-key', key);
    const second = encryptApiKey('sk-test-deepseek-key', key);
    expect(first).not.toBe(second);
    expect(decryptApiKey(first, key)).toBe(decryptApiKey(second, key));
  });

  it('密文被改过后解密失败', () => {
    const packed = encryptApiKey('sk-test-deepseek-key', key);
    const tampered = `${packed.slice(0, -2)}aa`;
    expect(() => decryptApiKey(tampered, key)).toThrow();
  });

  it('主密钥不对时解密失败', () => {
    const packed = encryptApiKey('sk-test-deepseek-key', key);
    const otherKey = decodeCredentialsKey(Buffer.alloc(32, 9).toString('base64'));
    expect(() => decryptApiKey(packed, otherKey)).toThrow();
  });

  it('makeKeyHint 只保留末尾 4 位', () => {
    expect(makeKeyHint('  sk-abcd1234  ')).toBe('1234');
  });
});
