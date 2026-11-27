#!/usr/bin/env python3
"""Build the app's data file from public AMC portfolio disclosures.

Source: https://github.com/kushagra-agarwal-a/fund-holdings-data
Standard library only.  Usage:
    python pipeline/build.py                      # downloads the source, writes www/data/
    python pipeline/build.py --source DIR         # use an existing checkout
    python pipeline/build.py --previous-url URL   # refuse to publish if data shrank
"""
import argparse, collections, datetime as dt, hashlib, json, pathlib, re, statistics
import subprocess, sys, tempfile, urllib.request

REPO = "https://github.com/kushagra-agarwal-a/fund-holdings-data.git"
FILINGS_TO_LOAD = 7          # recent month-end and mid-month filing dates
MIN_FUNDS = 1500             # publish guard
MAX_SHRINK = 0.05            # publish guard: max drop vs. what is live now
SCHEMA = 1
KINDS = ["debt", "money_market", "cash", "derivative", "commodity", "fund_unit", "reit", "other"]


def git(*args, cwd=None):
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


def checkout(dest):
    git("clone", "-q", "--depth", "1", "--filter=blob:none", "--no-checkout", REPO, str(dest))
    git("sparse-checkout", "set", "catalog", cwd=dest)
    git("checkout", "-q", "main", cwd=dest)
    filings = json.loads((dest / "catalog/filings.json").read_text())["filings"]
    dates = sorted((f["as_of"] for f in filings), reverse=True)[:FILINGS_TO_LOAD]
    git("sparse-checkout", "set", "catalog", *[f"portfolios/asof/{d}" for d in dates], cwd=dest)


def stock_kind(h):
    """Correct the asset type using the ISIN security-type code (characters 8-9)."""
    kind, isin = h.get("holding_type") or "other", (h.get("isin") or "").strip().upper()
    indian = isin.startswith(("INE", "IN9")) and len(isin) == 12
    code = isin[7:9] if indian else ""
    if kind in ("equity", "commodity", "fund_unit") and indian:
        if code == "01":
            return "equity"
        if code in ("23", "25"):
            return "reit"
        if kind == "equity" and code in ("07", "08", "14", "15", "16", "D6"):
            return "debt"
    if kind == "derivative" and isin.startswith("INF"):
        return "fund_unit"
    if kind == "equity" and isin.startswith(("IN0", "IN1", "IN2", "IN3", "INF")):
        return "fund_unit" if isin.startswith("INF") else "debt"
    return kind if kind in KINDS or kind == "equity" else "other"


def clean_name(s):
    s = re.sub(r"[\*\$#@^~]+", "", s or "")
    s = re.sub(r"^\s*(EQ\s*-\s*|-\s*)", "", s)
    return re.sub(r"\s+", " ", s).strip(" -")


def load_portfolio(path):
    d = json.loads(path.read_text())
    rows = d.get("holdings") or []
    base = sum(h.get("pct_nav") or 0 for h in rows if h.get("holding_type") != "derivative")
    scale = 100 if 0.8 <= base <= 1.2 else 1      # some filings store weights as fractions
    stocks, other, total, full = {}, [], 0.0, 0.0
    for h in rows:
        pct = (h.get("pct_nav") or 0) * scale
        kind = stock_kind(h)
        full += pct
        if h.get("holding_type") != "derivative":
            total += pct
        name = clean_name(h.get("instrument")) or "Unnamed"
        if kind == "equity":
            isin = (h.get("isin") or "").strip().upper()
            key = isin or "NAME:" + re.sub(r"\b(limited|ltd)\b|[^a-z0-9]", "", name.lower())
            s = stocks.setdefault(key, {"pct": 0.0, "qty": 0.0, "mv": 0.0, "name": name,
                                        "ind": clean_name(h.get("industry"))})
            s["pct"] += pct
            s["qty"] += h.get("quantity") or 0
            s["mv"] += h.get("market_value") or 0
        else:
            other.append([name[:90], KINDS.index(kind), round(pct, 2), h.get("rating") or ""])
    other.sort(key=lambda r: -abs(r[2]))
    # Some fund houses count derivative rows inside the 100%, others show them as an overlay.
    best = min((total, full), key=lambda t: abs(t - 100))
    return {"stocks": stocks, "other": other, "ok": 95 <= best <= 105, "total": round(best, 1),
            "scheme": d.get("scheme") or {}}


