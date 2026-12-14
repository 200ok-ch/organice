import { messageIdOfLink, appleMailLink } from './mail_links';
import { parseOrg } from './parse_org';

describe('messageIdOfLink', () => {
  const id = 'GV0P278MB0356F542@GV0P278MB0356.CHEP278.PROD.OUTLOOK.COM';

  test.each([
    ['mu4e', `mu4e:msgid:${id}`],
    ['notmuch', `notmuch:id:${id}`],
    ['notmuch with a quoted id', `notmuch:id:"${id}"`],
    ['Gnus', `gnus:nnimap+work:INBOX#${id}`],
    ['Wanderlust', `wl:%INBOX#${id}`],
    ['Wanderlust with an imap-uw MH folder', `wl:%#mh/inbox#${id}`],
    ['MH-E', `mhe:+inbox#${id}`],
    ['Rmail', `rmail:~/RMAIL#<${id}>`],
    ['Mew', `mew:+inbox#${id}`],
    ['Mew without a folder', `mew:#${id}`],
    ['VM', `vm:~/Mail/inbox#${id}`],
    ['VM with IMAP', `vm-imap:work:INBOX#${id}`],
    ['mid', `mid:${id}`],
    ['mid with an escaped id', `mid:${encodeURIComponent(id)}`],
    ['mid with a content id', `mid:${id}/part1@example.com`],
    ['ThunderLink', `thunderlink://messageid=${id}`],
  ])('finds the Message-ID of a %s link', (_, uri) => {
    expect(messageIdOfLink(uri)).toEqual(id);
  });

  test.each([
    ['a mu4e query', 'mu4e:query:from:valerie'],
    ['a notmuch thread', 'notmuch:thread:0000000000001234'],
    ['a notmuch search', 'notmuch-search:tag:inbox'],
    ['a notmuch query that starts with an id', 'notmuch:id:a@example.com and tag:inbox'],
    ['a notmuch query for two ids', 'notmuch:id:"a@example.com" or id:"b@example.com"'],
    ['a Gnus group', 'gnus:nnimap+work:INBOX'],
    ['a Gnus article number', 'gnus:nnimap+work:INBOX#1234'],
    ['a Wanderlust folder', 'wl:%#mh/inbox'],
    ['a Wanderlust article number', 'wl:%INBOX#1234'],
    ['a Mew search folder', 'mew:+inbox+1234'],
    ['a web link', 'https://organice.200ok.ch/#anchor@here'],
    ['a mail address', 'mailto:info@200ok.ch'],
    ['a file link', 'file:notes.org'],
  ])('ignores %s', (_, uri) => {
    expect(messageIdOfLink(uri)).toBeNull();
  });

  test('keeps a percent sign in the ID of an Emacs mail client', () => {
    expect(messageIdOfLink('mu4e:msgid:abc%41def@example.com')).toEqual('abc%41def@example.com');
  });

  test('keeps slashes in a mid: link that was written without escaping', () => {
    expect(messageIdOfLink('mid:200ok-ch/organice/pull/1@github.com')).toEqual(
      '200ok-ch/organice/pull/1@github.com'
    );
  });
});

describe('appleMailLink', () => {
  test('is a message: link with the Message-ID in angle brackets', () => {
    expect(appleMailLink('mu4e:msgid:abc@example.com')).toEqual('message://%3Cabc@example.com%3E');
  });

  test('keeps the characters of Gmail and GitHub IDs as they are', () => {
    expect(appleMailLink('mu4e:msgid:CAJ+abc=XYZ_q/9$x@mail.gmail.com')).toEqual(
      'message://%3CCAJ+abc=XYZ_q/9$x@mail.gmail.com%3E'
    );
  });

  test('escapes what would end or break the URL', () => {
    expect(appleMailLink('gnus:INBOX#a#b%c?d@example.com')).toEqual(
      'message://%3Ca%23b%25c%3Fd@example.com%3E'
    );
  });

  test.each([
    ['message://%3CCAJ+abc=XYZ@mail.gmail.com%3E'],
    ['message://%3cCAJ+abc=XYZ@mail.gmail.com%3e'],
    ['message:%3CCAJ+abc=XYZ@mail.gmail.com%3E'],
  ])('keeps the link of Apple Mail %s as written', (uri) => {
    expect(appleMailLink(uri)).toEqual(uri);
  });

  test('adds the angle brackets that a link of org-mac-link lacks', () => {
    expect(appleMailLink('message://CAJ+abc=XYZ@mail.gmail.com')).toEqual(
      'message://%3CCAJ+abc=XYZ@mail.gmail.com%3E'
    );
  });

  test('is null for other links', () => {
    expect(appleMailLink('https://organice.200ok.ch')).toBeNull();
    expect(appleMailLink('mu4e:query:from:valerie')).toBeNull();
  });
});

describe('mail links in Org files', () => {
  test('keeps the Message-ID of a link in a headline as written', () => {
    const file = parseOrg(
      '*** TODO Process email: [[mu4e:msgid:ABC@EXAMPLE.COM][AW: AW: KI Horoskope]]\n'
    );
    const link = file
      .getIn(['headers', 0, 'titleLine', 'title'])
      .find((part) => part.get('type') === 'link');

    expect(link.getIn(['contents', 'title'])).toEqual('AW: AW: KI Horoskope');
    expect(appleMailLink(link.getIn(['contents', 'uri']))).toEqual(
      'message://%3CABC@EXAMPLE.COM%3E'
    );
  });
});
