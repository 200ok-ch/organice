import React from 'react';
import thunk from 'redux-thunk';

import { MemoryRouter } from 'react-router-dom';
import { Provider } from 'react-redux';
import { createStore, applyMiddleware } from 'redux';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { Map, Set, fromJS, List } from 'immutable';

import OrgFile from '../../';
import readFixture from '../../../../../test_helpers/index';
import rootReducer from '../../../../reducers/';
import { openHeader, parseFile, setPath, toggleHeaderOpened } from '../../../../actions/org';
import { archiveHeader } from '../../../../actions/sync_backend';
import { STATIC_FILE_PREFIX } from '../../../../lib/org_utils';
import { OPEN_OFFSET, SCROLL_CLOSE_DISTANCE } from '../../../../lib/swipe_gesture';

// The swipe actions of a header (src/lib/swipe_gesture.js), with the
// mouse. The e2e spec swipe-actions.spec.js covers them in a browser; this
// test covers what the sample cannot show: an Archive that is pending or
// fails, scrolling that moves the open row only a little, and a file whose
// headers are disabled.

jest.mock('../../../../actions/sync_backend', () => ({
  ...jest.requireActual('../../../../actions/sync_backend'),
  archiveHeader: jest.fn(),
}));

const PATH = STATIC_FILE_PREFIX + 'fixtureTestFile.org';
const ROW_WIDTH = 400;

const createTestStore = () => {
  const store = createStore(
    rootReducer,
    {
      org: {
        past: [],
        present: Map({
          files: Map(),
          fileSettings: [],
          search: Map({ searchFilter: '', searchFilterExpr: [] }),
          bookmarks: Map({ search: List(), 'task-list': List(), refile: List() }),
        }),
        future: [],
      },
      syncBackend: Map({ isAuthenticated: true }),
      capture: Map({ captureTemplates: [] }),
      base: fromJS({
        customKeybindings: {},
        isLoading: Set(),
        finderTab: 'Search',
        agendaTimeframe: 'Week',
        preferEditRawValues: false,
      }),
    },
    applyMiddleware(thunk)
  );
  store.dispatch(parseFile(PATH, readFixture('main_test_file')));
  store.dispatch(setPath(PATH));
  return store;
};

// The rows animate with react-motion, whose animation frames keep the
// async act() and waitFor() of React 16 from returning: wait without them.
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Retries `check` until it passes, while animation frames run.
const eventually = async (check, timeout = 1000) => {
  const end = Date.now() + timeout;
  for (;;) {
    try {
      check();
      return;
    } catch (error) {
      if (Date.now() > end) {
        throw error;
      }
    }
    await wait(20);
  }
};

