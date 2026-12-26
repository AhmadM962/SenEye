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
import re
import statistics
import sys
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("../tender-monitor/seneye")
INTEL = SRC / "intel"
DATA = SRC / "data"
SENIORS_IT = "200123160"
OUT = Path(__file__).resolve().parent.parent / "data"
IN_SCOPE = {"core", "adjacent"}
YEARS = {"2025", "2026"}
JONEPS = "https://www.joneps.gov.jo"


def read(name):
    with open(INTEL / name, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def read_data(name):
    path = DATA / name
    if not path.exists():
        print(f"  (missing {path}, skipped)")
        return []
    with open(path, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


_CLIENTS = None


def _cnorm(t):
    t = re.sub(r"[\u064b-\u0652\u0640]", "", str(t or ""))
    for a, b in (("أ", "ا"), ("إ", "ا"), ("آ", "ا"), ("ى", "ي"), ("ة", "ه")):
        t = t.replace(a, b)
    return re.sub(r"\s+", " ", t).strip().lower()


def clients():
    """Existing Seniors IT clients (seneye/seniorsit_clients.csv, from seniorsit.me/clients)."""
    global _CLIENTS
    if _CLIENTS is None:
        path = SRC / "seniorsit_clients.csv"
        rows = list(csv.DictReader(open(path, encoding="utf-8-sig"))) if path.exists() else []
        _CLIENTS = ({r["entity_code"].strip() for r in rows if r["entity_code"].strip()},
                    {_cnorm(r["entity_name_ar"]) for r in rows if r.get("entity_name_ar")})
    return _CLIENTS


def is_client(r):
    codes, names = clients()
    if (r.get("entity_code") or "").strip() in codes:
        return True
    return any(_cnorm(r.get(k)) in names for k in ("entity", "budget_entity", "entity_name_joneps") if r.get(k))


def write(name, rows, cols):
    if "entity" in cols or "entity_code" in cols:  # flag existing Seniors IT clients everywhere
        cols = list(cols) + ([] if "client" in cols else ["client"])
        rows = [dict(r, client="yes" if is_client(r) else "") for r in rows]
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
                                 "partner_work", "status", "award_date", "deadline", "joneps_url"])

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
        ren.append(dict(r, entity=name, account_manager=am, joneps_url=joneps_url(args, r["tender_no"]),
                        successor_url=joneps_url(args, r.get("successor_no", ""))))
    write("renewals.csv", ren, ["tender_no", "expected_tender", "expected_expiry", "entity", "account_manager", "title",
                                "area", "brand", "partner_brand", "term_months", "term_source", "last_value",
                                "incumbent", "seniors_it_incumbent", "joneps_url", "stage", "term_assumed",
                                "successor_no", "successor_published", "successor_deadline", "successor_url"])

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

    meta(tenders)
    insights(args, canon, tenders)
    outside(canon)
    pipeline(canon)
    donors(canon)


