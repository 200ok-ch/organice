import {
  attachmentPathWithSuffix,
  blobToBase64,
  findAvailableAttachmentPath,
} from './attachment_file_utils';

describe('Attachment file utilities', () => {
  test.each([
    ['/notes/photo.png', 2, '/notes/photo (2).png'],
    ['/photo', 3, '/photo (3)'],
    ['/notes/a.tar.gz', 2, '/notes/a.tar (2).gz'],
  ])('adds a numeric suffix to %s', (path, suffix, expected) => {
    expect(attachmentPathWithSuffix(path, suffix)).toBe(expected);
  });

  test('finds the first available attachment path', async () => {
    const fileExists = jest
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    await expect(findAvailableAttachmentPath('/notes/photo.png', fileExists)).resolves.toBe(
      '/notes/photo (3).png'
    );
  });

  test('encodes binary content without changing its bytes', async () => {
    const blob = new Blob([new Uint8Array([0, 137, 80, 78, 71, 255])]);
    const encoded = await blobToBase64(blob);
    const decoded = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));

    expect(Array.from(decoded)).toEqual([0, 137, 80, 78, 71, 255]);
  });
});
