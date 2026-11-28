# demo.vcsdclub.org

Interactive demos from VCSD Software Development Club meetings, served at
<https://demo.vcsdclub.org>.

The club picks a new theme every school year, and demos are grouped by that
theme on the landing page.

## Demos

### 2026–27: Cybersecurity and Systems

| Path | Demo |
| --- | --- |
| [`/rce/`](https://demo.vcsdclub.org/rce/) | **One Semicolon.** Command injection → remote code execution. Seven missions, a step-by-step animation, and the fix. |

## Layout

```text
index.html     landing page, demos grouped by club year and theme
404.html       not-found page
assets/        shared theme (style.css) and favicon, used by every page
<demo>/        one folder per demo, served at demo.vcsdclub.org/<demo>/
CNAME          custom domain for GitHub Pages
.nojekyll      serve files as-is, no Jekyll processing
```

Each demo folder holds its own `index.html` plus any CSS and JS it needs.
For example, `rce/` contains:

```text
rce/index.html    the page
rce/rce.css       styles for this demo only
rce/main.js       entry point
rce/shell.js      fake server: sh-like parser, fake commands and filesystem
rce/challenge.js  the seven missions, hints, saved progress
rce/watch.js      the "Watch it happen" animation
rce/views.js      rendering helpers
```

No framework and no build step: plain HTML, CSS and ES modules.

## Add a demo

1. Create a folder with a short, permanent name, for example `sql/`. The
   folder name is the URL, and URLs end up on QR codes and slides, so don't
   rename or nest it later.
2. Add `sql/index.html`. Link `/assets/style.css` for the shared Win95 look,
   and put demo-only styles and scripts in the same folder.
3. Use absolute paths (`/assets/...`, `/sql/...`) so the page works with or
   without a trailing slash.
4. Add a card to `index.html` under the current year's section. Start a new
   `<section class="theme-year">` when the club theme changes.
5. Add a row to the table above.

Every demo must run entirely in the browser. Security demos simulate the
vulnerable system with fake, hardcoded output and never execute anything.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000/
```

ES modules need a server, so opening the files directly won't work.

## Deploy

GitHub Pages deploys `main` from the repository root. Push to `main`, and the
site updates in a minute or two. DNS for `demo.vcsdclub.org` is managed in
Cloudflare.

## Ethics

Only test systems you own, or have written permission to test.
