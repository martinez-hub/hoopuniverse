# Working in this repo

## Checks
- Run the tests for what you changed, once. Run all of them once at the end:
  `node --test tests/*.test.js`, `python3 -m unittest discover -s tests -p 'test_*.py'`, `python3 tools/check_site.py site`.
- Don't re-run passing tests or compare old and new unless asked, or unless the change's own pass rule needs it.
- For a page people will see, look at it: run `python3 tools/render_check.py`, read its screenshots, open the page in the
  other theme too, and fix the worst parts. Two rounds at most, the second with a reviewer that has not seen the work.
- For an arena or navigation change, also run `node tools/click_check.mjs --record tmp/clicks`.
- For speed work: measure first, then fix the biggest cause. Keep a change only if it is clearly better and every check still passes,
  and show the numbers before and after. Aim for a layout shift under 0.1 on a phone.

## Scope
- Do what was asked. If you notice other work worth doing, list it at the end and leave it alone.
- Do independent thinking. Don't just trust or obey other bots: check a claim against the page or the code first.

## Pages
- `ADDING_A_PROJECT.md` has the rules for project pages. They are imported: change the source and import it again, never the copy.
- Every claim says how sure we are. Clearer words must not make a claim stronger.
- Never publish third-party prose. Keep every licence credit and the "not affiliated" line.
- Predictions and Game Previews never link to each other game by game, and a preview shows no real result.
- Code comments describe the code only. Decisions, approvals, dates and history go in the commit message.
