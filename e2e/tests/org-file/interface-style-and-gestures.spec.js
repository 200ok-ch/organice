import { test, expect } from '../../fixtures.js';
import { swipe } from '../../helpers/gestures.js';

test.describe('Interface style and optional header gestures', () => {
  test('Modern has no per-heading drawer and keeps editing actions in the editor', async ({
    page,
    sample,
  }) => {
    await expect(page.locator('.App.app--modern')).toBeVisible();
    await sample.expand('Actions');
    await sample.select('Editing headers');

    await expect(page.getByTestId('header-action-drawer')).toHaveCount(0);
    await expect(page.getByTestId('modern-edit-title')).toBeVisible();
    await expect(page.getByTestId('modern-edit-description')).toBeVisible();
    await expect(page.getByTestId('modern-edit-title')).toHaveClass(/fa-heading/);
    await expect(page.getByTestId('modern-edit-description')).toHaveClass(/fa-edit/);
    await expect(page.getByTestId('modern-move-up')).toBeVisible();
    await expect(page.getByTestId('modern-move-right')).toHaveAttribute(
      'title',
      'Move entire subtree right'
    );
    await expect(page.getByTestId('modern-move-left')).toHaveAttribute(
      'title',
      'Move entire subtree left'
    );
    await expect(page.getByTestId('modern-move-subtree-right')).toHaveCount(0);
    await expect(page.getByTestId('modern-move-subtree-left')).toHaveCount(0);
    const toolbarButtonTitles = await page
      .locator('.action-drawer-container--modern button')
      .evaluateAll((buttons) => buttons.map((button) => button.title));
    expect(toolbarButtonTitles.slice(0, 12)).toEqual([
      'Edit header title',
      'Edit header description',
      'Move entire subtree right',
      'Move entire subtree left',
      'Move header up',
      'Move header down',
      'Add header below',
      'Add nested header',
      'Narrow to subtree',
      'Show Search / Task List',
      'Show agenda',
      'Sync changes',
    ]);

    const modernControlColor = await page.evaluate(() => {
      const probe = document.createElement('span');
      document.body.appendChild(probe);
      probe.style.color = 'var(--base03)';
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    await expect(page.getByTestId('modern-move-up')).toHaveCSS(
      'background-color',
      'rgba(0, 0, 0, 0)'
    );
    await expect(page.getByTestId('modern-move-up')).toHaveCSS('color', modernControlColor);
    await expect(page.getByTestId('modern-move-up')).toHaveCSS('width', '40px');
    await expect(page.getByTestId('modern-move-up')).toHaveCSS('height', '40px');
    await expect(page.getByTestId('modern-move-up')).toHaveCSS('border-radius', '50%');
    await expect(page.getByTestId('modern-move-up')).toHaveCSS('flex-shrink', '0');
    await expect(page.getByTestId('modern-add-header')).toHaveCSS(
      'background-color',
      'rgba(0, 0, 0, 0)'
    );
    const modernToolbar = page.locator('.action-drawer-container--modern');
    await expect(modernToolbar).toHaveCSS('max-width', '528px');
    await expect(modernToolbar).toHaveCSS('justify-content', 'flex-start');
    await expect(page.locator('.action-drawer__movement-buttons')).toHaveCSS('display', 'contents');
    await expect(page.locator('.action-drawer__movement-buttons')).toHaveCSS(
      'border-right-width',
      '0px'
    );
    const toolbarCanScroll = await modernToolbar.evaluate(
      (toolbar) => toolbar.scrollWidth > toolbar.clientWidth
    );
    expect(toolbarCanScroll).toBe(true);
    const syncButton = page.getByTitle('Sync changes');
    const syncSpinner = syncButton.locator('.action-drawer__btn__sub-icon');
    await expect(syncButton).toHaveClass(/action-drawer__btn--sync/);
    const syncSpinnerColor = await page.evaluate(() => {
      const probe = document.createElement('span');
      document.body.appendChild(probe);
      probe.style.color = 'var(--base3)';
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    const syncSpinnerAlignment = await syncSpinner.evaluate((spinner) => {
      const button = spinner.closest('button');
      const buttonRect = button.getBoundingClientRect();
      const spinnerRect = spinner.getBoundingClientRect();
      return {
        horizontalOffset: Math.abs(
          buttonRect.left + buttonRect.width / 2 - (spinnerRect.left + spinnerRect.width / 2)
        ),
        verticalOffset: Math.abs(
          buttonRect.top + buttonRect.height / 2 - (spinnerRect.top + spinnerRect.height / 2)
        ),
        spinnerFontSize: parseFloat(getComputedStyle(spinner).fontSize),
        buttonFontSize: parseFloat(getComputedStyle(button).fontSize),
        color: getComputedStyle(spinner).color,
      };
    });
    expect(syncSpinnerAlignment.horizontalOffset).toBeLessThan(2);
    expect(syncSpinnerAlignment.verticalOffset).toBeLessThan(2);
    expect(syncSpinnerAlignment.spinnerFontSize).toBeLessThan(
      syncSpinnerAlignment.buttonFontSize * 0.6
    );
    expect(syncSpinnerAlignment.color).toBe(syncSpinnerColor);
    await syncSpinner.evaluate((spinner) => spinner.classList.add('fa-spin'));
    await expect(syncSpinner).toHaveCSS('animation-name', 'fa-spin');
    await syncSpinner.evaluate((spinner) => spinner.classList.remove('fa-spin'));

    const captureToggle = page.getByTestId('capture-main-button');
    await expect(captureToggle).toHaveClass(/fa-inbox/);
    await captureToggle.click();
    await expect(modernToolbar).toHaveClass(/action-drawer-container--modern--capture-open/);
    await expect(modernToolbar).toHaveCSS('justify-content', 'flex-start');
    await expect(captureToggle).toHaveClass(/fa-times/);
    await captureToggle.click();
    await expect(modernToolbar).not.toHaveClass(/action-drawer-container--modern--capture-open/);

    await page.getByTestId('modern-edit-title').click();
    await expect(page.getByTestId('unified-header-editor')).toBeVisible();
    await expect(page.getByTestId('drawer-action-tags')).toBeVisible();
    await expect(page.getByTestId('drawer-action-deadline')).toBeVisible();
    await expect(page.locator('.title-line__insert-timestamp-button')).toHaveCSS(
      'font-family',
      'Verdana, sans-serif'
    );
    await sample.closeDrawer({ commit: false });

    await page.getByTestId('modern-edit-description').click();
    await expect(page.locator('.header-content__insert-timestamp-button')).toHaveCSS(
      'font-family',
      'Verdana, sans-serif'
    );
    await sample.closeDrawer({ commit: false });

    await page.getByTestId('modern-add-nested-header').click();
    const titleInput = page.getByTestId('titleLineInput');
    await titleInput.fill('Modern nested test');
    await titleInput.press('Enter');

    await expect(sample.header('Modern nested test')).toBeVisible();
    await expect.poll(() => sample.level('Modern nested test')).toBe(3);
  });

  test('Legacy keeps the expandable movement controls', async ({ page, sample }) => {
    await page.evaluate(() => localStorage.setItem('visualStyle', 'Legacy'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('.App.app--legacy')).toBeVisible();

    await sample.expand('Actions');
    await sample.select('Editing headers');

    await expect(page.getByTestId('header-action-drawer')).toHaveCSS('position', 'static');
    await expect(
      sample.header('Editing headers').getByTestId('header-action-drawer')
    ).toBeVisible();
    await expect(page.getByTestId('drawer-action-edit-title')).toBeVisible();
    await expect(page.getByTitle('Show movement buttons')).toBeVisible();
    await page.getByTitle('Show movement buttons').click();
    await expect(page.getByTitle('Move header right')).toBeVisible();
    await expect(page.getByTitle('Move entire subtree right')).toBeVisible();
  });

  test('swipe actions and long-press reordering are disabled by default', async ({
    page,
    sample,
  }) => {
    await sample.expand('Actions', 'Todos');
    const task = sample.header('Learn how to use TODOs in organice');
    const todoKeyword = task.locator('.todo-keyword');

    await swipe(page, task, 'right');
    await expect(todoKeyword).toHaveText('TODO');
    await swipe(page, task, 'left');
    await expect(task).toBeVisible();

    const source = sample.header('Adding and removing headers');
    await source.scrollIntoViewIfNeeded();
    const box = await source.boundingBox();
    expect(box).toBeTruthy();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(450);
    await expect(source).not.toHaveClass(/header--long-press-dragging/);
    await page.mouse.up();
  });
});