def category(raw):
    m = re.search(r"\((.*)\)\s*$", raw or "")
    body = (m.group(1) if m else raw or "").strip()
    if not body:
        return "Other", "Uncategorised"
    parts = [p.strip() for p in body.split(" - ", 1)]
    head, sub = parts[0].lower(), parts[-1]
    low = body.lower()
    if "etf" in low: group = "ETF"
    elif "index" in low: group = "Index"
    elif "fof" in low or "fund of fund" in low: group = "Fund of funds"
    elif "equity" in head or "elss" in low: group = "Equity"
    elif "hybrid" in head: group = "Hybrid"
    elif "debt" in head or "income" in head: group = "Debt"
    elif "solution" in head or "life cycle" in head: group = "Goal-based"
    else: group = "Other"
    sub = re.sub(r"\s+", " ", sub.replace("Sectoral/ Thematic", "Sectoral / Thematic")).strip()
    return group, sub


def build(source, out, previous_url):
    lookup = json.loads((source / "catalog/amfi-lookup.json").read_text())
    root = source / "portfolios/asof"
    dates = sorted((p.name for p in root.iterdir() if p.is_dir()), reverse=True)
    if len(dates) < 2:
        sys.exit("Need at least two filing dates in the source.")

    meta, unlisted = {}, {}
    for row in lookup.values():
        pid = row.get("portfolio_id")
        if pid and row.get("available_as_of"):
            meta.setdefault(str(pid), row)
    # Newly launched funds can have a filing before they appear in the catalogue.
    for d in dates:
        for p in (root / d).glob("*.json"):
            if p.stem not in meta:
                sc = json.loads(p.read_text()).get("scheme") or {}
                meta[p.stem] = {"parent_name": sc.get("parent_name") or sc.get("name"),
                                "amc_name": sc.get("amc_name"), "category": sc.get("category")}
    covered = {(r.get("amc_name"), r.get("parent_name")) for r in meta.values()}
    for row in lookup.values():
        key = (row.get("amc_name"), row.get("parent_name"))
        if not row.get("available_as_of") and key not in covered:
            unlisted.setdefault(key, row)

    funds, names, inds, prices = [], collections.defaultdict(collections.Counter), \
        collections.defaultdict(collections.Counter), collections.defaultdict(lambda: ([], []))
    for pid, row in meta.items():
        have = [d for d in dates if (root / d / f"{pid}.json").exists()]
        group, sub = category(row.get("category"))
        fund = {"id": pid, "name": row.get("parent_name") or row.get("name"), "amc": row.get("amc_name"),
                "group": group, "cat": sub, "asof": None, "prev": None}
        if have:
            cur = load_portfolio(root / have[0] / f"{pid}.json")
            prev = load_portfolio(root / have[1] / f"{pid}.json") if len(have) > 1 else None
            fund.update(asof=have[0], prev=have[1] if prev else None, ok=cur["ok"], total=cur["total"],
                        _cur=cur, _prev=prev)
            for key, s in cur["stocks"].items():
                names[key][s["name"]] += 1
                if s["ind"]: inds[key][s["ind"]] += 1
                if s["qty"] > 0 and s["mv"] > 0: prices[key][0].append(s["mv"] / s["qty"])
            for key, s in (prev["stocks"] if prev else {}).items():
                names[key].setdefault(s["name"], 0)
                if s["qty"] > 0 and s["mv"] > 0: prices[key][1].append(s["mv"] / s["qty"])
        funds.append(fund)
    for (amc, name), row in unlisted.items():
        group, sub = category(row.get("category"))
        funds.append({"id": "n" + str(row.get("amfi_code")), "name": name or row.get("name"), "amc": amc,
                      "group": group, "cat": sub, "asof": None, "prev": None})

    def best_name(counter):
        return max(counter, key=lambda n: (counter[n], not n.isupper(), n.endswith(("Limited", "Ltd.")), n))

    stocks, index = [], {}
    for key in sorted(names):
        now, before = prices[key]
        # A large price jump between filings usually means a split, bonus or demerger.
        action = 0
        if now and before:
            r = statistics.median(now) / statistics.median(before)
            action = int(r < 0.67 or r > 1.5)
        index[key] = len(stocks)
        stocks.append(["" if key.startswith("NAME:") else key, best_name(names[key]),
                       inds[key].most_common(1)[0][0] if inds[key] else "", action])

    for f in funds:
        cur, prev = f.pop("_cur", None), f.pop("_prev", None)
        if not cur:
            continue
        old = prev["stocks"] if prev else {}
        # [stock, weight %, shares, previous shares (null = no earlier filing), previous weight %]
        f["s"] = sorted(([index[k], round(s["pct"], 2), round(s["qty"]),
                          None if not prev else round(old[k]["qty"]) if k in old else 0,
                          None if k not in old else round(old[k]["pct"], 2)]
                         for k, s in cur["stocks"].items()), key=lambda r: -r[1])
        f["x"] = sorted(([index[k], round(s["pct"], 2), round(s["qty"])]
                         for k, s in old.items() if k not in cur["stocks"]), key=lambda r: -r[1])
        f["o"] = cur["other"]
    funds.sort(key=lambda f: (f["name"] or "").lower())

    with_data = [f for f in funds if f["asof"]]
    if len(with_data) < MIN_FUNDS:
        sys.exit(f"Refusing to publish: only {len(with_data)} funds have holdings.")
    if previous_url:
        try:
            with urllib.request.urlopen(previous_url, timeout=30) as r:
                live = json.load(r)["funds_with_holdings"]
            if len(with_data) < live * (1 - MAX_SHRINK):
                sys.exit(f"Refusing to publish: {len(with_data)} funds vs {live} currently live.")
        except (OSError, ValueError, KeyError) as e:
            print(f"No usable live manifest ({e}); skipping shrink check.")

    month_end = collections.Counter(f["asof"] for f in with_data
                                    if (dt.date.fromisoformat(f["asof"]) + dt.timedelta(1)).day == 1)
    payload = {"schema": SCHEMA, "kinds": KINDS, "stocks": stocks, "funds": funds}
    body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode()
    manifest = {
        "schema": SCHEMA,
        "version": hashlib.sha256(body).hexdigest()[:16],
        "built_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "latest_as_of": max(f["asof"] for f in with_data),
        "latest_month_end": max(month_end) if month_end else None,
        "funds_listed": len(funds),
        "funds_with_holdings": len(with_data),
        "funds_failing_total_check": sum(not f["ok"] for f in with_data),
        "stocks": len(stocks),
        "bytes": len(body),
        "source_commit": git("rev-parse", "HEAD", cwd=source),
    }
    out.mkdir(parents=True, exist_ok=True)
    (out / "holdings.json").write_bytes(body)
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print(json.dumps(manifest, indent=1))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", type=pathlib.Path)
    ap.add_argument("--out", type=pathlib.Path, default=pathlib.Path(__file__).parent.parent / "www/data")
    ap.add_argument("--previous-url")
    a = ap.parse_args()
    if a.source:
        build(a.source, a.out, a.previous_url)
    else:
        with tempfile.TemporaryDirectory() as tmp:
            src = pathlib.Path(tmp) / "src"
            checkout(src)
            build(src, a.out, a.previous_url)
