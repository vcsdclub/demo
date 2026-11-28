# demo.vcsdclub.org

Interactive security demos from the VCSD Software Development Club, served at
<https://demo.vcsdclub.org>.

Every demo is **100% static and simulated**. There is no backend. The "servers",
"shells" and "files" are fake, hardcoded in client-side JavaScript, and nothing
is ever executed.

## Demos

| Path | Demo |
| --- | --- |
| [`/rce`](https://demo.vcsdclub.org/rce/) | **One Semicolon.** Command injection → RCE. Seven missions, a guided animation, and the fix. |

## Layout

```text
index.html        demo list
404.html          not-found page
assets/           shared Win95 theme (style.css) and favicon
rce/index.html    the RCE demo page
rce/shell.js      fake server: sh-like parser, fake commands, fake filesystem
rce/challenge.js  the seven missions, hints, progress (localStorage)
rce/watch.js      the "Watch it happen" step-by-step animation
rce/views.js      shared rendering helpers
CNAME             custom domain for GitHub Pages
.nojekyll         serve files as-is
```

No framework and no build step. Plain HTML, CSS and ES modules.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000/rce/
```

ES modules need a server, so opening the file directly won't work.

## Deploy

GitHub Pages deploys `main` from the repository root. Push to `main` and the
site updates within a minute or two.

## Ethics

Only test systems you own, or have written permission to test.
