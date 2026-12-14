import { test, expect } from '../fixtures/auth.fixture';

test('the home page shows the staff sign-in when Entra is configured', async ({ page }) => {
  await page.route('**/api/auth/microsoft/status', (route) =>
    route.fulfill({ json: { enabled: true, localEnabled: false } }),
  );
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Greenlight' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in with Microsoft' })).toHaveAttribute('href', /\/api\/auth\/microsoft$/);
  await expect(page.getByLabel('Password')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /sign up/i })).toHaveCount(0);
});

test('the home page explains when no sign-in provider is configured', async ({ page }) => {
  await page.route('**/api/auth/microsoft/status', (route) =>
    route.fulfill({ json: { enabled: false, localEnabled: false } }),
  );
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('Sign-in is unavailable');
});

test('the home page opens Change Requests for a signed-in user', async ({ authenticatedPage }) => {
  await authenticatedPage.goto('/');
  await expect(authenticatedPage).toHaveURL(/#\/change-requests$/);
});
