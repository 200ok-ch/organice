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

const ID_AFTER_PREFIX = /^(mu4e:msgid:|notmuch:id:|mid:|thunderlink:\/\/messageid=)(.+)$/i;
// The ID follows the first "#" after the folder. Like Wanderlust and Mew,
// skip the "%#" that starts the folders of imap-uw's MH.
const ID_AFTER_FOLDER = /^(?:gnus|wl|mhe|rmail|mew|vm|vm-imap):(?:%#|(?!%#))[^#]*#(.+)$/i;
const MESSAGE_LINK = /^message:(?:\/\/)?(.+)$/i;

const decode = (text) => {
  try {
    return decodeURIComponent(text);
  } catch (error) {
    return text;
  }
};

/**
 * Message-ID that a link of an Emacs mail client, a `mid:` link or a
 * ThunderLink points to, without angle brackets, or null.
 */
export const messageIdOfLink = (uri) => {
  let id;
  const afterPrefix = uri.match(ID_AFTER_PREFIX);
  if (afterPrefix) {
    const prefix = afterPrefix[1].toLowerCase();
    id = afterPrefix[2];
    if (prefix === 'mid:') {
      // mid:ID/CONTENT-ID addresses one part of the mail (RFC 2392). A "/"
      // before the "@" belongs to an ID that was written without escaping.
      const [first] = id.split('/');
      id = first.includes('@') ? first : id;
    }
    // The Emacs mail clients store the ID as it is; only URLs escape it.
    if (prefix === 'mid:' || prefix.startsWith('thunderlink:')) {
      id = decode(id);
    }
  } else {
    const afterFolder = uri.match(ID_AFTER_FOLDER);
    if (!afterFolder) {
      return null;
    }
    id = afterFolder[1];
  }

  id = id
    .trim()
    .replace(/^"(.*)"$/, '$1')
    .replace(/^<(.*)>$/, '$1');

  // An article number (gnus:GROUP#1234, wl:FOLDER#1234) only resolves in
  // Emacs. A Message-ID has no spaces; with spaces it is a query, such as
  // notmuch:id:a@example.com and tag:inbox.
  if (!id || /^\d+$/.test(id) || /\s/.test(id)) {
    return null;
  }
  return id;
};

// Links that are known to work keep the ID as it is, so escape only what
// would end or break the URL.
const escapeId = (id) => id.replace(/[%#?"<>\\]/g, (char) => encodeURIComponent(char));

/**
 * `message:` link that opens the email in Apple Mail on iOS, iPadOS and
 * macOS, or null when the link does not point to an email by Message-ID.
 */
export const appleMailLink = (uri) => {
  const messageLink = uri.match(MESSAGE_LINK);
  if (messageLink) {
    // Apple Mail's own links stay as written. org-mac-link stores the ID
    // without the angle brackets that Mail needs.
    return /^(?:<|%3C)/i.test(messageLink[1]) ? uri : `message://%3C${messageLink[1]}%3E`;
  }

  const id = messageIdOfLink(uri);
  return id ? `message://%3C${escapeId(id)}%3E` : null;
};
