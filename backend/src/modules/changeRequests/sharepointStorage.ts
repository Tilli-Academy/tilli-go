import axios, { type AxiosRequestConfig } from 'axios';
import { AppError } from '../../utils/errors';
import logger from '../../config/logger';

const graph = 'https://graph.microsoft.com/v1.0';
const maxBytes = 10 * 1024 * 1024;
const tenantId = process.env.MICROSOFT_TENANT_ID?.trim();
const clientId = process.env.SHAREPOINT_CLIENT_ID?.trim();
const clientSecret = process.env.SHAREPOINT_CLIENT_SECRET;
const driveId = process.env.SHAREPOINT_DRIVE_ID?.trim();
const folderId = process.env.SHAREPOINT_FOLDER_ID?.trim();

export function checkSharePointConfig(forUploads: boolean): void {
  if (!tenantId || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(tenantId) || !clientId || !clientSecret || (forUploads && (!driveId || !folderId))) {
    throw new AppError('SharePoint attachment storage is not configured', 503);
  }
}

let tokenCache: { value: string; expiresAt: number } | undefined;
let pendingToken: Promise<string> | undefined;

function appToken(): Promise<string> {
  if (tokenCache && tokenCache.expiresAt > Date.now()) return Promise.resolve(tokenCache.value);
  pendingToken ??= axios.post<{ access_token: string; expires_in: number }>(
    `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`,
    new URLSearchParams({
      client_id: clientId!,
      client_secret: clientSecret!,
      grant_type: 'client_credentials',
      scope: 'https://graph.microsoft.com/.default',
    }),
    { timeout: 10_000, maxRedirects: 0 },
  ).then(({ data }) => {
    if (!data.access_token || !Number.isFinite(data.expires_in) || data.expires_in <= 0) {
      throw new Error('Invalid Microsoft token response');
    }
    tokenCache = { value: data.access_token, expiresAt: Date.now() + data.expires_in * 900 };
    return data.access_token;
  }).finally(() => { pendingToken = undefined; });
  return pendingToken;
}

async function graphRequest<T>(resource: string, config: AxiosRequestConfig = {}) {
  const request = (token: string) => axios.request<T>({
    timeout: 30_000,
    ...config,
    url: `${graph}${resource}`,
    maxRedirects: 0,
    headers: { ...config.headers, Authorization: `Bearer ${token}` },
  });

  const token = await appToken();
  try {
    return await request(token);
  } catch (error) {
    if (!axios.isAxiosError(error) || error.response?.status !== 401) throw error;
    if (tokenCache?.value === token) tokenCache = undefined;
    return request(await appToken());
  }
}

function upstreamFailure(error: unknown, operation: string): AppError {
  const status = axios.isAxiosError(error) ? error.response?.status : undefined;
  logger.warn({ operation, status }, 'SharePoint attachment operation failed');
  if (status === 404 && operation === 'download') return new AppError('Attachment file not found', 404);
  return new AppError('SharePoint attachment storage is temporarily unavailable', 503);
}

function driveItemPath(key: string): string {
  const [drive, item, extra] = key.split('/');
  if (!drive || !item || extra !== undefined) throw new AppError('Invalid attachment storage key', 500);
  return `/drives/${encodeURIComponent(drive)}/items/${encodeURIComponent(item)}`;
}

export async function uploadToSharePoint(name: string, data: Buffer, contentType: string): Promise<string> {
  checkSharePointConfig(true);
  const folder = driveItemPath(`${driveId}/${folderId}`);
  try {
    const response = await graphRequest<{ id: string }>(`${folder}:/${encodeURIComponent(name)}:/content`, {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      data,
      maxBodyLength: maxBytes,
    });
    if (!response.data.id) throw new Error('Missing SharePoint item ID');
    return `${driveId}/${response.data.id}`;
  } catch (error) {
    throw upstreamFailure(error, 'upload');
  }
}

export async function downloadFromSharePoint(key: string): Promise<Buffer> {
  checkSharePointConfig(false);
  const item = driveItemPath(key);
  try {
    const response = await graphRequest<Buffer>(`${item}/content`, {
      responseType: 'arraybuffer',
      maxContentLength: maxBytes,
      validateStatus: (status) => status === 200 || status === 302,
    });
    if (response.status === 200) return Buffer.from(response.data);

    const url = new URL(String(response.headers.location));
    const isMicrosoft = /(^|\.)(sharepoint\.com|1drv\.com)$/i.test(url.hostname);
    if (url.protocol !== 'https:' || !isMicrosoft || url.username || url.password || url.port) {
      throw new Error('Unexpected SharePoint download host');
    }
    // Graph returns a short-lived download URL. Never send the Graph bearer token to it.
    const download = await axios.get<Buffer>(url.href, {
      responseType: 'arraybuffer',
      timeout: 30_000,
      maxContentLength: maxBytes,
      maxRedirects: 0,
    });
    return Buffer.from(download.data);
  } catch (error) {
    throw upstreamFailure(error, 'download');
  }
}

export async function removeFromSharePoint(key: string): Promise<void> {
  checkSharePointConfig(false);
  const item = driveItemPath(key);
  try {
    await graphRequest(item, { method: 'DELETE', validateStatus: (status) => status === 204 || status === 404 });
  } catch (error) {
    throw upstreamFailure(error, 'delete');
  }
}
