import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

// The SQLite copy may also contain saved WebP rotations. Hash it in chunks
// instead of allocating a buffer the size of the whole backup.
export async function fileSha256(file: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
