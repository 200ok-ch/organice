import { test, expect } from '../../fixtures.js';

const dragWithTouch = async (page, start, end) => {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ id: 1, x: start.x, y: start.y }],
    });

    for (let step = 1; step <= 4; step += 1) {
      const progress = step / 4;
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          {
            id: 1,
            x: start.x + (end.x - start.x) * progress,
            y: start.y + (end.y - start.y) * progress,
          },
        ],
      });
      await page.waitForTimeout(16);
    }

    await session.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
  } finally {
    await session.detach();
  }
};

// sample.org, "Automatic/Implicit links": web links, e-mail addresses and
// phone numbers become links although Emacs Org mode would not link them.
test.describe('Implicit links', () => {
  const phoneNumbers = [
    '123-456-7890',
    '(123) 456-7890',
    '123 456 7890',
    '123.456.7890',
    '+91 (123) 456-7890',
    '0783268674',
    '078 326 86 74',
    '041783268675',
    '0041783268674',
    '+41783268676',
    '+41783268677',
  ];

  test('renders web links, e-mail addresses and phone numbers as links', async ({ sample }) => {
    const header = await sample.select('Automatic/Implicit links');
    const link = (text) => header.getByRole('link', { name: text, exact: true });

    await expect(link('https://organice.200ok.ch')).toHaveAttribute(
      'href',
      'https://organice.200ok.ch'
    );
    await expect(link('www.200ok.ch')).toHaveAttribute('href', 'https://www.200ok.ch');
    await expect(link('info@200ok.ch')).toHaveAttribute('href', 'mailto:info@200ok.ch');

    for (const number of phoneNumbers) {
      await expect(link(number)).toHaveAttribute('href', `tel:${number}`);
    }
  });

  test('renders, toggles and resizes Org image links inline', async ({ page, sample }) => {
    const header = await sample.select('Automatic/Implicit links');
    const image = header.getByRole('img', { name: 'A sample inline image' });
    const resizeHandle = header.getByRole('button', {
      name: /^Resize image: A sample inline image;/,
    });
    const imageToggle = header.getByRole('button', {
      name: 'Show link text: A sample inline image',
    });

    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((element) => element.naturalWidth)).toBeGreaterThan(0);

    await image.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await image.hover();
    await expect(resizeHandle).toBeVisible();
    const initialWidth = await image.evaluate((element) => element.getBoundingClientRect().width);
    const handleBounds = await resizeHandle.boundingBox();
    const start = {
      x: handleBounds.x + handleBounds.width / 2,
      y: handleBounds.y + handleBounds.height / 2,
    };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 80, start.y + 80, { steps: 4 });
    await page.mouse.up();
    await expect
      .poll(() => image.evaluate((element) => element.getBoundingClientRect().width))
      .toBeGreaterThan(initialWidth);

    const enlargedHandleBounds = await resizeHandle.boundingBox();
    const enlargedHandleCenter = {
      x: enlargedHandleBounds.x + enlargedHandleBounds.width / 2,
      y: enlargedHandleBounds.y + enlargedHandleBounds.height / 2,
    };
    await page.mouse.move(enlargedHandleCenter.x, enlargedHandleCenter.y);
    await page.mouse.down();
    await page.mouse.move(enlargedHandleCenter.x - 80, enlargedHandleCenter.y - 80, {
      steps: 4,
    });
    await page.mouse.up();
    await expect
      .poll(() => image.evaluate((element) => element.getBoundingClientRect().width))
      .toBe(initialWidth);

    await imageToggle.click();
    const textToggle = header.getByRole('button', {
      name: 'Show image: A sample inline image',
    });
    await expect(textToggle).toHaveText('A sample inline image');
    await textToggle.press('Enter');
    await expect(image).toBeVisible();
  });
});

test.describe('Touch inline image resize', () => {
  test('resizes an inline image by dragging its corner grip', async ({
    browser,
    browserName,
    baseURL,
  }) => {
    test.skip(browserName !== 'chromium', 'Touch drag simulation uses Chromium CDP.');

    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();

    try {
      await page.goto(`${baseURL}/sample`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.App.app--modern');
      await page.locator('.title-line-text', { hasText: 'Automatic/Implicit links' }).click();

      const image = page.getByRole('img', { name: 'A sample inline image' });
      const resizeHandle = page.getByRole('button', {
        name: /^Resize image: A sample inline image;/,
      });

      await expect(image).toBeVisible();
      await image.scrollIntoViewIfNeeded();
      await image.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      await expect(resizeHandle).toBeVisible();

      const initialWidth = await image.evaluate((element) => element.getBoundingClientRect().width);
      const bounds = await resizeHandle.boundingBox();
      const start = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
      await dragWithTouch(page, start, { x: start.x - 60, y: start.y - 60 });

      await expect
        .poll(() => image.evaluate((element) => element.getBoundingClientRect().width))
        .toBeLessThan(initialWidth - 30);
    } finally {
      await context.close();
    }
  });
});
