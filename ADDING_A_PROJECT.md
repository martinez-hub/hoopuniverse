# Adding a project to Hoop Universe

1. **Folder.** Put the project in `site/projects/<slug>/` with an `index.html`.
   - Copy only the page and the files it loads: never results tables, audits, notes or work files.
   - Links inside it are relative.
2. **Registry.** Add one entry to `site/projects.json`: `slug`, `title`, a one-line `blurb`, a relative `href` (`projects/<slug>/`), `status` (`live` or `experimental`) and `added` (YYYY-MM-DD).
3. **Claim.** The page says plainly what it shows and how sure we are. Anything still being tested is `experimental` and says what the test found.
4. **Data.** Note each data source's licence or terms, and add a credit line to `site/about/index.html`. Never publish third-party prose (ESPN notes, articles).
5. **Shell.** Import with `python3 tools/import_project.py imports/<slug>.json <source_dir>`. It copies the page and the files it loads, applies the recorded wording replacements, and adds the slim bar and footer styled by `site/assets/project-shell.css` (the "not affiliated" line is in the footer). Never load `hu.css` on an imported page. The source folder is passed on the command line and is never written into the repo.
6. **Checks, all green:**
   - `node --test tests/*.test.js`
   - `python3 -m unittest discover -s tests -p 'test_*.py'`
   - `python3 tools/check_site.py site`
   - `python3 tools/render_check.py`: the page's marker at 1280 px, 0 console errors, no horizontal overflow at 390 px (checked in a real 390 px iframe, scrollWidth <= clientWidth), and the screenshots in `tmp/shots` look right. `render_check.py` checks the page's `h1`; add a marker for the page to `render_check.py` only if its `h1` is drawn by script.
   - For any arena or navigation change (a new spot, the home page, the card, the chips, links in or out of the arena): `node tools/click_check.mjs --record tmp/clicks` (or `npm run click-check -- --record tmp/clicks`). It clicks and taps the arena with real mouse and touch input at 1280 px and 390 px: every glow, a drag each way, Back, every chip, a card's Enter link and Back, the "running slowly" note never covering the way back, and a quick tap while the page is busy. It must end with `click_check: ok`. WebGL is drawn on the GPU; `--swiftshader` draws it on the CPU as `render_check.py` does, which on a busy Mac is too slow for the check's time limits (a diagnostic only). Share the recordings it writes with the reviewer: `tmp/clicks/click_check_1280.mp4`, `click_check_390.mp4` and `click_check_a_390.gif` (drag them into the PR description on github.com; the `gh` CLI cannot upload them). It needs Chrome, so it does not run in CI.
7. **Ship.** Open a branch and a PR; it goes live when merged to `main`.

**Game Previews are different:** they are never imported or committed. The Mac publisher uploads one tarball per game and `manifest.json` to the `previews-live` release; the deploy's build job runs `tools/fetch_previews.py`, which checks each tarball (size, sha256, flat member names, the `check_site.py` rules) and unpacks it into `site/previews/<date>/<id>/`. Only `site/previews/index.html` and `site/assets/previews.js` are in git; the fetched folders and `site/previews/manifest.json` are git-ignored. `python3 tools/render_check.py --previews <stage folder>` checks the index and one staged preview locally.