# ---------------------------------------------------------------------------
# How fresh the data is (shown under the headline and in the footer)
# ---------------------------------------------------------------------------
def meta(tenders):
    rows = {"built": datetime.now(timezone(timedelta(hours=3))).date().isoformat()}  # Amman time
    live = SRC.parent / "joneps_data" / "harvest_live.csv"
    pubs, checks = [], []
    if live.exists():
        with open(live, encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                p, c = day(r.get("publication_date")), day(r.get("status_checked"))
                if p:
                    pubs.append(p)
                if c:
                    checks.append(c)
    else:
        pubs = [d for d in (day(r["published"]) for r in tenders) if d]
    if pubs:
        rows["joneps_published_to"] = max(pubs).isoformat()
    if checks:
        rows["joneps_status_checked"] = max(checks).isoformat()
    decided = [d for d in (day(r.get("award_date")) for r in tenders) if d]
    if decided:
        rows["awards_to"] = max(decided).isoformat()
    write("meta.csv", [{"key": k, "value": v} for k, v in rows.items()], ["key", "value"])


# ---------------------------------------------------------------------------
# Sales insights
# ---------------------------------------------------------------------------
BRANDS = [  # (text to look for in a manufacturer name, name to show)
    ("hewlett packard enterprise", "HPE"), ("hpe", "HPE"), ("aruba", "Aruba"), ("hewlett", "HP"), ("hp", "HP"),
    ("dell", "Dell"), ("lenovo", "Lenovo"), ("cisco", "Cisco"), ("huawei", "Huawei"), ("هواوي", "Huawei"),
    ("fortinet", "Fortinet"), ("palo alto", "Palo Alto"), ("sophos", "Sophos"), ("kaspersky", "Kaspersky"),
    ("trellix", "Trellix"), ("mcafee", "Trellix"), ("f5", "F5"), ("microsoft", "Microsoft"), ("oracle", "Oracle"),
    ("vmware", "VMware"), ("veeam", "Veeam"), ("juniper", "Juniper"), ("hikvision", "Hikvision"), ("dahua", "Dahua"),
    ("tp-link", "TP-Link"), ("tplink", "TP-Link"), ("fujitsu", "Fujitsu"), ("forcepoint", "Forcepoint"),
    ("brother", "Brother"), ("epson", "Epson"), ("canon", "Canon"), ("samsung", "Samsung"), ("apc", "APC"),
    ("schneider", "APC"), ("ibm", "IBM"), ("nutanix", "Nutanix"), ("red hat", "Red Hat"), ("check point", "Check Point"),
    ("checkpoint", "Check Point"), ("acronis", "Acronis"), ("cohesity", "Cohesity"), ("eset", "ESET"),
    ("trend micro", "Trend Micro"), ("riello", "Riello"), ("tableau", "Tableau"), ("umniah", "Umniah"),
    ("zain", "Zain"), ("orange", "Orange"), ("lg", "LG"), ("asus", "Asus"), ("acer", "Acer"), ("apple", "Apple"),
]
REASONS = {"الأرخص سعر والمطابق": "cheapest compliant bid", "أرخص المطابق": "cheapest compliant bid",
           "الوحيد والمطابق": "only compliant bid", "الوحيد": "only bid", "الأنسب": "best value (not cheapest)"}


def brand_name(raw):
    m = (raw or "").strip()
    low = m.lower()
    if not m:
        return ""
    if low in ("china", "prc", "الصين", "صيني", "صين") or "الصين" in m or low.startswith("china"):
        return "Unbranded (China)"
    if m in ("محلي", "محلية", "local"):
        return "Local make"
    for key, name in BRANDS:
        if (len(key) <= 3 and re.search(r"(?<![a-z])" + re.escape(key) + r"(?![a-z])", low)) or (len(key) > 3 and key in low):
            return name
    return m[:1].upper() + m[1:] if m.islower() else m


def partner_brands():
    path = SRC / "profile.yaml"
    names = set()
    if path.exists():
        for line in open(path, encoding="utf-8"):
            mm = re.match(r"\s*partners:\s*\[(.*)\]", line)
            if mm:
                names.update(x.strip() for x in mm.group(1).split(",") if x.strip())
    return names


def pct(a, b):
    return round((a / b - 1) * 100, 1) if a and b else ""


def median(xs):
    return statistics.median(xs) if xs else None


def day(s):
    s = (s or "").strip()
    for f in ("%Y-%m-%d", "%d/%m/%Y"):
        try:
            return datetime.strptime(s[:10], f).date()
        except ValueError:
            pass
    return None


def insights(args, canon, tenders):
    partners = partner_brands()
    partners_low = {p.lower() for p in partners}
    scope = {}
    for r in tenders:
        if r["fit"] in IN_SCOPE:
            name, code, am = canon(r["entity"], r["entity_code"], r["account_manager"])
            scope[r["tender_no"]] = dict(r, entity=name, account_manager=am, joneps_url=joneps_url(args, r["tender_no"]))
    bids = read_data("bids.csv")
    items = read_data("bid_items.csv")
    awards = read_data("awards.csv")
    tech = read_data("technical_evaluation.csv")
    docs = read_data("documents.csv")

    winners = defaultdict(set)
    reasons = defaultdict(Counter)
    for a in awards:
        winners[a["tender_no"]].add(a["winner_no"])
        reasons[a["tender_no"]][REASONS.get(a["reason"].strip(), "")] += 1
    by_tender = defaultdict(list)
    names = {}
    for b in bids:
        names[b["bidder_no"]] = b["bidder"]
        if num(b["offered_total"]) > 0:
            by_tender[b["tender_no"]].append(b)

    # 1a. price per awarded line, against the other bids on the same item
    item_bids = defaultdict(list)
    for it in items:
        p = num(it["unit_price_net"])
        if p > 0:
            item_bids[(it["tender_no"], it["item"])].append((it["bidder_no"], p))
    lines = []
    for a in awards:
        t = scope.get(a["tender_no"])
        if not t:
            continue
        price = num(a["unit_price"])
        offers = item_bids.get((a["tender_no"], a["item"]), [])
        others = [p for bn, p in offers if bn != a["winner_no"]]
        mine = [p for bn, p in offers if bn == a["winner_no"]]
        med = median(others)
        b = brand_name(a["manufacturer"])
        d = day(a["decision_date"])
        lines.append({
            "tender_no": a["tender_no"], "date": d.isoformat() if d else "", "entity": t["entity"],
            "account_manager": t["account_manager"], "area": t["area"], "brand": b,
            "partner_brand": b.lower() in partners_low, "product": a["product"].strip(),
            "spec": re.sub(r"\s+", " ", a["spec"]).strip()[:160], "quantity": fmt(num(a["quantity"])),
            "unit_price": fmt(price), "others_median": fmt(round(med, 2)) if med else "", "others_n": len(others),
            "vs_others_pct": pct(mine[0] if mine else price, med) if med else "", "winner": a["winner"],
            "joneps_url": t["joneps_url"]})
    lines.sort(key=lambda r: r["date"], reverse=True)
    write("prices.csv", lines, ["tender_no", "date", "entity", "account_manager", "area", "brand", "partner_brand",
                                "product", "spec", "quantity", "unit_price", "others_median", "others_n",
                                "vs_others_pct", "winner", "joneps_url"])

    # 1b. the winning bid against the other bids, per contested tender with one winner
    pt = []
    for tno, rows in by_tender.items():
        t = scope.get(tno)
        if not t or len(winners.get(tno, ())) != 1 or len(rows) < 2:
            continue
        wno = next(iter(winners[tno]))
        win = [num(r["offered_total"]) for r in rows if r["bidder_no"] == wno]
        others = [num(r["offered_total"]) for r in rows if r["bidder_no"] != wno]
        if not win or not others:
            continue
        reason = reasons[tno].most_common(1)[0][0] if reasons[tno] else ""
        pt.append({"tender_no": tno, "year": t["year"], "entity": t["entity"], "account_manager": t["account_manager"],
                   "area": t["area"], "bidders": len(rows), "winner": names.get(wno, ""), "winner_offer": fmt(win[0]),
                   "others_median": fmt(round(median(others), 2)), "lowest_other": fmt(min(others)),
                   "vs_median_pct": pct(win[0], median(others)), "lowest_won": win[0] <= min(others),
                   "reason": reason, "joneps_url": t["joneps_url"]})
    write("price_tenders.csv", pt, ["tender_no", "year", "entity", "account_manager", "area", "bidders", "winner",
                                    "winner_offer", "others_median", "lowest_other", "vs_median_pct", "lowest_won",
                                    "reason", "joneps_url"])

    # 2. why Seniors IT lost: price rank, gap and the technical result where published
    scores = defaultdict(dict)
    for r in tech:
        scores[r["tender_no"]][r["bidder_no"]] = (r["technical_result"].strip(), num(r["technical_score"]))
    sit = []
    for r in read("seniors_it.csv"):
        tno = r["tender_no"]
        sc = scores.get(tno, {})
        ours = sc.get(SENIORS_IT)
        win_sc = [sc[w][1] for w in winners.get(tno, ()) if w in sc]
        best = max((v[1] for v in sc.values()), default=None)
        rank, n = num(r["our_price_rank"]), num(r["bidders"])
        gap_w, gap_l = r["gap_to_winner_pct"], r["gap_to_lowest_pct"]
        if r["result"] == "won":
            why, kind = "Won", "won"
        elif r["result"] == "pending":
            why, kind = ("Cheapest bid so far" if rank == 1 else f"Price {int(rank)} of {int(n)}, {gap_l}% above the lowest bid"), "pending"
        elif ours and win_sc and ours[1] < max(win_sc):
            why, kind = f"Lower technical score ({fmt(ours[1])} against the winner's {fmt(max(win_sc))})", "technical"
        elif ours and ours[0] and ours[0] != "مؤهل":
            why, kind = "Failed the technical evaluation", "technical"
        elif r["lost_while_cheapest"].lower() == "true":
            why, kind = "Cheapest bid but not chosen; no technical scores published", "unknown"
        elif gap_w and num(gap_w) < 0:
            why, kind = f"Cheaper than the winner by {abs(num(gap_w)):g}% but not chosen; no technical scores published", "unknown"
        else:
            why, kind = f"Price: {int(rank)} of {int(n)}, {gap_w or gap_l}% above the winner", "price"
        sit.append(dict(r, entity=canon(r["entity"])[0], joneps_url=joneps_url(args, tno), why=why, why_kind=kind,
                        our_tech_score=fmt(ours[1]) if ours else "", winner_tech_score=fmt(max(win_sc)) if win_sc else "",
                        best_tech_score=fmt(best) if best is not None else "",
                        year=scope.get(tno, {}).get("year", tno[:4])))
    write("seniors_it.csv", sit, ["tender_no", "year", "title", "entity", "area", "bidders", "our_offer", "our_price_rank",
                                  "lowest_offer", "gap_to_lowest_pct", "winning_offer", "gap_to_winner_pct", "result",
                                  "winners", "lost_while_cheapest", "our_tech_score", "winner_tech_score",
                                  "best_tech_score", "why", "why_kind", "joneps_url"])

    # 3. head to head with the companies that bid against Seniors IT
    sit_offer = {b["tender_no"]: num(b["offered_total"]) for rows in by_tender.values() for b in rows
                 if b["bidder_no"] == SENIORS_IT}
    stats = defaultdict(lambda: {"bids": 0, "wins": 0, "won_value": 0.0})
    for tno, rows in by_tender.items():
        if tno not in scope or tno not in winners:
            continue
        for b in rows:
            s = stats[b["bidder_no"]]
            s["bids"] += 1
            s["wins"] += b["bidder_no"] in winners[tno]
    won_brands = defaultdict(Counter)
    won_areas = defaultdict(Counter)
    for a in awards:
        t = scope.get(a["tender_no"])
        if t:
            stats[a["winner_no"]]["won_value"] += num(a["awarded_total"])
            bn = brand_name(a["manufacturer"])
            if bn and bn not in ("Unbranded (China)", "Local make"):
                won_brands[a["winner_no"]][bn] += 1
    for tno in scope:
        for w in winners.get(tno, ()):
            won_areas[w][scope[tno]["area"]] += 1
    h2h = {}
    for tno, ours in sit_offer.items():
        for b in by_tender[tno]:
            if b["bidder_no"] == SENIORS_IT:
                continue
            o = h2h.setdefault(b["bidder_no"], {"company_no": b["bidder_no"], "name": b["bidder"], "met": 0,
                                                "they_cheaper": 0, "we_cheaper": 0, "they_won": 0, "we_won": 0,
                                                "tenders": []})
            o["met"] += 1
            theirs = num(b["offered_total"])
            o["they_cheaper"] += theirs < ours
            o["we_cheaper"] += ours < theirs
            o["they_won"] += b["bidder_no"] in winners.get(tno, ())
            o["we_won"] += SENIORS_IT in winners.get(tno, ())
            o["tenders"].append(tno)
    out = []
    for no, o in h2h.items():
        s = stats.get(no, {"bids": 0, "wins": 0, "won_value": 0.0})
        out.append(dict(o, tenders=" ".join(o["tenders"]), bids=s["bids"], wins=s["wins"],
                        win_rate=round(s["wins"] / s["bids"], 3) if s["bids"] else "",
                        won_value=fmt(round(s["won_value"], 2)),
                        top_brands=", ".join(b for b, _ in won_brands[no].most_common(3)),
                        top_areas=", ".join(a for a, _ in won_areas[no].most_common(2) if a)))
    out.sort(key=lambda r: (-r["met"], -r["they_cheaper"]))
    write("head_to_head.csv", out, ["company_no", "name", "met", "they_cheaper", "we_cheaper", "they_won", "we_won",
                                    "bids", "wins", "win_rate", "won_value", "top_brands", "top_areas", "tenders"])

    # 4. brands named in tender documents, and specs locked to one brand
    named = defaultdict(set)
    locked = defaultdict(set)
    or_eq = defaultdict(bool)
    for d in docs:
        if d["tender_no"] not in scope:
            continue
        bs = {b.strip() for b in d["brands"].split("|") if b.strip()}
        named[d["tender_no"]] |= bs
        if d["brand_locked"].lower() == "true":
            locked[d["tender_no"]] |= bs
        or_eq[d["tender_no"]] |= d["or_equivalent"].lower() == "true"
    specs = []
    for tno, bs in named.items():
        if not bs:
            continue
        t = scope[tno]
        specs.append({"tender_no": tno, "published": t["published"], "year": t["year"], "title": t["title"],
                      "entity": t["entity"], "account_manager": t["account_manager"], "area": t["area"],
                      "brands": " | ".join(sorted(bs)), "locked_brands": " | ".join(sorted(locked[tno])),
                      "or_equivalent": or_eq[tno],
                      "partner_brands": " | ".join(sorted(b for b in bs if b.lower() in partners_low
                                                          or any(p in b.lower() for p in partners_low))),
                      "winners": t["winners"], "joneps_url": t["joneps_url"]})
    specs.sort(key=lambda r: r["published"], reverse=True)
    write("brand_specs.csv", specs, ["tender_no", "published", "year", "title", "entity", "account_manager", "area",
                                     "brands", "locked_brands", "or_equivalent", "partner_brands", "winners", "joneps_url"])

    # 5. buyer behaviour per entity: competition, time to award, cancellations
    beh = {}
    for tno, t in scope.items():
        o = beh.setdefault(t["entity"], {"entity": t["entity"], "account_manager": t["account_manager"], "tenders": 0,
                                         "opened": 0, "low_comp": 0, "single": 0, "bidders": [], "days": [],
                                         "cancelled": 0, "recent": 0})
        o["tenders"] += 1
        o["recent"] += t["year"] in YEARS
        n = num(t["bidders"])
        if n > 0:
            o["opened"] += 1
            o["low_comp"] += n <= 2
            o["single"] += n == 1
            o["bidders"].append(n)
        p, a = day(t["published"]), day(t["award_date"])
        if p and a and a >= p:
            o["days"].append((a - p).days)
        o["cancelled"] += "ملغي" in t["status"]
    rows = []
    for o in beh.values():
        rows.append({"entity": o["entity"], "account_manager": o["account_manager"], "tenders": o["tenders"],
                     "tenders_2025_26": o["recent"], "opened": o["opened"], "low_comp": o["low_comp"],
                     "single_bidder": o["single"],
                     "low_comp_share": round(o["low_comp"] / o["opened"], 3) if o["opened"] else "",
                     "median_bidders": fmt(median(o["bidders"])) if o["bidders"] else "",
                     "awarded": len(o["days"]), "median_days_to_award": fmt(median(o["days"])) if o["days"] else "",
                     "cancelled": o["cancelled"], "cancel_rate": round(o["cancelled"] / o["tenders"], 3)})
    rows.sort(key=lambda r: -r["tenders"])
    write("buyers.csv", rows, ["entity", "account_manager", "tenders", "tenders_2025_26", "opened", "low_comp",
                               "single_bidder", "low_comp_share", "median_bidders", "awarded",
                               "median_days_to_award", "cancelled", "cancel_rate"])



# ---------------------------------------------------------------------------
# Tenders outside JONEPS (entity websites, harvest_archive.py)
# ---------------------------------------------------------------------------
REPOST_RX = re.compile(r"^(?:اعلان|إعلان|دعوة|دعوه|اعادة طرح|إعادة طرح|اعاده طرح|تمديد|ملحق رقم \S+|ملحق|تأجيل|تاجيل|"
                       r"الاحالة المبدئية|الاحاله المبدئيه|احالة|نتائج|تعديل)\s*(?:موعد\s*)?(?:لل|ل)?", re.I)


def _norm_ar(s):
    s = (s or "").lower()
    s = re.sub("[\u064b-\u0652\u0640]", "", s)
    for a, b in (("أ", "ا"), ("إ", "ا"), ("آ", "ا"), ("ى", "ي"), ("ة", "ه")):
        s = s.replace(a, b)
    return " ".join(re.sub(r"[^\w\s]", " ", s).split())


def real_deadline(domain, published, deadline, checked):
    """The date a notice page carries is not always the closing date. Some ministries' sites put
    31 December on everything (the day the page expires), so it is dropped unless the notice is
    younger than 45 days at that point; a date read in the tender document always wins."""
    if published and (domain, published.isoformat()) in checked:
        return checked[(domain, published.isoformat())]
    if deadline and (deadline.month, deadline.day) == (12, 31) and (not published or (deadline - published).days > 45):
        return None
    return deadline


def outside(canon):
    rows = read_data("notices.csv")
    if not rows:
        return
    sys.path.insert(0, str(SRC))
    try:
        from fit import Fit
        fit = Fit()
    except Exception as e:  # keep the harvest's own rating if fit.py cannot load
        print(f"  (fit.py not loaded: {e})")
        fit = None
    p = SRC / "notice_deadlines.csv"  # deadlines read in the tender documents themselves
    checked = {(c["domain"], c["published"]): day(c["deadline"])
               for c in csv.DictReader(open(p, encoding="utf-8-sig"))} if p.exists() else {}
    groups = {}
    for r in rows:
        if r.get("on_joneps"):
            continue
        tier, area = r.get("fit", ""), (r.get("areas") or "").split(" | ")[0]
        if fit is not None:
            fr = fit.classify(r["title"], extra=r.get("summary", ""))
            tier, area = fr.tier, (fr.areas[0] if fr.areas else "")
            if tier == "adjacent" and fr.score <= 35:
                continue  # an IT word inside a non-IT tender (water networks, pumps, vehicles ...)
        if tier not in IN_SCOPE:
            continue
        pub = day(r.get("published"))
        dl = real_deadline(r["domain"], pub, day(r.get("deadline")), checked)
        if pub and pub.year < 2023:
            continue
        # one row per tender: re-postings, extensions and addenda fold into the first notice
        no = re.sub(r"\s+", "", r.get("tender_no", ""))
        key = (r["domain"], no) if len(no) >= 4 else (r["domain"], _norm_ar(REPOST_RX.sub("", r["title"].strip()))[:60])
        g = groups.get(key)
        item = {"published": pub.isoformat() if pub else "", "deadline": dl.isoformat() if dl else "",
                "title": r["title"], "entity": r.get("entity_ar") or r["entity"], "entity_en": r["entity"],
                "category": r.get("category", ""), "fit": tier, "area": area or "Other infrastructure / cyber",
                "url": r.get("url", ""), "documents": (r.get("documents") or "").split(" | ")[0],
                "source": "website archive" if "archive" in r.get("source", "") else
                          ("Wayback Machine" if r.get("source", "").startswith("wayback") else "website"),
                "tender_no": r.get("tender_no", ""), "updates": 1,
                "summary": "" if re.search(r"expired|sorry|404|not found", r.get("summary") or "", re.I)
                           else " ".join((r.get("summary") or "").split())[:220]}
        if g is None:
            groups[key] = item
            continue
        g["updates"] += 1
        if item["published"] and (not g["published"] or item["published"] < g["published"]):
            for k in ("published", "title", "url"):
                g[k] = item[k]
        if item["deadline"] > g["deadline"]:
            g["deadline"] = item["deadline"]
        if not g["documents"] and item["documents"]:
            g["documents"] = item["documents"]
        if tier == "core":
            g["fit"], g["area"] = "core", item["area"]
    out = []
    for g in groups.values():
        name, _, am = canon(g["entity"])
        g["account_manager"] = am
        g["year"] = g["published"][:4]
        out.append(g)
    out.sort(key=lambda r: r["published"], reverse=True)
    write("outside.csv", out, ["published", "year", "deadline", "title", "entity", "entity_en", "category",
                               "account_manager", "fit", "area", "updates", "source", "tender_no", "url", "documents",
                               "summary"])



# ---------------------------------------------------------------------------
# Phase 3: Pipeline (JONEPS annual procurement plans) and IT budget (draft General Budget)
# ---------------------------------------------------------------------------
def read_src(rel):
    path = SRC / rel
    if not path.exists():
        print(f"  (missing {path}, skipped)")
        return []
    with open(path, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def pipeline(canon):
    rows = read_src("intel/pipeline.csv")
    out = []
    for r in rows:
        name, code, am = canon(r["entity"], r["entity_code"], r["account_manager"])
        out.append(dict(r, entity=name, entity_code=code, account_manager=am))
    write("pipeline.csv", out, ["fiscal_year", "entity", "entity_code", "account_manager", "item", "classification",
                                "method", "request_date", "est_cost", "fit", "area", "partner_brands", "other_brands",
                                "status", "match_score", "tender_no", "tender_title", "tender_published",
                                "tender_source", "tender_url", "plan_no", "plan_published", "first_seen"])
    year = max((p.name for p in (SRC / "budget").glob("20*") if (p / "it_budget.csv").exists()), default="")
    if not year:
        return
    bud = []
    for r in read_src(f"budget/{year}/it_budget.csv"):
        if not num(r["it_2027"] if "it_2027" in r else 0) and not num(r.get("it_2026_reest")):
            continue
        name, code, am = canon(r["entity_name_joneps"] or r["entity"], r["entity_code"], r["account_manager"])
        bud.append(dict(r, budget_entity=r["entity"], entity=name if code else r["entity"], entity_code=code,
                        account_manager=am, year=year))
    write("it_budget.csv", bud, ["year", "chapter", "budget_entity", "entity", "entity_code", "account_manager",
                                 "it_2027", "it_2026_reest", "it_2026_budget", "it_2025_actual", "change_2027_vs_2026",
                                 "change_pct", "note", "cat_software_2027", "cat_servers_network_2027",
                                 "cat_computers_2027", "cat_it_operations_2027", "cat_comms_security_2027",
                                 "it_projects", "top_project", "top_project_2027"])
    ams = {r["chapter"]: (r["entity"], r["account_manager"]) for r in bud}
    pr = []
    for r in read_src(f"budget/{year}/it_projects.csv"):
        ent, am = ams.get(r["chapter"], (r["entity"], "Unassigned"))
        named = r.get("it_by_name") == "yes"
        v27 = max(num(r["it_y2027_est"]) or 0, (num(r["total_y2027_est"]) or 0) if named else 0)
        v26 = max(num(r["it_y2026_reest"]) or 0, (num(r["total_y2026_reest"]) or 0) if named else 0)
        if not v27 and not v26:
            continue
        pr.append({"year": year, "chapter": r["chapter"], "entity": ent, "budget_entity": r["entity"],
                   "account_manager": am, "programme": r["programme"], "project": r["project"],
                   "it_by_name": r.get("it_by_name", ""), "categories": r["categories"], "funding": r["funding"],
                   "it_2027": int(v27), "it_2026": int(v26), "it_2028": int(max(num(r["it_y2028_ind"]) or 0,
                   (num(r["total_y2028_ind"]) or 0) if named else 0)),
                   "it_lines_2027": r["it_y2027_est"], "project_total_2027": r["total_y2027_est"]})
    pr.sort(key=lambda r: -r["it_2027"])
    write("budget_projects.csv", pr, ["year", "chapter", "entity", "budget_entity", "account_manager", "programme",
                                      "project", "it_by_name", "categories", "funding", "it_2027", "it_2026",
                                      "it_2028", "it_lines_2027", "project_total_2027"])



# ---------------------------------------------------------------------------
# Phase 4: donor-funded procurement (World Bank, TED)
# ---------------------------------------------------------------------------
TO_JOD = {"JOD": 1.0, "USD": 0.709, "EUR": 0.77}  # USD peg; EUR approximate - for ranking only


def donors(canon):
    rows = read_src("donors/notices.csv")
    if not rows:
        return
    out = []
    for r in rows:
        if r["fit"] not in IN_SCOPE:
            continue
        name, code, am = canon(r["entity"], r["entity_code"], r["account_manager"]) if r["entity"] else \
            ("", "", "Unassigned")
        out.append(dict(r, entity=name or r["implementing_agency"] or r["buyer"], entity_code=code,
                        account_manager=am, year=r["published"][:4]))
    write("donors.csv", out, ["source", "notice_id", "notice_type", "published", "year", "deadline", "open", "title",
                              "category", "method", "project", "implementing_agency", "buyer", "entity",
                              "entity_code", "account_manager", "fit", "area", "partner_brands", "winners", "award",
                              "url"])
    keep = {r["notice_id"]: r for r in out}
    wins = {}
    for b in read_src("donors/bids.csv"):
        n = keep.get(b["notice_id"])
        if not n:
            continue
        name = re.sub(r"\s+", " ", b["bidder"]).strip()
        key = re.sub(r"\(.*?\)|\b(CO|COMPANY|LTD|LLC|PLC)\b\.?|[^A-Z0-9\u0600-\u06FF ]", " ", name.upper())
        key = re.sub(r"\s+", " ", key).strip()
        if key in wins and len(name) > len(wins[key]["bidder"]):
            wins[key]["bidder"] = name  # show the fuller spelling
        w = wins.setdefault(key, {"bidder": name, "bids": 0, "won": 0, "won_value_jod": 0.0,
                                            "seniors_it": "yes" if "SENIORS IT" in name.upper() else "",
                                            "entities": set(), "account_managers": set()})
        w["bids"] += 1
        w["entities"].add(n["entity"])
        w["account_managers"].add(n["account_manager"])
        if b["result"] == "won":
            w["won"] += 1
            v = num(b["signed_price"] or b["evaluated_price"] or b["bid_price"])
            w["won_value_jod"] += (v or 0) * TO_JOD.get(b["currency"], 0)
    wr = [dict(w, won_value_jod=round(w["won_value_jod"]), entities=" | ".join(sorted(w["entities"])),
               account_managers=" | ".join(sorted(w["account_managers"]))) for w in wins.values()]
    wr.sort(key=lambda w: -w["won_value_jod"])
    write("donor_winners.csv", wr, ["bidder", "bids", "won", "won_value_jod", "seniors_it", "entities",
                                    "account_managers"])


if __name__ == "__main__":
    main()

