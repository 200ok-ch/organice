import { test, expect } from '../../fixtures.js';

// sample.org, "Links to emails": on Apple platforms, links of Emacs mail
// clients, which point to an email by its Message-ID, open Apple Mail.
test.describe('Links to emails', () => {
  const links = {
    mu4e: 'mu4e:msgid:tutorial@organice.200ok.ch',
    notmuch: 'notmuch:id:tutorial@organice.200ok.ch',
    Gnus: 'gnus:nnimap+work:INBOX#tutorial@organice.200ok.ch',
  };

  test('opens links of mu4e, notmuch and Gnus in Apple Mail on Apple platforms only', async ({
    page,
    sample,
  }) => {
    const header = await sample.select('Links to emails');
    const apple = await page.evaluate(() => /Macintosh|iPhone|iPad/.test(navigator.userAgent));

    for (const [client, original] of Object.entries(links)) {
      const link = header.getByRole('link', { name: `An email linked from ${client}` });
      if (apple) {
        await expect(link).toHaveAttribute('href', 'message://%3Ctutorial@organice.200ok.ch%3E');
        // A new tab would stay empty when Mail opens.
        await expect(link).not.toHaveAttribute('target');
      } else {
        // Other platforms have no app for the Message-ID; the link stays.
        await expect(link).toHaveAttribute('href', original);
      }
    }
  });
});
