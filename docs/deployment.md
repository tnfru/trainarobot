# Publishing the site

The site is a folder of finished files. Any web server that delivers files can host it, as
long as the site sits at the root of its address. It needs no configuration, no database
and no secrets.

```bash
npm ci
npm run build    # writes dist/client
npm start        # shows the folder on http://localhost:3000
```

`npm start` runs [`static-server.mjs`](../scripts/static-server.mjs), a small file server
for local use. It follows the rules of GitHub Pages: a folder answers with its
`index.html`, and an unknown address answers with `404.html`. The browser tests use it too.

## GitHub Pages

[`pages.yml`](../.github/workflows/pages.yml) builds the site on every push to `main` and
publishes it on `trainarobot.run`. Updates that Dependabot merges by itself start it
through `dependabot-merge.yml`. It runs only in the repository `tnfru/trainarobot`. In
any other copy both jobs are skipped.

The repository needs these settings once:

1. **Settings > Pages > Source:** "GitHub Actions".
2. **Settings > Pages > Custom domain:** `trainarobot.run`, with "Enforce HTTPS". GitHub
   ignores a `CNAME` file when a workflow publishes the site.
3. **DNS:** `trainarobot.run` points directly at GitHub Pages. At Cloudflare the records
   need "DNS only". With its proxy on, Cloudflare would process every visitor's IP address,
   and the privacy page would be wrong.

The workflow stops before the build if the domain is missing. Under
`tnfru.github.io/trainarobot/` the pages would not find their files.

## Old addresses

- Addresses without the last slash, such as `/lab`, redirect to the folder.
- `/impressum` and `/contact` forward to the imprint on lars.ai with a meta tag.
- Older replay links look like `/replay/3-42-turtlebot3#…`. No file has that name, so
  GitHub Pages answers with `404.html`. A script there opens the run on `/replay/`.
