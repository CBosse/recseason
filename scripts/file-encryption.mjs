import { randomBytes, scrypt, createCipheriv, createDecipheriv } from 'node:crypto';
import { promisify } from 'node:util';
import { requireBackupPassphrase } from './backup-encryption.mjs';

// Encrypts any small private file (for example a Firebase Auth export) with the same
// AES-256-GCM + scrypt settings as Firestore backups, under its own format name so a
// file is never mistaken for a Firestore backup.
const derive = promisify(scrypt);
const format = 'recseason-encrypted-file-v1';
const algorithm = 'aes-256-gcm';
const aad = Buffer.from(`${format}:${algorithm}:scrypt-32768-8-1`);
export const maxFileBytes = 32 * 1024 * 1024;

const keyFor = (passphrase, salt) => derive(requireBackupPassphrase(passphrase), salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

function decode(value, size) {
  if (typeof value !== 'string' || value.length > maxFileBytes * 2 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new Error('Invalid encrypted file encoding.');
  const buffer = Buffer.from(value, 'base64');
  if (buffer.toString('base64') !== value || (size && buffer.length !== size) || buffer.length > maxFileBytes) throw new Error('Invalid encrypted file length.');
  return buffer;
}

export async function encryptFile(contents, passphrase, name = '') {
  if (!Buffer.isBuffer(contents)) throw new Error('File contents must be a Buffer.');
  if (contents.length > maxFileBytes) throw new Error('File exceeds the encrypted file size limit.');
  if (typeof name !== 'string' || name.length > 200) throw new Error('Invalid file name.');
  const salt = randomBytes(16), iv = randomBytes(12);
  const key = await keyFor(passphrase, salt);
  try {
    const cipher = createCipheriv(algorithm, key, iv); cipher.setAAD(Buffer.concat([aad, Buffer.from(`:${name}`)]));
    const ciphertext = Buffer.concat([cipher.update(contents), cipher.final()]);
    return { format, algorithm, name, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
  } finally { key.fill(0); }
}

export async function decryptFile(payload, passphrase) {
  if (payload?.format !== format || payload.algorithm !== algorithm || typeof payload.name !== 'string' || payload.name.length > 200) throw new Error('Unsupported encrypted file format.');
  const salt = decode(payload.salt, 16), iv = decode(payload.iv, 12), tag = decode(payload.tag, 16), ciphertext = decode(payload.ciphertext);
  const key = await keyFor(passphrase, salt);
  try {
    const decipher = createDecipheriv(algorithm, key, iv);
    decipher.setAAD(Buffer.concat([aad, Buffer.from(`:${payload.name}`)])); decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('File authentication failed. Check the passphrase and encrypted file.');
  } finally { key.fill(0); }
}
