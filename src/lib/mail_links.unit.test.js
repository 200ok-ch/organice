import { messageIdOfLink, appleMailLink } from './mail_links';
import { parseOrg } from './parse_org';

describe('messageIdOfLink', () => {
  const id = 'GV0P278MB0356F542@GV0P278MB0356.CHEP278.PROD.OUTLOOK.COM';

  test.each([
    ['mu4e', `mu4e:msgid:${id}`],
    ['notmuch', `notmuch:id:${id}`],
    ['notmuch with a quoted id', `notmuch:id:"${id}"`],
    ['Gnus', `gnus:nnimap+work:INBOX#${id}`],
    ['Gnus with an escaped id', `gnus:INBOX#${encodeURIComponent(id)}`],
    ['Wanderlust', `wl:%INBOX#${id}`],
    ['Wanderlust with an imap-uw MH folder', `wl:%#mh/inbox#${id}`],
    ['MH-E', `mhe:+inbox#${id}`],
    ['Rmail', `rmail:~/RMAIL#<${id}>`],
    ['Mew', `mew:+inbox#${id}`],
    ['Mew without a folder', `mew:#${id}`],
    ['VM', `vm:~/Mail/inbox#${id}`],
    ['VM with IMAP', `vm-imap:work:INBOX#${id}`],
    ['Apple Mail', `message://%3C${id}%3E`],
    ['Apple Mail in lower case', `message://%3c${id}%3e`],
    ['Apple Mail without slashes', `message:%3C${id}%3E`],
    ['org-mac-link', `message://${id}`],
    ['mid', `mid:${id}`],
    ['mid with a content id', `mid:${id}/part1@example.com`],
    ['ThunderLink', `thunderlink://messageid=${id}`],
  ])('finds the Message-ID of a %s link', (_, uri) => {
    expect(messageIdOfLink(uri)).toEqual(id);
  });

  test.each([
    ['a mu4e query', 'mu4e:query:from:valerie'],
    ['a notmuch thread', 'notmuch:thread:0000000000001234'],
    ['a notmuch search', 'notmuch-search:tag:inbox'],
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
});

describe('appleMailLink', () => {
  test('is a message: link with the Message-ID in angle brackets', () => {
    expect(appleMailLink('mu4e:msgid:abc+d/e=@example.com')).toEqual(
      'message://%3Cabc%2Bd%2Fe%3D@example.com%3E'
    );
  });

  test('is null for other links', () => {
    expect(appleMailLink('https://organice.200ok.ch')).toBeNull();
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
