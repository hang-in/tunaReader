import { createWriteStream, createReadStream, unlinkSync, mkdirSync } from 'node:fs';
import { rm, unlink, readdir, rmdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { env } from '../env.js';
import { nanoid } from 'nanoid';

const PDF_MAGIC = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]);

export class DocumentStorageError extends Error {
  constructor(
    message: string,
    public readonly code: 'INVALID_PDF' | 'TOO_LARGE' | 'FS_ERROR',
  ) {
    super(message);
  }
}

export function computeDocPath(userId: string, docId: string): string {
  return resolve(join(env.DATA_DIR, 'pdfs', userId, docId, 'original.pdf'));
}

export function computeTmpPath(userId: string): string {
  return resolve(join(env.DATA_DIR, 'tmp', userId, `${nanoid(21)}.pdf`));
}

export async function saveUploadedFile(
  userId: string,
  source: AsyncIterable<Uint8Array>,
  maxBytes: number,
): Promise<{ docId: string; byteSize: number; sha256: string; storedPath: string }> {
  const tmpPath = computeTmpPath(userId);
  mkdirSync(resolve(join(env.DATA_DIR, 'tmp', userId)), { recursive: true });

  const hash = createHash('sha256');
  let byteSize = 0;
  let pdfChecked = false;
  let headerBuf = Buffer.alloc(0);

  const writeStream = createWriteStream(tmpPath);

  try {
    await pipeline(
      (async function* () {
        for await (const chunk of source) {
          const buf = Buffer.from(chunk);
          byteSize += buf.length;

          if (!pdfChecked) {
            headerBuf = Buffer.concat([headerBuf, buf]);
            if (headerBuf.length >= 5) {
              if (!headerBuf.subarray(0, 5).equals(PDF_MAGIC)) {
                throw new DocumentStorageError('Not a PDF file', 'INVALID_PDF');
              }
              pdfChecked = true;
            }
          }

          if (byteSize > maxBytes) {
            throw new DocumentStorageError('File too large', 'TOO_LARGE');
          }

          hash.update(buf);
          yield buf;
        }
      })(),
      writeStream,
    );
  } catch (err) {
    try { unlinkSync(tmpPath); } catch { /* ignore */ }
    throw err;
  }

  if (!pdfChecked) {
    try { unlinkSync(tmpPath); } catch { /* ignore */ }
    throw new DocumentStorageError('Not a PDF file', 'INVALID_PDF');
  }

  const docId = nanoid(21);
  const storedPath = computeDocPath(userId, docId);
  const storedDir = resolve(join(env.DATA_DIR, 'pdfs', userId, docId));

  try {
    mkdirSync(storedDir, { recursive: true });
    await import('node:fs/promises').then((fs) => fs.rename(tmpPath, storedPath));
  } catch (err) {
    try { unlinkSync(tmpPath); } catch { /* ignore */ }
    throw new DocumentStorageError(`FS error: ${String(err)}`, 'FS_ERROR');
  }

  return { docId, byteSize, sha256: hash.digest('hex'), storedPath };
}

export function getReadStream(storedPath: string): NodeJS.ReadableStream {
  const safePath = resolve(storedPath);
  const dataDir = resolve(env.DATA_DIR);
  if (!safePath.startsWith(dataDir)) {
    throw new DocumentStorageError('Path traversal detected', 'FS_ERROR');
  }
  return createReadStream(safePath);
}

export async function removeDocumentDir(userId: string, docId: string): Promise<void> {
  const targetDir = resolve(join(env.DATA_DIR, 'pdfs', userId, docId));
  const dataRoot = resolve(env.DATA_DIR);
  if (!targetDir.startsWith(dataRoot + '/') && targetDir !== dataRoot) {
    throw new Error(`path traversal: ${targetDir}`);
  }
  await rm(targetDir, { recursive: true, force: true });
}

export async function removeStoredFile(absolutePath: string): Promise<void> {
  const dataRoot = resolve(env.DATA_DIR);
  const resolved = resolve(absolutePath);
  if (!resolved.startsWith(dataRoot + '/')) throw new Error(`path traversal: ${resolved}`);
  await unlink(resolved);
}

export async function removeDocumentDirIfEmpty(userId: string, docId: string): Promise<void> {
  const dir = resolve(join(env.DATA_DIR, 'pdfs', userId, docId));
  const dataRoot = resolve(env.DATA_DIR);
  if (!dir.startsWith(dataRoot + '/')) return;
  try {
    const entries = await readdir(dir);
    if (entries.length === 0) await rmdir(dir);
  } catch {
    // ENOENT or similar — ignore
  }
}
