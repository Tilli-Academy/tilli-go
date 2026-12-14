import { randomUUID } from 'node:crypto';
import axios from 'axios';
import config from '../config';
import logger from '../config/logger';

let cachedToken: { token: string; expiresAt: number } | undefined;
let pendingToken: Promise<string> | undefined;

function getAppToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now()) return Promise.resolve(cachedToken.token);

  const { tenantId, clientId, clientSecret } = config.microsoft;
  if (!tenantId || !clientId || !clientSecret) {
    return Promise.reject(new Error('Microsoft Graph mail credentials are missing'));
  }

  pendingToken ??= axios.post<{ access_token: string; expires_in: number }>(
    `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
    new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      scope: 'https://graph.microsoft.com/.default',
      grant_type: 'client_credentials',
    }),
    { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10_000, maxRedirects: 0 },
  ).then(({ data }) => {
    if (!data.access_token || !Number.isFinite(data.expires_in) || data.expires_in <= 0) {
      throw new Error('Invalid Microsoft Graph mail token response');
    }
    cachedToken = { token: data.access_token, expiresAt: Date.now() + data.expires_in * 900 };
    return data.access_token;
  }).finally(() => { pendingToken = undefined; });
  return pendingToken;
}

export async function sendEmailViaGraph(
  to: string,
  subject: string,
  htmlBody: string,
  replyTo?: string,
): Promise<string> {
  const { mailFrom } = config.microsoft;
  if (!mailFrom) throw new Error('MICROSOFT_MAIL_FROM is required for Graph email');

  const requestId = randomUUID();
  const send = (token: string) => axios.post(
    `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailFrom)}/sendMail`,
    {
      message: {
        subject,
        body: { contentType: 'HTML', content: htmlBody },
        toRecipients: [{ emailAddress: { address: to } }],
        ...(replyTo ? { replyTo: [{ emailAddress: { address: replyTo } }] } : {}),
      },
      saveToSentItems: true,
    },
    {
      headers: { Authorization: `Bearer ${token}`, 'client-request-id': requestId },
      timeout: 30_000,
      maxRedirects: 0,
    },
  );

  try {
    const token = await getAppToken();
    try {
      await send(token);
    } catch (error) {
      // Only a rejected authentication request can be immediately sent again.
      if (!axios.isAxiosError(error) || error.response?.status !== 401) throw error;
      if (cachedToken?.token === token) cachedToken = undefined;
      await send(await getAppToken());
    }
  } catch (error) {
    // Axios errors carry request headers and bodies, including credentials. Keep only
    // the status for worker retries and operational logs.
    const status = axios.isAxiosError(error) ? error.response?.status : undefined;
    logger.warn({ requestId, status }, 'Microsoft Graph mail request failed');
    throw new Error(status ? `Microsoft Graph mail request failed (HTTP ${status})` : 'Microsoft Graph mail request failed');
  }

  logger.info({ requestId }, 'Microsoft Graph accepted email');
  return `graph-${requestId}`;
}
