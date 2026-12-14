import test from 'node:test';
import assert from 'node:assert/strict';
import { encryptFile, decryptFile } from '../scripts/file-encryption.mjs';

const passphrase = 'correct horse battery staple';

test('round-trips file contents without leaking plaintext', async () => {
  const contents = Buffer.from('{"users":[{"localId":"abc","passwordHash":"secret-hash"}]}');
  const encrypted = await encryptFile(Buffer.from(contents), passphrase, 'auth.json');
  assert.equal(encrypted.format, 'recseason-encrypted-file-v1');
  assert.ok(!JSON.stringify(encrypted).includes('secret-hash'));
  assert.deepEqual(await decryptFile(encrypted, passphrase), contents);
});

test('rejects a wrong passphrase', async () => {
  const encrypted = await encryptFile(Buffer.from('private'), passphrase, 'auth.json');
  await assert.rejects(decryptFile(encrypted, 'a different long passphrase'), /authentication failed/);
});

test('rejects tampered ciphertext and a renamed file', async () => {
  const encrypted = await encryptFile(Buffer.from('private data here'), passphrase, 'auth.json');
  const bytes = Buffer.from(encrypted.ciphertext, 'base64'); bytes[0] ^= 1;
  await assert.rejects(decryptFile({ ...encrypted, ciphertext: bytes.toString('base64') }, passphrase), /authentication failed/);
  await assert.rejects(decryptFile({ ...encrypted, name: 'other.json' }, passphrase), /authentication failed/);
});

test('refuses a weak passphrase and a Firestore backup payload', async () => {
  await assert.rejects(encryptFile(Buffer.from('x'), 'short'), /16 to 1024 bytes/);
  await assert.rejects(decryptFile({ format: 'recseason-encrypted-v1', algorithm: 'aes-256-gcm' }, passphrase), /Unsupported/);
});
