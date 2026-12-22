import { isAfter, parseISO } from 'date-fns';
import { List } from 'immutable';

// The text that the server returns once `contents` is pushed: encoded as
// UTF-8 and decoded again. Only differs from `contents` where that has no
// UTF-8 form, such as half an emoji, and in a leading byte order mark.
export const contentsOnServer = (contents) =>
  new TextDecoder().decode(new TextEncoder().encode(contents));

export const isSameOnServer = (contents, otherContents) =>
  contentsOnServer(contents) === contentsOnServer(otherContents);

// Whether the version on the server has changes that `file`, the file in
// the store, was not made from: it is neither the text of the last sync
// nor one that organice pushed without getting an answer.
export const hasUnknownChanges = (file, { contents, lastModifiedAt }) => {
  const serverContents = contentsOnServer(contents);
  if (file.get('unconfirmedPushes', List()).includes(serverContents)) {
    return false;
  }
  const syncedContents = file.get('syncedContents');
  if (syncedContents !== undefined) {
    return serverContents !== syncedContents;
  }
  // A local copy with unsynced changes from before organice stored
  // `syncedContents`.
  const lastSyncAt = file.get('lastSyncAt');
  return !lastSyncAt || !isAfter(lastSyncAt, parseISO(lastModifiedAt));
};
