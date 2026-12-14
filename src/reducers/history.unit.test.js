import { Map } from 'immutable';
import undoable, { ActionCreators, includeAction, newHistory } from 'redux-undo';

import orgReducer from './org';
import { filesWithChangedContent, keepSyncBookkeeping, resetHistoryOn } from './history';
import { parseOrg } from '../lib/parse_org';
import { updateHeaderTitle } from '../actions/org';

const syncedAt = new Date('2026-12-01T10:00:00.000Z');
const laterSyncedAt = new Date('2026-12-01T11:00:00.000Z');

const fileWith = (contents, { isDirty = false, lastSyncAt = syncedAt } = {}) =>
  parseOrg(contents).set('isDirty', isDirty).set('lastSyncAt', lastSyncAt);

const orgStateWith = (files, path = '/a.org') => Map({ path, files: Map(files) });

const undoableOrg = () => undoable(orgReducer, { filter: includeAction(['UPDATE_HEADER_TITLE']) });

const firstHeaderId = (history, path = '/a.org') =>
  history.present.getIn(['files', path, 'headers', 0, 'id']);

const titleOf = (history, path) =>
  history.present.getIn(['files', path, 'headers', 0, 'titleLine', 'rawTitle']);

describe('keepSyncBookkeeping', () => {
  const reducer = keepSyncBookkeeping(undoableOrg());

  // Edits /a.org, then syncs both files: the server now has the edit.
  const editedAndSynced = () => {
    let history = newHistory(
      [],
      orgStateWith({ '/a.org': fileWith('* A\n'), '/b.org': fileWith('* B\n') }),
      []
    );
    history = reducer(history, updateHeaderTitle(firstHeaderId(history), 'A edited'));
    return {
      ...history,
      present: history.present
        .setIn(['files', '/a.org', 'lastSyncAt'], laterSyncedAt)
        .setIn(['files', '/b.org', 'lastSyncAt'], laterSyncedAt),
    };
  };

  it('keeps the sync bookkeeping of every file on undo and redo', () => {
    let history = reducer(editedAndSynced(), ActionCreators.undo());

    expect(titleOf(history, '/a.org')).toEqual('A');
    expect(history.present.getIn(['files', '/a.org', 'lastSyncAt'])).toEqual(laterSyncedAt);
    expect(history.present.getIn(['files', '/b.org', 'lastSyncAt'])).toEqual(laterSyncedAt);

    history = reducer(history, ActionCreators.redo());

    expect(titleOf(history, '/a.org')).toEqual('A edited');
    expect(history.present.getIn(['files', '/a.org', 'lastSyncAt'])).toEqual(laterSyncedAt);
  });

  it('marks only the files whose content changes as dirty', () => {
    const history = reducer(editedAndSynced(), ActionCreators.undo());

    expect(history.present.getIn(['files', '/a.org', 'isDirty'])).toBe(true);
    expect(history.present.getIn(['files', '/b.org', 'isDirty'])).toBe(false);
  });

  it('keeps unsynced edits of unchanged files unsynced', () => {
    const before = editedAndSynced();
    const history = reducer(
      { ...before, present: before.present.setIn(['files', '/b.org', 'isDirty'], true) },
      ActionCreators.undo()
    );

    expect(history.present.getIn(['files', '/b.org', 'isDirty'])).toBe(true);
  });

  it('keeps the history consistent with the new present', () => {
    const history = reducer(editedAndSynced(), ActionCreators.undo());

    expect(history.past).toEqual([]);
    expect(history.future.length).toEqual(1);
    expect(history._latestUnfiltered).toBe(history.present);
  });

  it('leaves a file that exists only in the new state as it is', () => {
    const fileC = fileWith('* C\n', { isDirty: true });
    const withC = orgStateWith({ '/a.org': fileWith('* A\n'), '/c.org': fileC });
    const withoutC = orgStateWith({ '/a.org': fileWith('* A edited\n') });

    const undone = reducer(newHistory([withC], withoutC, []), ActionCreators.undo());
    expect(undone.present.getIn(['files', '/c.org'])).toBe(fileC);

    const redone = reducer(undone, ActionCreators.redo());
    expect(redone.present.hasIn(['files', '/c.org'])).toBe(false);
  });

  it('does nothing for other actions', () => {
    const nextHistory = editedAndSynced();
    const inner = () => nextHistory;

    expect(keepSyncBookkeeping(inner)(newHistory([], Map(), []), { type: 'SET_DIRTY' })).toBe(
      nextHistory
    );
  });
});

describe('filesWithChangedContent', () => {
  it('lists the files whose headers or lines before the headings differ', () => {
    const a = fileWith('* A\n');
    const b = fileWith('#+TITLE: B\n* B\n');
    const before = orgStateWith({ '/a.org': a, '/b.org': b, '/c.org': fileWith('* C\n') });
    const after = orgStateWith({
      '/a.org': a.set('isDirty', true),
      '/b.org': b.set('linesBeforeHeadings', parseOrg('#+TITLE: B2\n').get('linesBeforeHeadings')),
      '/c.org': before.getIn(['files', '/c.org']).set('headers', parseOrg('* C2\n').get('headers')),
      '/d.org': fileWith('* D\n'),
    });

    expect(filesWithChangedContent(before, after)).toEqual(['/b.org', '/c.org']);
  });
});

describe('resetHistoryOn', () => {
  const reducer = resetHistoryOn(['PARSE_FILE', 'ADD_NEW_FILE'])(undoableOrg());

  const editedOnce = () => {
    const history = newHistory([], orgStateWith({ '/a.org': fileWith('* A\n') }), []);
    return reducer(history, updateHeaderTitle(firstHeaderId(history), 'A edited'));
  };

  it('starts the history with the state after loading a file', () => {
    const history = reducer(editedOnce(), {
      type: 'PARSE_FILE',
      path: '/b.org',
      contents: '* B\n',
    });

    expect(history.past).toEqual([]);
    expect(history.future).toEqual([]);
    expect(history._latestUnfiltered).toBe(history.present);
    expect(titleOf(history, '/b.org')).toEqual('B');
  });

  it('does not undo across the load', () => {
    let history = reducer(editedOnce(), { type: 'PARSE_FILE', path: '/b.org', contents: '* B\n' });
    history = reducer(history, updateHeaderTitle(firstHeaderId(history), 'A edited twice'));
    history = reducer(history, ActionCreators.undo());

    expect(titleOf(history, '/a.org')).toEqual('A edited');
    expect(titleOf(history, '/b.org')).toEqual('B');
    expect(history.past).toEqual([]);
  });

  it('starts the history with the state after creating a file', () => {
    const history = reducer(editedOnce(), { type: 'ADD_NEW_FILE', path: '/n.org', content: '' });

    expect(history.past).toEqual([]);
    expect(history.present.hasIn(['files', '/n.org'])).toBe(true);
  });

  it('keeps the history for other actions', () => {
    const history = reducer(editedOnce(), { type: 'SET_DIRTY', isDirty: true, path: '/a.org' });

    expect(history.past.length).toEqual(1);
  });
});
