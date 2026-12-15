import { test, expect } from '@playwright/test';

/** Fills both inputs and clicks an operation button. */
async function calc(page, a, op, b) {
  await page.getByLabel('First number').fill(a);
  await page.getByLabel('Second number').fill(b);
  await page.getByRole('button', { name: op, exact: true }).click();
}

const result = (page) => page.getByTestId('result');
const alert = (page) => page.getByRole('alert');

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'add', exact: true })).toBeVisible();
});

test.describe('arithmetic through the real API', () => {
  for (const [op, a, b, expected] of [
    ['add', '6', '3', '9'],
    ['subtract', '2', '5', '-3'],
    ['multiply', '6', '3', '18'],
    ['divide', '6', '3', '2'],
    ['add', '0.1', '0.2', '0.3'],
    ['divide', '1', '3', '0.3333333333333333'],
    ['multiply', '-5', '0', '0'],
    ['multiply', '1e300', '1e5', '1e+305'],
  ]) {
    test(`${a} ${op} ${b} = ${expected}`, async ({ page }) => {
      await calc(page, a, op, b);
      await expect(result(page)).toHaveText(expected);
      await expect(alert(page)).toHaveCount(0);
    });
  }

  test('shows the four operations loaded from the API, with symbols', async ({ page }) => {
    for (const [name, symbol] of [['add', '+'], ['subtract', '−'], ['multiply', '×'], ['divide', '÷']]) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveText(symbol);
    }
  });
});

test.describe('errors from the API are shown in plain language', () => {
  test('division by zero, with a support reference', async ({ page }) => {
    await calc(page, '7', 'divide', '0');
    await expect(alert(page)).toContainText('can’t divide by zero');
    await expect(alert(page)).toContainText(/Reference: [\w-]+/);
    await expect(result(page)).toHaveCount(0);
  });

  test('overflow', async ({ page }) => {
    await calc(page, '1e308', 'multiply', '10');
    await expect(alert(page)).toContainText('too large to represent');
  });

  test('underflow', async ({ page }) => {
    await calc(page, '1e-200', 'multiply', '1e-200');
    await expect(alert(page)).toContainText('too close to zero');
  });

  test('precision-loss warning keeps the result visible', async ({ page }) => {
    await calc(page, '9007199254740991', 'add', '2');
    await expect(result(page)).toHaveText('9007199254740992');
    await expect(page.getByText('may be rounded')).toBeVisible();
  });

  test('a new calculation replaces a previous error', async ({ page }) => {
    await calc(page, '1', 'divide', '0');
    await expect(alert(page)).toBeVisible();
    await calc(page, '1', 'divide', '4');
    await expect(result(page)).toHaveText('0.25');
    await expect(alert(page)).toHaveCount(0);
  });
});

test.describe('client-side validation', () => {
  test('invalid input is flagged and never sent to the API', async ({ page }) => {
    const apiCalls = [];
    page.on('request', (r) => r.method() === 'POST' && apiCalls.push(r.url()));
    await calc(page, '1,5', 'add', '');
    await expect(page.getByText('Use a dot as the decimal separator')).toBeVisible();
    await expect(page.getByText('Enter a number.')).toBeVisible();
    await expect(page.getByLabel('First number')).toHaveAttribute('aria-invalid', 'true');
    expect(apiCalls).toEqual([]);
  });

  test('too-large input is caught before sending', async ({ page }) => {
    await calc(page, '1e309', 'add', '1');
    await expect(page.getByText('Number is too large')).toBeVisible();
  });

  test('the field error clears when the user edits the field', async ({ page }) => {
    await calc(page, 'abc', 'add', '1');
    await expect(page.getByText('Not a valid number.')).toBeVisible();
    await page.getByLabel('First number').fill('2');
    await expect(page.getByText('Not a valid number.')).toHaveCount(0);
  });

  test('surrounding spaces are tolerated', async ({ page }) => {
    await calc(page, '  4 ', 'multiply', ' 2  ');
    await expect(result(page)).toHaveText('8');
  });
});

test.describe('resilience (network faults injected in the browser)', () => {
  test('API unreachable → friendly network error, buttons usable again', async ({ page }) => {
    await page.route('**/api/v1/add', (route) => route.abort('connectionrefused'));
    await calc(page, '1', 'add', '2');
    await expect(alert(page)).toContainText('Can’t reach the calculator service');
    await expect(page.getByRole('button', { name: 'add', exact: true })).toBeEnabled();
  });

  test('proxy error page (HTML 502) → friendly message, not raw HTML', async ({ page }) => {
    await page.route('**/api/v1/add', (route) =>
      route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>502 Bad Gateway</h1>' }),
    );
    await calc(page, '1', 'add', '2');
    await expect(alert(page)).toContainText('Unexpected response from the server (HTTP 502)');
  });

  test('slow API → "Calculating…" and buttons disabled (no double submit)', async ({ page }) => {
    let calls = 0;
    await page.route('**/api/v1/multiply', async (route) => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 800));
      await route.continue();
    });
    await calc(page, '3', 'multiply', '4');
    await expect(page.getByText('Calculating…')).toBeVisible();
    await expect(page.getByRole('button', { name: 'multiply', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'multiply', exact: true }).click({ force: true });
    await expect(result(page)).toHaveText('12');
    expect(calls).toBe(1);
  });

  test('operations fail to load → error with a working Retry', async ({ page }) => {
    let fail = true;
    await page.route('**/api/v1/operations', (route) => (fail ? route.abort() : route.continue()));
    await page.goto('/');
    await expect(alert(page)).toContainText('Can’t reach the calculator service');
    fail = false;
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('button', { name: 'add', exact: true })).toBeVisible();
  });
});

test.describe('accessibility & security', () => {
  test('fully usable with the keyboard', async ({ page }) => {
    await page.getByLabel('First number').focus();
    await page.keyboard.type('9');
    await page.keyboard.press('Tab');
    await page.keyboard.type('3');
    await page.keyboard.press('Tab'); // → add
    await page.keyboard.press('Tab'); // → subtract
    await page.keyboard.press('Enter');
    await expect(result(page)).toHaveText('6');
  });

  test('page is served with security headers', async ({ page }) => {
    const response = await page.goto('/');
    const headers = response.headers();
    expect(headers['content-security-policy']).toContain("default-src 'self'");
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-content-type-options']).toBe('nosniff');
  });

  test('no console errors while using the app', async ({ page }) => {
    const errors = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await calc(page, '2', 'add', '2');
    await expect(result(page)).toHaveText('4');
    expect(errors).toEqual([]);
  });
});
