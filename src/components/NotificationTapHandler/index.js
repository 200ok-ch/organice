import { useEffect } from 'react';
import { useDispatch } from 'react-redux';
import { useHistory } from 'react-router-dom';

import { clearModalStack, closePopup } from '../../actions/base';
import { selectHeaderWithRawTitle } from '../../actions/org';
import { listenForNotificationTaps } from '../../lib/native_notifications';

// Opens the header of a tapped notification. Rendered inside the router
// to navigate from any page (settings, file browser, another file).
export default () => {
  const dispatch = useDispatch();
  const history = useHistory();

  useEffect(
    () =>
      listenForNotificationTaps(({ path, rawTitle }) => {
        // The daily digest has no single header to open.
        if (!path) return;
        dispatch(clearModalStack());
        dispatch(closePopup());
        // Sets the path first: the file route redirects to it.
        dispatch(selectHeaderWithRawTitle(path, rawTitle));
        const filePath = '/file' + path;
        if (history.location.pathname !== filePath) history.push(filePath);
      }),
    [dispatch, history]
  );

  return null;
};
