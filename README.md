# SenEye

SenEye is a market intelligence dashboard for Jordan's public-sector IT tenders, built for Seniors IT. It reads JONEPS data (2025–26, with competitor history since 2018) and shows:

- A top bar that jumps to each section and highlights the one in view, with the account manager filter
- Headline figures for in-scope tenders, awarded value, buying entities, Seniors IT bids and renewals due
- A renewal radar: renewals per month for the next 12 months, and the contracts behind them
- The market: tenders published per month (core and adjacent), and awarded value and tender counts by solution area
- Seniors IT's own bid record on JONEPS, with won, lost and pending counts
- Top entities by awarded value, and which entities have core tenders but no Seniors IT bid
- Competitors by value won, entities' installed base, and every in-scope tender

Each table can be searched, sorted by clicking a column, filtered, and expanded with Show more. Each tender number links to the tender's page on JONEPS; where the data has no link, clicking the number copies it.

The account manager filter applies to the headline figures, renewals, market charts, entities, installed base and tenders. The selection is kept in the page address (`?am=...`), so a link opens on the same view.

## Live site

Published with GitHub Pages from the `main` branch.

## Files

- `index.html` — the page
- `assets/style.css`, `assets/app.js` — styling and the code that draws each section (uses [d3](https://d3js.org) from a CDN)
- `data/*.csv` — the data snapshot the page reads

## Updating the data

The CSV files in `data/` come from SenEye's intel tables (`seneye/intel/` in the tender-monitor project, built by `build_intel.py`). To refresh the site after a new run:

```
python tools/build_site_data.py C:\tender-monitor\seneye
```

Then commit the changed files in `data/` and push to `main`; GitHub Pages republishes automatically. The script keeps 2025–26 core and adjacent tenders, gives each entity one name and account manager, and adds a JONEPS link to each tender from `list_args.json`.

## Notes

Fit comes from Seniors IT's portfolio profile: **core** = a solution area Seniors IT sells or a partner brand; **adjacent** = other IT infrastructure or cyber. Award values come from final award decisions. Renewal dates whose term was not stated assume a yearly cycle. Account manager groups are provisional.
