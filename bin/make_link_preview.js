#!/usr/bin/env node

/* eslint-env node */

// Makes the picture that chats and social networks show next to a link to the
// landing page. It is the top of the page itself, without the menu and the
// buttons. Run it after changing that part, and commit the result:
//
//   bin/compile_site.sh && bin/make_link_preview.js && bin/compile_site.sh

const fs = require('fs');
const http = require('http');
const path = require('path');
const { chromium } = require('@playwright/test');

const site = path.join(__dirname, '../site');
const types = { '.html': 'text/html', '.css': 'text/css', '.svg': 'image/svg+xml' };

const style = `
  nav, footer, main > section:not(.gradient-banner), .gradient-banner .btn,
  .gradient-banner p { display: none !important; }
  .gradient-banner { height: 630px; padding: 0 !important; display: flex; align-items: center; }
  .gradient-banner::before { border-radius: 0 !important; width: 100% !important; left: 0 !important;
    height: 100% !important; top: 0 !important; transform: none !important; }
  h1 { font-size: 60px !important; line-height: 1.2 !important; margin: 0 !important; }
  .brand { display: flex; align-items: center; gap: 16px; margin-bottom: 28px;
    color: #fff; font-size: 40px; font-weight: 600; }
  .brand img { width: 84px; height: 84px; padding: 10px; border-radius: 50%; background: #fdf6e3; }
`;

(async () => {
  const server = http.createServer((request, response) => {
    const file = path.join(site, 'public', path.normalize(request.url));
    if (!fs.existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': types[path.extname(file)] || '' });
    fs.createReadStream(file).pipe(response);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.goto(`http://127.0.0.1:${server.address().port}/home.html`);
  await page.addStyleTag({ content: style });
  await page.evaluate(() => {
    const brand = document.createElement('div');
    brand.className = 'brand';
    brand.append(document.querySelector('.navbar-brand img').cloneNode(), 'organice');
    document.querySelector('h1').before(brand);
    return document.fonts.ready;
  });
  await page.waitForLoadState('networkidle');
  await page.screenshot({
    path: path.join(site, 'assets/images/link-preview.jpg'),
    type: 'jpeg',
    quality: 90,
  });
  await browser.close();
  server.close();
})();
