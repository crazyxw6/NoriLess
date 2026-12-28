/**
 * Zero-friction local WebCrypto (AES-GCM 256) vault for API keys.
 *
 * - Generates a NON-EXTRACTABLE AES-GCM key stored in IndexedDB (`noriless-vault`).
 * - Encrypts provider API keys before writing them to `localStorage`, so `localStorage`
 *   never contains plaintext `sk-...` secrets.
 * - Seamlessly migrates existing plaintext keys on first load with zero user prompts.
 * - Gracefully degrades if WebCrypto or IndexedDB is unavailable in a restricted context.
 */

const DB_NAME = 'noriless-vault';
const STORE_NAME = 'keys';
const KEY_ID = 'master-aes-gcm';
const ENC_PREFIX = 'nlenc:v1:';

let cachedKeyPromise: Promise<CryptoKey | null> | null = null;
const memoryCipherCache = new Map<string, string>(); // plaintext -> encrypted blob
const memoryPlainCache = new Map<string, string>(); // encrypted blob -> plaintext

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function isVaultSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.crypto?.subtle?.generateKey === 'function' &&
    typeof window.indexedDB !== 'undefined'
  );
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

async function getOrCreateMasterKey(): Promise<CryptoKey | null> {
  if (!isVaultSupported()) return null;
  if (cachedKeyPromise) return cachedKeyPromise;

  cachedKeyPromise = (async () => {
    try {
      const db = await openVaultDb();
      const existing = await new Promise<CryptoKey | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(KEY_ID);
        req.onsuccess = () => resolve(req.result as CryptoKey | undefined);
        req.onerror = () => reject(req.error);
      });

      if (existing) {
        db.close();
        return existing;
      }

      const newKey = await window.crypto.subtle.generateKey(
        { name: 'AES-GCM', length: 256 },
        false, // non-extractable: JS can never read the raw key bytes!
        ['encrypt', 'decrypt'],
      );

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const req = tx.objectStore(STORE_NAME).put(newKey, KEY_ID);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
      db.close();
      return newKey;
    } catch {
      return null;
    }
  })();

  return cachedKeyPromise;
}

export function isEncryptedSecret(value: string): boolean {
  return typeof value === 'string' && value.startsWith(ENC_PREFIX);
}

/**
 * Encrypts a plaintext API key for storage. Falls back to plaintext only if WebCrypto/IDB
 * is completely blocked so users never lose configured keys.
 */
export async function encryptSecret(plain: string): Promise<string> {
  if (!plain || isEncryptedSecret(plain)) return plain;
  const cached = memoryCipherCache.get(plain);
  if (cached) return cached;

  const key = await getOrCreateMasterKey();
  if (!key) return plain;

  try {
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(plain);
    const cipherBuf = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      encoded,
    );
    const payload = new Uint8Array(iv.length + cipherBuf.byteLength);
    payload.set(iv, 0);
    payload.set(new Uint8Array(cipherBuf), iv.length);
    const token = `${ENC_PREFIX}${bytesToBase64(payload)}`;
    memoryCipherCache.set(plain, token);
    memoryPlainCache.set(token, plain);
    return token;
  } catch {
    return plain;
  }
}

/**
 * Decrypts a stored API key token back to plaintext in memory only.
 * Passes through plaintext strings cleanly (for automatic migration of legacy data).
 */
export async function decryptSecret(stored: string): Promise<string> {
  if (!stored || !isEncryptedSecret(stored)) return stored;
  const cached = memoryPlainCache.get(stored);
  if (cached !== undefined) return cached;

  const key = await getOrCreateMasterKey();
  if (!key) return '';

  try {
    const raw = base64ToBytes(stored.slice(ENC_PREFIX.length));
    if (raw.length <= 12) return '';
    const iv = raw.slice(0, 12);
    const data = raw.slice(12);
    const plainBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      data,
    );
    const plain = new TextDecoder().decode(plainBuf);
    memoryPlainCache.set(stored, plain);
    memoryCipherCache.set(plain, stored);
    return plain;
  } catch {
    return '';
  }
}

export function getCachedCiphertext(plain: string): string | null {
  if (!plain) return '';
  if (isEncryptedSecret(plain)) return plain;
  return memoryCipherCache.get(plain) ?? null;
}

export async function isVaultActive(): Promise<boolean> {
  const key = await getOrCreateMasterKey();
  return Boolean(key);
}
