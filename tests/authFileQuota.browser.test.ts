import { expect, test } from 'bun:test';

const origin = process.env.SYSTEM_TEST_ORIGIN;
const playwright = process.env.SYSTEM_TEST_PLAYWRIGHT;

test.skipIf(!origin || !playwright)(
  'credential cards display Claude snapshots and reset Codex quota with the selected credit',
  async () => {
    const { chromium } = await import(playwright!);
    const browser = await chromium.launch({ channel: 'chrome' });
    try {
      const page = await browser.newPage({ locale: 'en-US', reducedMotion: 'reduce' });
      const credentials = [
        { name: 'codex-fixture.json', type: 'codex', auth_index: '7' },
        {
          name: 'claude-fixture.json',
          type: 'claude',
          auth_index: '8',
          setup_token: true,
          quota: {
            observed_at: new Date().toISOString(),
            signals: {
              'Anthropic-Ratelimit-Unified-5h-Utilization': '0.44',
              'Anthropic-Ratelimit-Unified-5h-Reset': String(Math.floor(Date.now() / 1000) + 7200),
            },
          },
        },
      ];
      const credits = ['first-credit', 'second-credit'].map((id, index) => ({
        id,
        status: 'available',
        reset_type: 'codex_rate_limits',
        expires_at: `2099-01-0${index + 1}T00:00:00Z`,
      }));
      let redeemedCredit: string | null = null;
      let clearedAuthIndex: string | undefined;

      await page.route(
        '**/v8/management/**',
        async (route: {
          request(): {
            url(): string;
            postDataJSON(): { url: string; data: string; auth_index?: string };
          };
          fulfill(reply: object): Promise<void>;
        }) => {
          const request = route.request();
          const path = new URL(request.url()).pathname.replace('/v8/management', '');
          if (path === '/credentials') return route.fulfill({ json: { files: credentials } });
          if (path === '/routing/cooldown/reset') {
            clearedAuthIndex = request.postDataJSON().auth_index;
            return route.fulfill({ json: { status: 'ok', auth_index: '7', models: [] } });
          }
          if (path === '/requests/api-call') {
            const input = request.postDataJSON();
            let body: object = {};
            if (input.url.endsWith('/usage')) {
              body = {
                rate_limit: { primary_window: { used_percent: 25, limit_window_seconds: 18000 } },
              };
            } else if (input.url.endsWith('/rate-limit-reset-credits')) {
              const available = credits.filter(({ id }) => id !== redeemedCredit);
              body = { available_count: available.length, credits: available };
            } else if (input.url.endsWith('/consume')) {
              redeemedCredit = (JSON.parse(input.data) as { credit_id: string }).credit_id;
              body = { code: 'reset' };
            }
            return route.fulfill({ json: { status_code: 200, body } });
          }
          return route.fulfill({ json: {} });
        }
      );

      await page.goto(`${origin}/#/auth-files`);
      await page.locator('input[type=password]').fill('fixture-only');
      await page.getByRole('button', { name: 'Login', exact: true }).click();

      const claude = page.locator('article').filter({ hasText: 'claude-fixture' });
      await claude.getByText('5-hour limit').waitFor();
      expect(await claude.getByRole('button', { name: 'Refresh quota' }).count()).toBe(0);
      await claude.getByRole('button', { name: 'Cool down', exact: true }).waitFor();

      const codex = page.locator('article').filter({ hasText: 'codex-fixture' });
      await codex.getByRole('button', { name: 'Refresh quota' }).click();
      await codex.getByRole('button', { name: 'Reset quota', exact: true }).click();
      const picker = page.getByRole('dialog', { name: 'Reset Codex quota' });
      await picker.getByRole('radio', { name: /Reset 2/ }).check();
      const cooldownReset = page.waitForResponse('**/routing/cooldown/reset');
      await picker.getByRole('button', { name: 'Reset quota', exact: true }).click();
      await cooldownReset;
      expect(redeemedCredit).toBe('second-credit');
      expect(clearedAuthIndex).toBe('7');
      await picker.waitFor({ state: 'hidden' });
    } finally {
      await browser.close();
    }
  },
  45_000
);
