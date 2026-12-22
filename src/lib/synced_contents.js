// The text that the server returns once `contents` is pushed: encoded as
// UTF-8 and decoded again. Only differs from `contents` where that has no
// UTF-8 form, such as half an emoji, and in a leading byte order mark.
export const contentsOnServer = (contents) =>
  new TextDecoder().decode(new TextEncoder().encode(contents));
