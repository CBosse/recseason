import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { decryptFile } from './file-encryption.mjs';
import { requireBackupPassphrase } from './backup-encryption.mjs';

// Usage: node scripts/decrypt-file-check.mjs <file.encrypted.json> [<original-file>]
// Decrypts in memory only and prints the size and SHA-256. With the original file it
// confirms they match. Nothing decrypted is written to disk.
const passphrase = requireBackupPassphrase(process.env.RECSEASON_BACKUP_PASSPHRASE);
const [encryptedPath, originalPath] = process.argv.slice(2);
if (!encryptedPath || process.argv.length > 4) throw new Error('Usage: node scripts/decrypt-file-check.mjs <file.encrypted.json> [<original-file>]');
const raw = await readFile(encryptedPath, 'utf8');
if (raw.length > 48 * 1024 * 1024) throw new Error('Encrypted file is too large.');
const plaintext = await decryptFile(JSON.parse(raw), passphrase);
const digest = createHash('sha256').update(plaintext).digest('hex');
console.log(`Decrypted ${plaintext.length} bytes, SHA-256 ${digest}.`);
if (originalPath) {
  const original = await readFile(originalPath);
  const matches = original.equals(plaintext);
  original.fill(0);
  console.log(matches ? 'Matches the original file.' : 'Does NOT match the original file.');
  if (!matches) process.exitCode = 1;
}
plaintext.fill(0);
