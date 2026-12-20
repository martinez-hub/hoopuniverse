# Hoop Universe

Basketball projects: daily NBA predictions, simulated game previews and more.
Live at https://martinez-hub.github.io/hoopuniverse/.

The site is static (`site/`), deployed by `.github/workflows/deploy.yml` on every push to `main`.
Picks come from the nbaPredicts pipeline's public JSON at runtime.

## Check before pushing

    node --test tests/*.test.js
    python3 -m unittest discover -s tests -p 'test_*.py'
    python3 tools/check_site.py site

`site/404.html` is served for a missing path at any depth, so its links are absolute and start with the Pages base,
`PAGES_BASE` in `tools/check_site.py` (`/hoopuniverse/`). On a custom domain the base is `/`: change `PAGES_BASE`
and `BASE` in `tools/click_check.mjs` (a test checks that the two match), and `check_site.py` then lists every 404
link to update.

For any arena or navigation change, also run the click-through check and share its recordings with the reviewer.
It needs Chrome, so it does not run in CI:

    node tools/click_check.mjs --record tmp/clicks

## Adding a project

See `ADDING_A_PROJECT.md`.

Not affiliated with the NBA or its teams. Predictions are for fun, not betting advice.
