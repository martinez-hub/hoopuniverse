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
   - `python3 tools/render_check.py`: the page's marker at 1280 px, 0 console errors, no horizontal overflow at 390 px (checked in a real 390 px iframe, scrollWidth <= clientWidth), and the screenshots in `tmp/shots` look right. Add the page's marker to `render_check.py`.
7. **Ship.** Open a branch and a PR; it goes live when merged to `main`.
