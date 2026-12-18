# Adding a project to Hoop Universe

1. **Folder.** Put the project in `site/projects/<slug>/` with an `index.html`.
   - Copy only the page and the files it loads: never results tables, audits, notes or work files.
   - Links inside it are relative.
2. **Registry.** Add one entry to `site/projects.json`: `slug`, `title`, a one-line `blurb`, a relative `href` (`projects/<slug>/`), `status` (`live` or `experimental`) and `added` (YYYY-MM-DD).
3. **Claim.** The page says plainly what it shows and how sure we are. Anything still being tested is `experimental` and says what the test found.
4. **Data.** Note each data source's licence or terms, and add a credit line to `site/about/index.html`. Never publish third-party prose (ESPN notes, articles).
5. **Shell.** Use the shared nav and footer (`../../assets/hu.css`, `hu.js`), so the "not affiliated" line is on the page.
6. **Checks, all green:**
   - `node --test tests/*.test.js`
   - `python3 -m unittest discover -s tests -p 'test_*.py'`
   - `python3 tools/check_site.py site`
   - `tools/render_check.py`: 0 console errors at 1280 and 390 px, and the screenshots look right
7. **Ship.** Open a branch and a PR; it goes live when merged to `main`.
