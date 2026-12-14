import { Map } from 'immutable';
import { createStore } from 'redux';

import { whenFileLoaded } from '.';

const stateWithFiles = (files) => ({ org: { present: Map({ files }) } });
const loadFile = (state, path) => ({
  org: { present: state.org.present.setIn(['files', path], Map({ headers: [] })) },
});

describe('whenFileLoaded', () => {
  const createTestStore = (files) =>
    createStore(
      (state, action) => (action.type === 'LOAD' ? loadFile(state, action.path) : state),
      stateWithFiles(files)
    );

  test('calls back right away when the file is loaded', () => {
    const onLoaded = jest.fn();
    whenFileLoaded(createTestStore(Map({ '/a.org': Map({ headers: [] }) })), '/a.org', onLoaded);
    expect(onLoaded).toHaveBeenCalledTimes(1);
  });

  test('calls back once the file has loaded', () => {
    const store = createTestStore(Map());
    const onLoaded = jest.fn();
    whenFileLoaded(store, '/a.org', onLoaded);

    store.dispatch({ type: 'LOAD', path: '/b.org' });
    expect(onLoaded).not.toHaveBeenCalled();
    store.dispatch({ type: 'LOAD', path: '/a.org' });
    store.dispatch({ type: 'LOAD', path: '/a.org' });
    expect(onLoaded).toHaveBeenCalledTimes(1);
  });

  test('stops waiting', () => {
    const store = createTestStore(Map());
    const onLoaded = jest.fn();
    whenFileLoaded(store, '/a.org', onLoaded)();

    store.dispatch({ type: 'LOAD', path: '/a.org' });
    expect(onLoaded).not.toHaveBeenCalled();
  });
});
