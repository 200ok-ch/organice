import { test as base, expect } from '@playwright/test';
import AppHelper from './helpers/app-helper.js';
import FirefoxHelper from './helpers/firefox-helper.js';

const modernActionIds = {
  'drawer-action-edit-title': 'modern-edit-title',
  'edit-header-title': 'modern-edit-description',
  'header-action-plus': 'modern-add-header',
  'header-action-narrow': 'modern-toggle-narrowing',
};
const modernEditorActionIds = [
  'drawer-action-tags',
  'drawer-action-properties',
  'drawer-action-deadline',
  'drawer-action-scheduled',
];

/**
 * Page object for the /sample route (sample.org).
 *
 * Wraps the interactions most specs repeat: finding a header, selecting it,
 * using its editing controls, and closing the editor drawer.
 */
class SampleFile {
  constructor(page) {
    this.page = page;
    this.firefoxHelper = new FirefoxHelper(page);
    this.actionDrawer = page.getByTestId('header-action-drawer');
    this.drawer = page.getByTestId('drawer-outer-container');
  }

  async open() {
    await this.page.goto('/sample', { waitUntil: 'domcontentloaded' });
    await new AppHelper(this.page).waitForAppReady();
  }

  // First header whose title contains `text`. Strings match case-insensitive
  // substrings ('Moving headers' matches 'Adding and removing headers'); pass
  // a RegExp such as /^Moving headers/ to be exact.
  header(text) {
    return this.page
      .locator('.header')
      .filter({ has: this.page.locator('.title-line-text', { hasText: text }) })
      .first();
  }

  // Title of every rendered header in document order, without the TODO
  // keyword, tags or the '...' marking collapsed content.
  titles() {
    return this.page
      .locator('.header .title-line-text')
      .evaluateAll((titles) => titles.map((title) => title.textContent.replace(/\.\.\.$/, '')));
  }

  // Nesting level of a header as rendered (Header indents 20px per level).
  async level(text) {
    const padding = await this.header(text).evaluate((header) => header.style.paddingLeft);
    return parseFloat(padding) / 20;
  }

  // Selects a header and makes its style-specific editing controls available.
  // Clicks the title: the middle of an opened header may be its description.
  async select(text) {
    const header = this.header(text);
    await header.locator('.title-line-text').click();
    if ((await this.page.locator('.App.app--modern').count()) > 0) {
      await expect(this.page.getByTestId('modern-edit-title')).not.toHaveClass(/btn--disabled/);
    } else {
      await expect(this.actionDrawer).toBeVisible();
    }
    return header;
  }

  // Deselects the current header by tapping the title in the headerbar.
  async deselect() {
    await this.page.locator('.header-bar__title').click();
    if ((await this.page.locator('.App.app--modern').count()) > 0) {
      await expect(this.page.getByTestId('modern-edit-title')).toHaveClass(/btn--disabled/);
    } else {
      await expect(this.actionDrawer).toHaveCount(0);
    }
  }

  // Opens the given headers one after another, e.g. expand('Actions', 'Tags').
  async expand(...texts) {
    for (const text of texts) {
      await this.select(text);
      await this.deselect();
    }
  }

  // Waits until an open drawer has finished sliding in. Clicks into a drawer
  // that is still moving can miss their target.
  async settle() {
    await this.page.waitForFunction(() => {
      const drawer = document.querySelector('[data-testid="drawer"]');
      return !drawer || drawer.style.transform === 'translateY(0px)';
    });
  }

  // Uses Modern's bottom-bar entry points when available; field editors open
  // from the title editor, while Legacy retains the inline header drawer.
  async action(testId) {
    const isModern = (await this.page.locator('.App.app--modern').count()) > 0;
    const isEditingHeader = (await this.page.getByTestId('unified-header-editor').count()) > 0;

    if (isModern && !isEditingHeader) {
      if (modernActionIds[testId]) {
        await this.page.getByTestId(modernActionIds[testId]).click();
        await this.settle();
        return;
      }

      if (modernEditorActionIds.includes(testId)) {
        await this.page.getByTestId('modern-edit-title').click();
        await this.settle();
      }
    }

    await this.firefoxHelper.clickClickCatcherButton(testId);
    await this.settle();
  }

  // Clicks a contextual editor action by title, opening the editor first in Modern.
  async actionByTitle(title) {
    const isModern = (await this.page.locator('.App.app--modern').count()) > 0;
    const editorIsOpen = (await this.page.getByTestId('unified-header-editor').count()) > 0;
    if (isModern && title === 'Add a note' && !editorIsOpen) {
      await this.page.getByTestId('modern-edit-title').click();
      await this.settle();
    } else if (isModern && title === 'Widen') {
      await this.page.getByTestId('modern-toggle-narrowing').click();
      await this.settle();
      return;
    }

    await this.page
      .locator(`.header-action-drawer__ff-click-catcher-container[title^="${title}"]`)
      .dispatchEvent('click');
    await this.settle();
  }

  // Closes an editor drawer. Switching to the title editor first commits the
  // edits of the tags, properties and timestamp editors.
  async closeDrawer({ commit = true } = {}) {
    if (commit) {
      await this.action('drawer-action-edit-title');
    }
    // Click the backdrop's corner: a tall drawer covers its middle
    await this.drawer.first().click({ position: { x: 5, y: 5 } });
    await expect(this.drawer).toHaveCount(0);
  }

  async openSearch(tab = 'Search') {
    await this.page.getByTitle('Show Search / Task List').click();
    await this.settle();
    await this.page.locator('.tab-buttons__btn', { hasText: tab }).first().click();
    // Both tabs have a filter input; wait for the switch before typing
    await expect(this.page.locator('.tab-buttons__btn--selected')).toHaveText(tab);
    return this.page.getByTestId('drawer');
  }
}

// Every test using this `test` starts on a freshly loaded /sample.
export const test = base.extend({
  sample: [
    async ({ page }, use) => {
      const sample = new SampleFile(page);
      await sample.open();
      await use(sample);
    },
    { auto: true },
  ],
});

export { expect };
