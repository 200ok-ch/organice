/* global __dirname, Buffer */

import fs from 'fs';
import path from 'path';

const publicDir = path.join(__dirname, '..', 'public');
const manifest = JSON.parse(fs.readFileSync(path.join(publicDir, 'manifest.json'), 'utf8'));

// Pixel dimensions without decoding the image: PNG stores them in its
// IHDR header, ICO in its directory entries (0 means 256).
const imageSizes = (filePath) => {
  const buffer = fs.readFileSync(filePath);
  const isPng = buffer
    .subarray(0, 8)
    .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (isPng) {
    return [`${buffer.readUInt32BE(16)}x${buffer.readUInt32BE(20)}`];
  }
  const count = buffer.readUInt16LE(4);
  return Array.from({ length: count }, (_, index) => {
    const entry = 6 + index * 16;
    return `${buffer[entry] || 256}x${buffer[entry + 1] || 256}`;
  });
};

describe('web app manifest', () => {
  test('every icon exists and its declared sizes match the actual image', () => {
    manifest.icons.forEach((icon) => {
      const filePath = path.join(publicDir, icon.src.replace(/^\.\//, ''));
      expect(fs.existsSync(filePath)).toBe(true);

      const actualSizes = imageSizes(filePath);
      icon.sizes.split(/\s+/).forEach((declaredSize) => {
        expect(actualSizes).toContain(declaredSize);
      });
    });
  });

  // Chrome does not offer to install a PWA whose manifest is a blob URL
  // generated at runtime (issues #904, #1006).
  test('index.html links the static manifest file', () => {
    const indexHtml = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
    expect(indexHtml).toMatch(/<link\s+rel="manifest"\s+href="\.\/manifest\.json"/);
  });
});
