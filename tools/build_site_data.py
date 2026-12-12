"""Build the dashboard's data/*.csv files from SenEye's intel tables.

Usage (from the SenEye site folder):
    python tools/build_site_data.py <path to tender-monitor/seneye>

Reads <seneye>/intel/*.csv and <seneye>/list_args.json and writes data/*.csv.
Standard library only.

What it does beyond copying columns:
  * keeps in-scope (core + adjacent) tenders published in 2025-26;
  * gives each buying entity one name and one account manager: tenders whose
    entity code is missing take the code that the same entity name has on its
    other tenders, and each code uses its most common name, so an entity is
    not split across two rows;
  * adds a JONEPS link to each tender, built from the tender's fn_goDetail
    arguments the same way harvest_awards.py opens the tender page.
"""
import csv
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("../tender-monitor/seneye")
INTEL = SRC / "intel"
OUT = Path(__file__).resolve().parent.parent / "data"
IN_SCOPE = {"core", "adjacent"}
YEARS = {"2025", "2026"}
JONEPS = "https://www.joneps.gov.jo"


def read(name):
    with open(INTEL / name, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def write(name, rows, cols):
    OUT.mkdir(exist_ok=True)
    with open(OUT / name, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore", lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    print(f"  {name}: {len(rows)} rows")


def num(v):
    try:
        return float(str(v).replace(",", ""))
    except ValueError:
        return 0.0


def fmt(v):
    return ("%.2f" % v).rstrip("0").rstrip(".") if v else "0"


def shell_page(a):
    categ, method, t1 = a[3], a[6], a[7]
    if categ == "EP1313":
        return "MedicineDetails.do"
    if categ == "EP1312" or method in ("EP0022", "EP5021"):
        return "WorkDetails.do"
    if categ == "EP1311":
        return "GoodsDetails.do" if t1 == "EP0011" else "ServiceDetails.do"
    return "WorkUnspscDetails.do"


def joneps_url(args, tender_no):
    a = args.get(tender_no)
    if not a or len(a) < 8:
        return ""
    return (f"{JONEPS}/ep/invt/{shell_page(a)}?tendNo={a[0]}&tendSeq={a[1]}&frameworkAgreementSeq={a[2]}"
            f"&tendCategCd={a[3]}&workType={a[4]}&intrlLocalTypeCd={a[5]}&tendMthodCd={a[6]}"
            f"&invtYn=Y&searchConditions=")


def main():
    args_path = SRC / "list_args.json"
    args = json.load(open(args_path, encoding="utf-8")) if args_path.exists() else {}
    tenders = read("tenders.csv")

    # one name and account manager per entity
    name_codes = defaultdict(Counter)
    code_names = defaultdict(Counter)
    code_ams = defaultdict(Counter)
    name_ams = defaultdict(Counter)
    for r in tenders:
        name, code, am = r["entity"].strip(), r["entity_code"].strip(), r["account_manager"].strip()
        if am and am != "Unassigned":
            name_ams[name][am] += 1
        if code:
            name_codes[name][code] += 1
            code_names[code][name] += 1
            if am and am != "Unassigned":
                code_ams[code][am] += 1

    def canon(name, code="", am=""):
        name = (name or "").strip()
        code = (code or "").strip() or (name_codes[name].most_common(1)[0][0] if name_codes[name] else "")
        if code and code_names[code]:
            name = code_names[code].most_common(1)[0][0]
            if code_ams[code]:
                am = code_ams[code].most_common(1)[0][0]
        if (not am or am == "Unassigned") and name_ams[name]:
            am = name_ams[name].most_common(1)[0][0]
        return name, code, am or "Unassigned"

    # tenders
    t_out, info = [], {}
    for r in tenders:
        if r["fit"] not in IN_SCOPE or r["year"] not in YEARS:
            continue
        name, code, am = canon(r["entity"], r["entity_code"], r["account_manager"])
        row = dict(r, entity=name, entity_code=code, account_manager=am, joneps_url=joneps_url(args, r["tender_no"]))
        t_out.append(row)
        info[r["tender_no"]] = row
    t_out.sort(key=lambda r: r["published"], reverse=True)
    write("tenders.csv", t_out, ["tender_no", "published", "year", "title", "entity", "account_manager", "fit", "area",
                                 "awarded_value", "winners", "seniors_it", "bidders", "partner_brands", "other_brands",
                                 "partner_work", "status", "joneps_url"])

    # coverage per entity, 2025-26
    lines = read("award_lines.csv")
    winners = defaultdict(Counter)
    for ln in lines:
        t = info.get(ln["tender_no"])
        if t and ln["winner"]:
            winners[t["entity"]][ln["winner"]] += 1
    cats = {}
    for r in read("coverage.csv"):
        cats.setdefault(canon(r["entity"], r["entity_code"])[0], (r["category"], r["named_account"]))
    cov = {}
    for t in t_out:
        c = cov.setdefault(t["entity"], {"entity": t["entity"], "account_manager": t["account_manager"],
                                         "category": cats.get(t["entity"], ("", ""))[0],
                                         "named_account": cats.get(t["entity"], ("", ""))[1],
                                         "it_tenders": 0, "core_tenders": 0, "awarded_value": 0.0,
                                         "seniors_it_bids": 0, "seniors_it_wins": 0})
        c["it_tenders"] += 1
        c["core_tenders"] += t["fit"] == "core"
        c["awarded_value"] += num(t["awarded_value"])
        c["seniors_it_bids"] += t["seniors_it"] != ""
        c["seniors_it_wins"] += t["seniors_it"] == "won"
    for c in cov.values():
        c["main_winner"] = winners[c["entity"]].most_common(1)[0][0] if winners[c["entity"]] else ""
        c["awarded_value"] = fmt(round(c["awarded_value"], 2))
    write("coverage.csv", sorted(cov.values(), key=lambda c: -num(c["awarded_value"])),
          ["entity", "account_manager", "category", "named_account", "it_tenders", "core_tenders", "awarded_value",
           "seniors_it_bids", "seniors_it_wins", "main_winner"])

    # renewals (the page picks the next 12 months itself)
    ren = []
    for r in read("renewal_forecast.csv"):
        name, _, am = canon(r["entity"], "", r["account_manager"])
        ren.append(dict(r, entity=name, account_manager=am, joneps_url=joneps_url(args, r["tender_no"])))
    write("renewals.csv", ren, ["tender_no", "expected_tender", "expected_expiry", "entity", "account_manager", "title",
                                "area", "brand", "partner_brand", "term_months", "term_source", "last_value",
                                "incumbent", "seniors_it_incumbent", "joneps_url"])

    # Seniors IT's own bids
    sit = []
    for r in read("seniors_it.csv"):
        sit.append(dict(r, entity=canon(r["entity"])[0], joneps_url=joneps_url(args, r["tender_no"])))
    write("seniors_it.csv", sit, ["tender_no", "title", "entity", "area", "bidders", "our_price_rank",
                                  "gap_to_winner_pct", "result", "winners", "lost_while_cheapest", "joneps_url"])

    # competitors: build_intel already counts core + adjacent tenders only
    write("competitors.csv", read("competitors.csv"),
          ["company_no", "name", "bid_tenders", "won_tenders", "win_rate", "won_value", "won_value_2025_26",
           "beat_seniors_it", "top_brands", "top_areas", "top_entities", "is_seniors_it"])

    # installed base, merged where an entity had been split
    ib = {}
    for r in sorted(read("installed_base.csv"), key=lambda r: r["last_purchase"]):
        name, _, am = canon(r["entity"], r["entity_code"], r["account_manager"])
        k = (name, r["area"], r["brand"])
        if k in ib:
            o = ib[k]
            o["purchases"] = str(int(num(o["purchases"]) + num(r["purchases"])))
            o["total_value"] = fmt(round(num(o["total_value"]) + num(r["total_value"]), 2))
            o.update(last_purchase=r["last_purchase"], last_product=r["last_product"], incumbent=r["incumbent"],
                     last_tender=r["last_tender"])
        else:
            ib[k] = dict(r, entity=name, account_manager=am)
    write("installed_base.csv", list(ib.values()),
          ["entity", "account_manager", "area", "brand", "partner_brand", "last_purchase", "purchases", "total_value",
           "last_product", "incumbent", "last_tender"])


if __name__ == "__main__":
    main()
