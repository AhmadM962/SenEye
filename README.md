# SenEye

SenEye is a market intelligence dashboard for Jordan's public-sector IT tenders, built for Seniors IT. It reads JONEPS data (2025–26, with competitor history since 2018) and shows:

- A top bar that jumps to each section and highlights the one in view, with the account manager filter and a light/dark theme button
- A headline banner with the figures for in-scope tenders, awarded value, buying entities, Seniors IT bids and renewals due
- Five things for sales: a card per insight section with its headline figure and one sentence, linked to the section
- A renewal radar: renewals per month for the next 12 months, and the contracts behind them
- Competition: how many companies bid, low-competition tenders, and which buyers are slow to award or cancel often
- Pricing: how far below the other bids winners price, winning unit price against rivals by brand, and a searchable price book of awarded items
- Brand locks: which entities write specs around one brand without "or equivalent", and which brand
- Our bids: Seniors IT's bid record, how far each bid sat above the cheapest, and why each lost bid was lost
- Head to head: the companies Seniors IT meets most, who priced lower, their win rates and the brands they win with
- The market: tenders published per month (core and adjacent), and awarded value and tender counts by solution area
- Top entities by awarded value, and which entities have core tenders but no Seniors IT bid
- Competitors by value won, entities' installed base, and every in-scope tender
- Outside JONEPS: in-scope tenders since 2023 that entities published only on their own websites (live pages, site archives and Wayback Machine copies), from `outside.csv`

Each section opens with a one-sentence takeaway and its charts; the method notes sit behind "About this data" and the tables behind a "Show …" button, so the page reads as summary first, detail on demand. Every chart title has a (?) that explains how to read the chart, on hover or tap.

The look is black and red to match Seniors IT, with the SenEye logo in the top bar, the banner and the browser tab (`assets/logo-*.png`, `assets/favicon.png`). In charts, red marks Seniors IT, its partner brands and openings, and grey marks everything else.

The page follows the device's light or dark setting until someone presses the theme button; that choice is then remembered in the browser.

Each table can be searched, sorted by clicking a column, filtered, and expanded with Show more. Each tender number links to the tender's page on JONEPS; where the data has no link, clicking the number copies it.

The account manager filter applies to every figure that belongs to an entity; Seniors IT's own bids, head to head and competitors are shown in full. The selection is kept in the page address (`?am=...`), so a link opens on the same view.

## Live site

Published with GitHub Pages from the `main` branch.

## Files

- `index.html` — the page
- `assets/style.css`, `assets/app.js` — styling and the code that draws each section (uses [d3](https://d3js.org) from a CDN)
- `data/*.csv` — the data snapshot the page reads

## Updating the data

The CSV files in `data/` come from SenEye's intel tables (`seneye/intel/`, built by `build_intel.py`) and harvested tables (`seneye/data/`: bids, bid items, award lines, technical evaluation and tender documents) in the tender-monitor project. To refresh the site after a new run:

```
python tools/build_site_data.py C:\tender-monitor\seneye
```

Then commit the changed files in `data/` and push to `main`; GitHub Pages republishes automatically. The script keeps 2025–26 core and adjacent tenders, gives each entity one name and account manager, adds a JONEPS link to each tender from `list_args.json`, and builds the insight tables: `prices.csv`, `price_tenders.csv`, `head_to_head.csv`, `brand_specs.csv`, `buyers.csv` and `outside.csv` (from `seneye/data/notices.csv`, made by `harvest_archive.py`), plus the "why" columns in `seniors_it.csv`. Partner brands are read from `profile.yaml`.

## Notes

Fit comes from Seniors IT's portfolio profile: **core** = a solution area Seniors IT sells or a partner brand; **adjacent** = other IT infrastructure or cyber. Award values come from final award decisions. Renewal dates whose term was not stated assume a yearly cycle. Account manager groups are provisional.
