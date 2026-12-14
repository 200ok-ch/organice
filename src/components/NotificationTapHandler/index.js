import { useEffect } from 'react';
import { useDispatch, useStore } from 'react-redux';
import { useHistory } from 'react-router-dom';

import { clearModalStack, closePopup } from '../../actions/base';
import { selectHeaderWithRawTitle } from '../../actions/org';
import { listenForNotificationTaps } from '../../lib/native_notifications';

const isFileLoaded = (state, path) => !!state.org.present.getIn(['files', path, 'headers']);

// Calls `onLoaded` once the file at `path` is loaded, right away when it
// already is. Returns a function that stops waiting.
export const whenFileLoaded = (store, path, onLoaded) => {
  if (isFileLoaded(store.getState(), path)) {
    onLoaded();
    return () => {};
  }
  const unsubscribe = store.subscribe(() => {
    if (!isFileLoaded(store.getState(), path)) return;
    unsubscribe();
    onLoaded();
  });
  return unsubscribe;
};

// Opens the header of a tapped notification. Rendered inside the router
// to navigate from any page (settings, file browser, another file).
export default () => {
  const dispatch = useDispatch();
  const store = useStore();
  const history = useHistory();

  useEffect(() => {
    let stopWaiting = () => {};
    const stopListening = listenForNotificationTaps(({ path, rawTitle }) => {
      // The daily digest has no single header to open.
      if (!path) return;
      stopWaiting();
      dispatch(clearModalStack());
      dispatch(closePopup());
      // Sets the path first: the file route redirects to it.
      dispatch(selectHeaderWithRawTitle(path, rawTitle));
      const filePath = '/file' + path;
      if (history.location.pathname !== filePath) history.push(filePath);
      // A file without a local copy is downloaded by the file view.
      if (!isFileLoaded(store.getState(), path)) {
        stopWaiting = whenFileLoaded(store, path, () => {
          // Unless another file was opened in the meantime.
          if (store.getState().org.present.get('path') === path) {
            dispatch(selectHeaderWithRawTitle(path, rawTitle));
          }
        });
      }
    });
    return () => {
      stopWaiting();
      stopListening();
    };
  }, [dispatch, history, store]);

  return null;
};
