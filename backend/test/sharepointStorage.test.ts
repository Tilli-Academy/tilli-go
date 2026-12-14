import assert from 'node:assert/strict';
import { test } from 'node:test';
import axios, { type AxiosRequestConfig } from 'axios';

process.env.MICROSOFT_TENANT_ID = '00000000-0000-0000-0000-000000000001';
process.env.SHAREPOINT_CLIENT_ID = 'test-storage-app';
process.env.SHAREPOINT_CLIENT_SECRET = 'test-secret';
process.env.SHAREPOINT_DRIVE_ID = 'test-drive';
process.env.SHAREPOINT_FOLDER_ID = 'test-folder';

test('SharePoint stores immutable pointers and downloads without forwarding the bearer token', async (t) => {
  const graphCalls: AxiosRequestConfig[] = [];
  const auth = t.mock.method(axios, 'post', async () => ({ data: { access_token: 'test-token', expires_in: 3600 } }));
  t.mock.method(axios, 'request', async (options: AxiosRequestConfig) => {
    graphCalls.push(options);
    return options.method === 'PUT'
      ? { status: 201, data: { id: 'test-item' } }
      : { status: 302, headers: { location: 'https://example.sharepoint.com/download' } };
  });
  const download = t.mock.method(axios, 'get', async () => ({ data: Buffer.from('content') }));
  const { uploadToSharePoint, downloadFromSharePoint } = await import('../src/modules/changeRequests/sharepointStorage');

  const key = await uploadToSharePoint('CR-1-test.txt', Buffer.from('content'), 'text/plain');
  assert.equal(key, 'test-drive/test-item');
  assert.equal(await downloadFromSharePoint(key).then((data) => data.toString()), 'content');
  assert.equal(auth.mock.callCount(), 1);
  assert.equal(graphCalls[0]?.url, 'https://graph.microsoft.com/v1.0/drives/test-drive/items/test-folder:/CR-1-test.txt:/content');
  assert.equal(graphCalls[1]?.url, 'https://graph.microsoft.com/v1.0/drives/test-drive/items/test-item/content');
  assert.equal(graphCalls[1]?.maxRedirects, 0);
  assert.equal((download.mock.calls[0]?.arguments as unknown[])[0], 'https://example.sharepoint.com/download');
  assert.equal(((download.mock.calls[0]?.arguments as unknown[])[1] as AxiosRequestConfig).headers, undefined);
});