const deferred = () => {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

describe('Swipe actions of a header', () => {
  let originalMatchMedia;
  let offsetWidth;

  beforeEach(() => {
    window.testRunner = true;
    // With reduced motion the row jumps to its position in the next
    // animation frame, without a spring.
    originalMatchMedia = window.matchMedia;
    window.matchMedia = (query) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    // jsdom does no layout: every element is ROW_WIDTH wide
    offsetWidth = jest
      .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
      .mockReturnValue(ROW_WIDTH);
  });

  afterEach(() => {
    cleanup();
    window.matchMedia = originalMatchMedia;
    offsetWidth.mockRestore();
    archiveHeader.mockReset();
  });

  const renderFile = ({ shouldDisableActions = false } = {}) => {
    const store = createTestStore();
    const result = render(
      <MemoryRouter keyLength={0} initialEntries={['/file/dir1/dir2/fixtureTestFile.org']}>
        <Provider store={store}>
          <OrgFile path={PATH} shouldDisableActions={shouldDisableActions} />
        </Provider>
      </MemoryRouter>
    );
    const title = result.getByText('Top level header');
    const header = title.closest('.header');
    return { ...result, store, title, header };
  };

  // A press, then the click that the browser sends after it.
  const tap = (element) => {
    fireEvent.mouseDown(element, { clientX: 200, clientY: 10 });
    fireEvent.mouseUp(element, { clientX: 200, clientY: 10 });
    fireEvent.click(element, { clientX: 200, clientY: 10 });
  };

  // A swipe left by 110 px with the mouse: the row opens.
  const swipeLeft = (element) => {
    fireEvent.mouseDown(element, { clientX: 300, clientY: 10 });
    [280, 240, 190].forEach((clientX) => fireEvent.mouseMove(window, { clientX, clientY: 10 }));
    fireEvent.mouseUp(window, { clientX: 190, clientY: 10 });
    fireEvent.click(element, { clientX: 190, clientY: 10 });
  };

  const buttons = (header) => header.querySelector('.right-swipe-action-container');
  const archiveButton = (header) => header.querySelector('[data-testid="swipe-action-archive"]');
  const deleteButton = (header) => header.querySelector('[data-testid="swipe-action-delete"]');
  const selectedHeaderId = (store) =>
    store.getState().org.present.getIn(['files', PATH, 'selectedHeaderId']);

  const openRowAndTapArchive = async () => {
    const rendered = renderFile();
    const { title, header } = rendered;
    swipeLeft(title);
    await eventually(() => expect(header.style.marginLeft).toEqual(`-${OPEN_OFFSET}px`));
    expect(buttons(header)).toHaveAttribute('aria-hidden', 'false');

    tap(archiveButton(header));
    expect(archiveHeader).toHaveBeenCalledTimes(1);
    return rendered;
  };

  describe('while Archive is pending', () => {
    test('shows a spinner, and taps and swipes do nothing', async () => {
      const pending = deferred();
      archiveHeader.mockImplementation(() => () => pending.promise);
      const { store, title, header, queryByText } = await openRowAndTapArchive();

      expect(archiveButton(header).querySelector('.fa-spinner')).toBeTruthy();
      expect(archiveButton(header)).toHaveAttribute('aria-disabled', 'true');

      tap(title);
      tap(header);
      tap(header.querySelector('.header__bullet'));
      tap(deleteButton(header));
      tap(archiveButton(header));
      swipeLeft(title);
      // Let a row that moves (it should not) reach its position
      await wait(100);

      // Not selected, not toggled, still open, not deleted, not archived twice
      expect(selectedHeaderId(store)).toBeFalsy();
      expect(queryByText('A nested header')).toBeFalsy();
      expect(header.style.marginLeft).toEqual(`-${OPEN_OFFSET}px`);
      expect(buttons(header)).toHaveAttribute('aria-hidden', 'false');
      expect(header.isConnected).toBe(true);
      expect(archiveHeader).toHaveBeenCalledTimes(1);
    });

    test('the row closes when the header is not archived', async () => {
      const pending = deferred();
      archiveHeader.mockImplementation(() => () => pending.promise);
      const { header } = await openRowAndTapArchive();

      pending.resolve(false);
      await pending.promise;

      await eventually(() => expect(buttons(header)).toBeNull());
      expect(header.style.marginLeft).toEqual('0px');
      expect(header.isConnected).toBe(true);
    });

    test('a tap on the row selects it again once archiving has failed', async () => {
      const pending = deferred();
      archiveHeader.mockImplementation(() => () => pending.promise);
      const { store, title } = await openRowAndTapArchive();

      pending.resolve(false);
      await pending.promise;
      tap(title);

      expect(selectedHeaderId(store)).toBeTruthy();
    });
  });

  describe('scrolling', () => {
    // jsdom does no layout: every element has its top at `rowTop`
    let rowTop;
    let boundingClientRect;

    beforeEach(() => {
      rowTop = 100;
      boundingClientRect = jest
        .spyOn(Element.prototype, 'getBoundingClientRect')
        .mockImplementation(() => ({
          top: rowTop,
          bottom: rowTop + 20,
          left: 0,
          right: ROW_WIDTH,
          width: ROW_WIDTH,
          height: 20,
          x: 0,
          y: rowTop,
        }));
    });

    afterEach(() => boundingClientRect.mockRestore());

    const openRow = async () => {
      const rendered = renderFile();
      swipeLeft(rendered.title);
      await eventually(() => expect(rendered.header.style.marginLeft).toEqual(`-${OPEN_OFFSET}px`));
      return rendered;
    };

    // A scroll event of some element: the list listens to all of them
    const scrollBy = (element, distance) => {
      rowTop -= distance;
      fireEvent.scroll(element);
    };

    test('leaves the row open while it has moved it by up to the threshold', async () => {
      const { header, container } = await openRow();

      // Sideways, or another element: the row does not move
      scrollBy(container, 0);
      scrollBy(window, SCROLL_CLOSE_DISTANCE);
      scrollBy(document, -2 * SCROLL_CLOSE_DISTANCE);

      expect(buttons(header)).toHaveAttribute('aria-hidden', 'false');
    });

    test('closes the row once it has moved it by more than the threshold', async () => {
      const { header } = await openRow();

      scrollBy(window, SCROLL_CLOSE_DISTANCE + 1);

      expect(buttons(header)).toHaveAttribute('aria-hidden', 'true');
      await eventually(() => expect(buttons(header)).toBeNull());
      expect(header.style.marginLeft).toEqual('0px');
    });

    test('measures from where the row was when it opened again', async () => {
      const { header, title } = await openRow();
      scrollBy(window, 5 * SCROLL_CLOSE_DISTANCE);
      await eventually(() => expect(buttons(header)).toBeNull());

      swipeLeft(title);
      await eventually(() => expect(header.style.marginLeft).toEqual(`-${OPEN_OFFSET}px`));
      scrollBy(window, SCROLL_CLOSE_DISTANCE);

      expect(buttons(header)).toHaveAttribute('aria-hidden', 'false');
    });
  });

  test('a row that disappears while it is open comes back closed', async () => {
    const { store, getByText, queryByText } = renderFile();
    const parentId = store
      .getState()
      .org.present.getIn(['files', PATH, 'headers'])
      .find((header) => header.getIn(['titleLine', 'rawTitle']) === 'Top level header')
      .get('id');
    store.dispatch(openHeader(parentId));
    swipeLeft(getByText('A nested header'));
    const nestedHeader = () => getByText('A nested header').closest('.header');
    expect(buttons(nestedHeader())).toHaveAttribute('aria-hidden', 'false');

    store.dispatch(toggleHeaderOpened(parentId));
    expect(queryByText('A nested header')).toBeNull();
    fireEvent.scroll(window);
    store.dispatch(toggleHeaderOpened(parentId));

    expect(buttons(nestedHeader())).toBeNull();
  });

  test('a disabled header does not swipe', () => {
    const { title, header } = renderFile({ shouldDisableActions: true });

    fireEvent.mouseDown(title, { clientX: 300, clientY: 10 });
    [280, 240, 190].forEach((clientX) => fireEvent.mouseMove(window, { clientX, clientY: 10 }));
    expect(header.style.marginLeft).toEqual('0px');
    fireEvent.mouseUp(window, { clientX: 190, clientY: 10 });

    expect(header.style.marginLeft).toEqual('0px');
    expect(buttons(header)).toBeNull();
  });
});
