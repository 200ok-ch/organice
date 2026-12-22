import React from 'react';

import './stylesheet.css';

import { customFormatDistanceToNow } from '../../../../lib/org_utils';
import format from 'date-fns/format';
import isValid from 'date-fns/isValid';

// Old local copies have no time, and not every server sends one.
const Time = ({ time }) => (
  <div className="sync-confirmation-modal__last-sync-time">
    {time && isValid(time) ? (
      <>
        {format(time, "MMMM do, yyyy 'at' h:mm:ss a")}
        <br />({customFormatDistanceToNow(time)})
      </>
    ) : (
      'an unknown time'
    )}
  </div>
);

export default ({ lastServerModifiedAt, lastSyncAt, path, onPull, onPush, onCancel }) => {
  return (
    <>
      <h2 className="sync-confirmation-modal__header">Sync conflict</h2>
      Since you last pulled {path}, a newer version of the file has been pushed to the server. The
      newer version is from:
      <br />
      &nbsp;
      <br />
      <Time time={lastServerModifiedAt} />
      <br />
      &nbsp;
      <br />
      While your version is from:
      <br />
      &nbsp;
      <br />
      <Time time={lastSyncAt} />
      <div className="sync-confirmation-modal__buttons-container">
        <button className="btn sync-confirmation-modal__button" onClick={onPull}>
          Pull latest version from server
        </button>
        <button className="btn sync-confirmation-modal__button" onClick={onPush}>
          Overwrite server version
        </button>
        <button className="btn sync-confirmation-modal__button" onClick={onCancel}>
          Cancel sync
        </button>
      </div>
      <br />
    </>
  );
};
