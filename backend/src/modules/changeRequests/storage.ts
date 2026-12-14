import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../utils/errors';
import { checkSharePointConfig, downloadFromSharePoint, removeFromSharePoint, uploadToSharePoint } from './sharepointStorage';

const uploadDir = path.resolve(process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads'));
const uploadProvider = process.env.ATTACHMENT_STORAGE_PROVIDER || 'local';

if (uploadProvider !== 'local' && uploadProvider !== 'sharepoint') {
  throw new Error('ATTACHMENT_STORAGE_PROVIDER must be local or sharepoint');
}
if (uploadProvider === 'sharepoint') checkSharePointConfig(true);

export async function saveFile(crNumber: number, fileName: string, data: Buffer, contentType: string) {
  const safe = fileName.replace(/[^\w.\-]+/g, '_').slice(-120);
  const name = `CR-${crNumber}-${randomUUID()}-${safe}`;
  if (uploadProvider === 'sharepoint') {
    return { provider: uploadProvider, key: await uploadToSharePoint(name, data, contentType) };
  }

  const dir = `CR-${crNumber}`;
  const key = path.join(dir, name);
  await mkdir(path.join(uploadDir, dir), { recursive: true });
  await writeFile(localPath(key), data, { flag: 'wx', mode: 0o600 });
  return { provider: uploadProvider, key };
}

function localPath(key: string): string {
  const full = path.resolve(uploadDir, key);
  if (!full.startsWith(uploadDir + path.sep)) throw new AppError('Invalid attachment storage key', 500);
  return full;
}

export async function readStoredFile(provider: string, key: string): Promise<Buffer> {
  if (provider === 'sharepoint') return downloadFromSharePoint(key);
  if (provider !== 'local') throw new AppError('Unsupported attachment storage provider', 500);
  try {
    return await readFile(localPath(key));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new AppError('Attachment file not found', 404);
    throw error;
  }
}

export async function removeStoredFile(provider: string, key: string): Promise<void> {
  if (provider === 'sharepoint') return removeFromSharePoint(key);
  if (provider !== 'local') throw new AppError('Unsupported attachment storage provider', 500);
  await unlink(localPath(key));
}
