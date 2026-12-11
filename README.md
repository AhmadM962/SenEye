# SenEye

SenEye is a market intelligence dashboard for Jordan's public-sector IT tenders, built for Seniors IT. It reads JONEPS data (2025–26, with competitor history since 2018) and shows:

- Headline figures for in-scope tenders, awarded value, buying entities and Seniors IT bids
- A renewal radar of licences and support contracts expected to come up in the next 12 months
- Awarded value by solution area
- Seniors IT's own bid record on JONEPS
- Entity coverage, competitors and each entity's installed base
- The latest in-scope tenders

Every section can be filtered by account manager. The selection is kept in the page address (`?am=...`), so a link opens on the same view.

## Live site

Published with GitHub Pages from the `main` branch.

## Files

- `index.html` — the page
- `assets/style.css`, `assets/app.js` — styling and the code that draws each section (uses [d3](https://d3js.org) from a CDN)
- `data/*.csv` — the data snapshot the page reads

## Updating the data

The CSV files in `data/` are produced by SenEye's Python scripts (`build_intel.py` and the harvesting scripts), which are not in this repository yet and can be added later. To refresh the site, replace the CSV files with new exports and push to `main`; GitHub Pages republishes automatically.

## Notes

Fit comes from Seniors IT's portfolio profile: **core** = a solution area Seniors IT sells or a partner brand; **adjacent** = other IT infrastructure or cyber. Award values come from final award decisions. Renewal dates whose term was not stated assume a yearly cycle. Account manager groups are provisional.
