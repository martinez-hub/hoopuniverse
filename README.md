# Hoop Universe

Basketball projects: daily NBA predictions, simulated game previews and more.
Live at https://martinez-hub.github.io/hoopuniverse/.

The site is static (`site/`), deployed by `.github/workflows/deploy.yml` on every push to `main`.
Picks come from the nbaPredicts pipeline's public JSON at runtime.

## Check before pushing

    node --test tests/*.test.js
    python3 -m unittest discover -s tests -p 'test_*.py'
    python3 tools/check_site.py site

## Adding a project

See `ADDING_A_PROJECT.md`.

Not affiliated with the NBA or its teams. Predictions are for fun, not betting advice.
