// Org links that point to one email by its Message-ID, as the Emacs mail
// clients and Apple Mail write them (the ID without angle brackets):
//
//   mu4e:msgid:ID   notmuch:id:ID   mid:ID   thunderlink://messageid=ID
//   message://%3CID%3E (Apple Mail)   message://ID (org-mac-link)
//   gnus:GROUP#ID   wl:FOLDER#ID   mhe:FOLDER#ID   rmail:FOLDER#ID
//   mew:FOLDER#ID   vm:FOLDER#ID   vm-imap:ACCOUNT:FOLDER#ID
//
// No app outside Emacs handles most of these schemes. The Message-ID is
// enough to open the mail in Apple Mail, though.

const ID_AFTER_PREFIX = /^(mu4e:msgid:|notmuch:id:|mid:|message:(?:\/\/)?|thunderlink:\/\/messageid=)(.+)$/i;
// The ID follows the first "#" after the folder. Like Wanderlust and Mew,
// skip the "%#" that starts the folders of imap-uw's MH.
const ID_AFTER_FOLDER = /^(?:gnus|wl|mhe|rmail|mew|vm|vm-imap):(?:%#|(?!%#))[^#]*#(.+)$/i;

const decode = (text) => {
  try {
    return decodeURIComponent(text);
  } catch (error) {
    return text;
  }
};

/** Message-ID a link points to, without angle brackets, or null. */
export const messageIdOfLink = (uri) => {
  let id;
  const afterPrefix = uri.match(ID_AFTER_PREFIX);
  if (afterPrefix) {
    id = afterPrefix[2];
    // mid:ID/CONTENT-ID addresses one part of the mail (RFC 2392).
    if (afterPrefix[1].toLowerCase() === 'mid:') {
      id = id.split('/')[0];
    }
  } else {
    const afterFolder = uri.match(ID_AFTER_FOLDER);
    if (!afterFolder) {
      return null;
    }
    id = afterFolder[1];
  }

  id = decode(id)
    .trim()
    .replace(/^"(.*)"$/, '$1')
    .replace(/^<(.*)>$/, '$1');

  // An article number (gnus:GROUP#1234, wl:FOLDER#1234) only resolves in
  // Emacs.
  if (!id || /^\d+$/.test(id)) {
    return null;
  }
  return id;
};

/**
 * `message:` link that opens the email in Apple Mail on iOS, iPadOS and
 * macOS, or null when the link does not point to an email by Message-ID.
 */
export const appleMailLink = (uri) => {
  const id = messageIdOfLink(uri);
  if (!id) {
    return null;
  }
  return `message://%3C${encodeURIComponent(id).replace(/%40/g, '@')}%3E`;
};
