# Publishing the website

`website/pycmd-website.zip` is the whole site, ready for Cloudflare Pages (project `pycmd`):

- `index.html` - the home page (source: `website/home/index.html`)
- `_worker.js` - the PyCmd accounts API at `/api/v1/*` (source: `website/lib/pycmd-api.js`,
  inlined) and the page for every other address.

Rebuild it after changing either source: `python3 tools/make_website_zip.py`.

## Publish

Cloudflare dashboard > Workers & Pages > `pycmd` > Create deployment (upload) > drop the zip
(or the unzipped `website/site/` folder) > Deploy. The D1 database stays bound as `pycmddata1`
(Settings > Bindings) - nothing to change.

## Check

- https://pycmd.pages.dev/api/v1/health answers `{"ok":true,...,"database":true}` - the apps'
  sign-in depends on it.
- The home page loads, the download cards show version numbers.

Tested before shipping: the zip under Cloudflare's own runtime (wrangler pages dev, local D1) -
health, username, sign-up, sign-in, wrong password, me, progress save/read, sign-out refusal,
account delete, the page and unknown paths; and the page in Chromium (`tools/test_website_home.js`).
