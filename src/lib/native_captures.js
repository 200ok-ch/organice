import { registerPlugin } from '@capacitor/core';

// Captures from Siri and the Shortcuts app, stored by the iOS app
// (ios/App/App/SiriCapture.swift) until they have been inserted.
let plugin = null;
const pendingCapturePlugin = () => plugin || (plugin = registerPlugin('PendingCapture'));

// Removing is asynchronous: a capture read again before the native
// store has removed it must not be inserted twice.
const removedIds = new Set();

export const readNativeCaptures = () =>
  pendingCapturePlugin()
    .list()
    .then(({ captures }) => captures.filter(({ id }) => !removedIds.has(id)));

export const removeNativeCapture = (id) => {
  removedIds.add(id);
  return pendingCapturePlugin()
    .remove({ id })
    .catch((error) => console.error('Removing a pending capture failed', error));
};

export const onNewNativeCapture = (callback) =>
  pendingCapturePlugin().addListener('pendingCapture', callback);
