/* global __dirname, Buffer */

import fs from 'fs';
import path from 'path';

// Chrome only offers to install a PWA (Android home screen, address bar
// icon) when the web app manifest meets its installability criteria and
// a service worker with a fetch handler is registered. Firefox, which
// offered an install shortcut for organice while Chrome did not
// (issue #904), only needs a manifest. These tests guard the manifest
// against regressions that would silently lose the Chrome install
// prompt again.

const publicDir = path.join(__dirname, '..', 'public');
const manifest = JSON.parse(fs.readFileSync(path.join(publicDir, 'manifest.json'), 'utf8'));

// Actual pixel dimensions of an image file, without decoding it:
// PNG stores width/height in its IHDR header, ICO in its directory entries.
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
    const width = buffer[entry] || 256;
    const height = buffer[entry + 1] || 256;
    return `${width}x${height}`;
  });
};

describe('web app manifest (Chrome PWA installability)', () => {
  test('has a name, start_url, scope containing start_url, and an installable display mode', () => {
    expect(manifest.name || manifest.short_name).toBeTruthy();
    expect(manifest.start_url).toBeTruthy();
    expect(manifest.display).toBe('standalone');
    expect(manifest.prefer_related_applications).not.toBe(true);

    const scope = manifest.scope || '/';
    expect(manifest.start_url.startsWith(scope)).toBe(true);
    // An explicit id keeps the installed app's identity stable even if
    // start_url changes later (it defaults to start_url).
    expect(manifest.id).toBeTruthy();
    expect(manifest.id.startsWith(scope)).toBe(true);
  });

  test('includes 192px and 512px PNG icons usable for installation', () => {
    const purposes = (icon) => (icon.purpose || 'any').split(/\s+/);
    const hasUsableIcon = (size) =>
      manifest.icons.some(
        (icon) => icon.sizes === size && icon.type === 'image/png' && purposes(icon).includes('any')
      );

    expect(hasUsableIcon('192x192')).toBe(true);
    expect(hasUsableIcon('512x512')).toBe(true);
  });

  test('includes a maskable icon for Android adaptive icons', () => {
    const maskable = manifest.icons.filter((icon) =>
      (icon.purpose || '').split(/\s+/).includes('maskable')
    );
    expect(maskable.length).toBeGreaterThan(0);
    expect(maskable.some((icon) => icon.sizes === '512x512')).toBe(true);
  });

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

  test('index.html links the static manifest file, not a blob URL', () => {
    const indexHtml = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
    expect(indexHtml).toMatch(/<link rel="manifest" href="\.\/manifest\.json" \/>/);
  });

  test('service worker registers a fetch handler that responds to requests', () => {
    const serviceWorker = fs.readFileSync(path.join(publicDir, 'service-worker.js'), 'utf8');
    expect(serviceWorker).toMatch(/addEventListener\('fetch',/);
    expect(serviceWorker).toMatch(/respondWith\(/);
  });
});
