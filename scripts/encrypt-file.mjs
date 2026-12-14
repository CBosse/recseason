import { readFile, writeFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { encryptFile, maxFileBytes } from './file-encryption.mjs';
import { requireBackupPassphrase } from './backup-encryption.mjs';

// Usage: node scripts/encrypt-file.mjs <file>
// Writes <file>.encrypted.json next to it. The plaintext file is left in place so the
// operator can confirm the encrypted copy first, then delete the plaintext themselves.
const passphrase = requireBackupPassphrase(process.env.RECSEASON_BACKUP_PASSPHRASE);
const path = process.argv[2];
if (!path || process.argv.length > 3) throw new Error('Usage: node scripts/encrypt-file.mjs <file>');
const info = await stat(path);
if (!info.isFile() || info.size > maxFileBytes) throw new Error('Pass one regular file of at most 32 MiB.');
const contents = await readFile(path);
try {
  const encrypted = await encryptFile(contents, passphrase, basename(path));
  await writeFile(`${path}.encrypted.json`, JSON.stringify(encrypted), { flag: 'wx', mode: 0o600 });
  console.log(`Saved ${path}.encrypted.json. Check it with scripts/decrypt-file-check.mjs, then delete the plaintext file.`);
} finally { contents.fill(0); }
