"use strict";
(() => {
const $ = (s, el = document) => el.querySelector(s);
const view = $("#view");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const pct = v => v.toFixed(2) + "%";
const day = s => s ? new Date(s + "T00:00:00").toLocaleDateString("en-IN", {day:"numeric", month:"short", year:"numeric"}) : "—";
const stamp = t => t ? new Date(t).toLocaleString("en-IN", {day:"numeric", month:"short", hour:"numeric", minute:"2-digit"}) : "not yet";
const nf = new Intl.NumberFormat("en-IN");
const BASE = ((window.FH_CONFIG || {}).DATA_URL || "data/").replace(/\/?$/, "/");
const LETTERS = "ABCD";
const PREVIEW = !!(window.FH_CONFIG || {}).PREVIEW;
const KIND_LABEL = {debt:"Debt", money_market:"Money market", cash:"Cash", derivative:"Derivatives", commodity:"Commodities", fund_unit:"Fund units", reit:"REITs and InvITs", other:"Other"};

const store = {
  get(k, d) { try { const v = localStorage.getItem("fh." + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("fh." + k, JSON.stringify(v)); } catch {} }
};

/* ---------- data and updates ---------- */
let DATA, MAN, byId, holders, picked = [], lastChecked = null, checking = false;

function idb(mode, value) {
  return new Promise(resolve => {
    try {
      const open = indexedDB.open("fund-holdings", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("s");
      open.onerror = () => resolve(null);
      open.onsuccess = () => {
        const tx = open.result.transaction("s", mode);
        const req = mode === "readonly" ? tx.objectStore("s").get("latest") : tx.objectStore("s").put(value, "latest");
        tx.oncomplete = () => { open.result.close(); resolve(req.result ?? null); };
        tx.onerror = tx.onabort = () => resolve(null);
      };
    } catch { resolve(null); }
  });
}
async function getJSON(url) {
  const r = await fetch(url, {cache: "no-store"});
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}
const valid = (d, m) => d && d.schema === 1 && m && m.schema === 1 && Array.isArray(d.funds) && d.funds.length > 1000 && Array.isArray(d.stocks);

function use(data, man) {
  DATA = data; MAN = man;
  byId = new Map(data.funds.map(f => [f.id, f]));
  holders = data.stocks.map(() => ({now: [], gone: []}));
  for (const f of data.funds) {
    for (const r of f.s || []) holders[r[0]].now.push([f, r]);
    for (const r of f.x || []) holders[r[0]].gone.push([f, r]);
  }
  picked = picked.filter(id => byId.get(id)?.s);
  $("#status").textContent = `Month-end holdings: ${day(man.latest_month_end)} · ${nf.format(man.funds_with_holdings)} funds`;
}

/* A stock is identified by ISIN, because list positions change between data versions. */
const stockKey = i => DATA.stocks[i][0] || "n" + i;
const stockIndex = key => DATA.stocks.findIndex((s, i) => (s[0] || "n" + i) === key);

function whatChanged(oldData, newData) {
  const old = new Map(oldData.funds.map(f => [f.id, f]));
  return newData.funds.filter(f => f.asof && old.get(f.id)?.asof !== f.asof).map(f => f.id);
}

async function checkForUpdate(manual) {
  if (checking || PREVIEW) return;
  checking = true;
  try {
    const man = await getJSON(BASE + "manifest.json");
    lastChecked = Date.now();
    if (man.version !== MAN.version && man.built_at > MAN.built_at) {
      const data = await getJSON(BASE + "holdings.json?v=" + encodeURIComponent(man.version));
      if (!valid(data, man)) throw new Error("incomplete download");
      const changed = whatChanged(DATA, data);
      use(data, man);
      await idb("readwrite", {data, man});
      store.set("changed", {at: Date.now(), ids: changed});
      const mine = changed.filter(id => picked.includes(id)).length;
      toast(`Holdings updated. ${changed.length} ${changed.length === 1 ? "fund has a new filing" : "funds have new filings"}${mine ? `, including ${mine} you compare` : ""}.`);
      render();
    } else {
      if (manual) toast("You already have the latest holdings.");
      if (route()[0] === "updates") render();
    }
  } catch (e) {
    if (manual) toast("Could not check for updates. Your saved holdings are still shown.");
  } finally { checking = false; }
}

async function boot() {
  try {
    let [saved, bundled] = await Promise.all([
      idb("readonly"),
      Promise.all([getJSON("data/holdings.json"), getJSON("data/manifest.json")]).then(([data, man]) => ({data, man})).catch(() => null)
    ]);
    const best = [saved, bundled].filter(x => x && valid(x.data, x.man)).sort((a, b) => b.man.built_at.localeCompare(a.man.built_at))[0];
    if (!best) throw new Error("no data");
    const first = best.data.funds;
    const start = ["Parag Parikh Flexi Cap Fund", "HDFC Flexi Cap Fund"].map(n => first.find(f => f.name.toLowerCase() === n.toLowerCase() && f.s)?.id).filter(Boolean);
    picked = store.get("picked", start);
    use(best.data, best.man);
    render();
    checkForUpdate(false);
    setInterval(() => checkForUpdate(false), 6 * 3600e3);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && (!lastChecked || Date.now() - lastChecked > 3600e3)) checkForUpdate(false);
    });
  } catch {
    $("#status").textContent = "Holdings could not be loaded";
    view.innerHTML = `<p class="warn">The holdings file did not load. Check your connection and reopen the app.</p>`;
  }
}

/* ---------- shared pieces ---------- */
let toastTimer;
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, 5000);
}
const match = (text, q) => q.toLowerCase().split(/\s+/).filter(Boolean).every(w => text.toLowerCase().includes(w));
const fundText = f => `${f.name} ${f.amc} ${f.cat} ${f.group}`;

function togglePick(id) {
  if (picked.includes(id)) picked = picked.filter(x => x !== id);
  else if (picked.length >= 4) return toast("You can compare up to 4 funds. Remove one first."), false;
  else picked.push(id);
  store.set("picked", picked); badge(); return true;
}
function badge() { const b = $("#count"); b.textContent = picked.length; b.hidden = !picked.length; }

/* Change in number of shares since the fund's previous filing. */
function change(f, r) {
  const [i, , qty, prevQty, prevPct] = r;
  if (!f.prev) return {kind: "none", html: `<span class="chg flat">no earlier filing</span>`};
  if (prevPct === null) return {kind: "new", html: `<span class="chg up">New</span>`};
  if (!(prevQty > 0 && qty > 0)) return {kind: "none", html: `<span class="chg flat">shares not stated</span>`};
  const d = (qty - prevQty) / prevQty * 100;
  if (Math.abs(d) < 0.005) return {kind: "same", d: 0, html: `<span class="chg flat">same shares</span>`};
  const split = DATA.stocks[i][3] ? " (check split/bonus)" : "";
  const size = Math.abs(d) >= 1000 ? nf.format(Math.round(Math.abs(d))) : Math.abs(d).toFixed(Math.abs(d) < 10 ? 2 : 0);
  return {kind: d > 0 ? "added" : "reduced", d,
    html: `<span class="chg ${d > 0 ? "up" : "down"}">${d > 0 ? "▲" : "▼"} ${size}% shares${split}</span>`};
}

/* Renders long lists in pages. */
function paged(el, rows, draw, empty, size = 60) {
  let n = 0;
  el.innerHTML = rows.length ? `<ul class="list"></ul><button class="more">Show more</button>` : `<p class="note">${empty}</p>`;
  if (!rows.length) return;
  const ul = $("ul", el), btn = $(".more", el);
  const next = () => { ul.insertAdjacentHTML("beforeend", rows.slice(n, n + size).map(draw).join("")); n += size; btn.hidden = n >= rows.length; };
  btn.onclick = next; next();
}

/* ---------- funds ---------- */
const ui = {q: "", group: "", amc: "", sq: "", cmpq: "", mode: "all", ftab: "stocks", stab: "all", sgroup: ""};

function options(values, sel, all) {
  return `<option value="">${all}</option>` + values.map(v => `<option${v === sel ? " selected" : ""}>${esc(v)}</option>`).join("");
}
function pickButton(f) {
  const on = picked.includes(f.id);
  return f.s?.length ? `<button data-pick="${esc(f.id)}" class="${on ? "on" : ""}" aria-pressed="${on}">${on ? "Added" : "Compare"}</button>` : "";
}
function fundsView() {
  const uniq = k => [...new Set(DATA.funds.map(f => f[k]))].sort();
  view.innerHTML = `<input id="q" type="search" placeholder="Search fund, fund house or category" aria-label="Search funds" value="${esc(ui.q)}">
    <div class="filters"><select id="group" aria-label="Fund type">${options(uniq("group"), ui.group, "All fund types")}</select>
    <select id="amc" aria-label="Fund house">${options(uniq("amc"), ui.amc, "All fund houses")}</select></div>
    <p class="note" id="n"></p><div id="out"></div>`;
  const draw = () => {
    const rows = DATA.funds.filter(f => (!ui.group || f.group === ui.group) && (!ui.amc || f.amc === ui.amc) && match(fundText(f), ui.q))
      .sort((a, b) => !!b.asof - !!a.asof);
    $("#n").textContent = `${nf.format(rows.length)} funds. Direct, Regular and payout plans of a scheme share one portfolio.`;
    paged($("#out"), rows, f => `<li><div class="grow"><a class="name" href="#fund-${esc(f.id)}">${esc(f.name)}</a>
      <span class="sub">${esc(f.amc)} · ${esc(f.cat)}</span><span class="sub">${f.asof ? `${f.s.length} stocks · as of ${day(f.asof)}` : "Holdings not available yet"}</span></div>${pickButton(f)}</li>`,
      "No fund matches. Try fewer words or clear the filters.");
  };
  for (const id of ["q", "group", "amc"]) $("#" + id).addEventListener("input", e => { ui[id] = e.target.value; draw(); });
  draw();
}

function fundView(id) {
  const f = byId.get(id);
  if (!f) return view.innerHTML = `<p class="note">This fund is not in the current data.</p>`;
  const head = `<h2>${esc(f.name)}</h2><p class="note">${esc(f.amc)} · ${esc(f.group)} · ${esc(f.cat)}</p>`;
  if (!f.asof) return view.innerHTML = head + `<p class="warn">No holdings are available for this fund yet.</p>`;
  const stockWeight = f.s.reduce((a, r) => a + r[1], 0);
  view.innerHTML = head + `${pickButton(f)}
    <div class="stats"><div><b>${f.s.length}</b><span>stocks</span></div><div><b>${stockWeight.toFixed(1)}%</b><span>of fund in stocks</span></div><div><b>${f.x.length}</b><span>exited since last filing</span></div></div>
    <p class="note">Holdings as of ${day(f.asof)}. ${f.prev ? `Changes are measured against ${day(f.prev)}.` : "No earlier filing to compare with."}</p>
    ${f.ok ? "" : `<p class="warn">Weights in this filing add up to ${f.total}%, not 100%. Check the fund house's own file before relying on it.</p>`}
    <div class="seg">${[["stocks", "Stocks"], ["changes", "Changes"], ["other", "Other assets"]].map(([k, l]) => `<button data-ftab="${k}" class="${ui.ftab === k ? "on" : ""}" aria-pressed="${ui.ftab === k}">${l}</button>`).join("")}</div>
    <div id="out"></div>`;
  const max = Math.max(1, ...f.s.map(r => r[1]));
  const row = r => { const s = DATA.stocks[r[0]]; return `<li><div class="grow"><a class="name" href="#stock-${esc(stockKey(r[0]))}">${esc(s[1])}</a><span class="sub">${esc(s[2] || "Industry not stated")}</span>
    <div class="meter" style="width:${Math.max(0, r[1] / max * 100)}%"></div></div><div class="num">${pct(r[1])}${change(f, r).html}</div></li>`; };
  const out = $("#out");
  if (ui.ftab === "stocks") paged(out, f.s, row, "This fund holds no individual stocks. See Other assets.");
  else if (ui.ftab === "changes") {
    const groups = {new: [], added: [], reduced: []};
    for (const r of f.s) groups[change(f, r).kind]?.push(r);
    groups.added.sort((a, b) => change(f, b).d - change(f, a).d);
    groups.reduced.sort((a, b) => change(f, a).d - change(f, b).d);
    const sections = [["New stocks", groups.new, row], ["Shares added", groups.added, row], ["Shares reduced", groups.reduced, row],
      ["Exited completely", f.x, r => `<li><div class="grow"><a class="name" href="#stock-${esc(stockKey(r[0]))}">${esc(DATA.stocks[r[0]][1])}</a></div><div class="num">0.00%<span class="chg down">was ${pct(r[1])}</span></div></li>`]];
    out.innerHTML = sections.map((s, i) => `<h3>${s[0]} (${s[1].length})</h3><div id="c${i}"></div>`).join("");
    sections.forEach((s, i) => paged($("#c" + i), s[1], s[2], "None in this period.", 25));
  } else {
    const sums = {};
    for (const o of f.o) sums[o[1]] = (sums[o[1]] || 0) + o[2];
    out.innerHTML = `<div class="stats">${Object.entries(sums).map(([k, v]) => `<div><b>${v.toFixed(1)}%</b><span>${KIND_LABEL[DATA.kinds[k]]}</span></div>`).join("")}</div><div id="o"></div>`;
    paged($("#o"), f.o, o => `<li><div class="grow"><span class="name">${esc(o[0])}</span><span class="sub">${KIND_LABEL[DATA.kinds[o[1]]]}${o[3] ? " · " + esc(o[3]) : ""}</span></div><div class="num">${pct(o[2])}</div></li>`, "No other assets in this filing.");
  }
}

/* ---------- compare ---------- */
function compareData() {
  const funds = picked.map(id => byId.get(id)).filter(Boolean);
  const map = new Map();
  funds.forEach((f, k) => { for (const r of f.s) { if (!map.has(r[0])) map.set(r[0], Array(funds.length).fill(null)); map.get(r[0])[k] = r; } });
  const rows = [...map].map(([i, cells]) => ({i, cells, n: cells.filter(Boolean).length, sum: cells.reduce((a, r) => a + (r ? r[1] : 0), 0)}))
    .sort((a, b) => b.n - a.n || b.sum - a.sum);
  const pairs = [];
  for (let a = 0; a < funds.length; a++) for (let b = a + 1; b < funds.length; b++) {
    const common = rows.filter(r => r.cells[a] && r.cells[b]);
    pairs.push({a, b, n: common.length, overlap: common.reduce((s, r) => s + Math.max(0, Math.min(r.cells[a][1], r.cells[b][1])), 0)});
  }
  return {funds, rows, pairs};
}
function compareView() {
  const {funds, rows, pairs} = compareData();
  if (ui.mode === "some" && funds.length < 3) ui.mode = "all";
  view.innerHTML = `<h2>Compare holdings</h2>
    <input id="cmpq" type="search" placeholder="Add a fund (2 to 4)" aria-label="Add a fund to compare" value="${esc(ui.cmpq)}" ${funds.length >= 4 ? "disabled" : ""}>
    <div id="sug"></div>
    ${funds.length ? `<ul class="list">${funds.map((f, k) => `<li><span class="key k${k}">${LETTERS[k]}</span><div class="grow"><a class="name" href="#fund-${esc(f.id)}">${esc(f.name)}</a><span class="sub">${f.s.length} stocks · as of ${day(f.asof)}</span></div><button data-pick="${esc(f.id)}" aria-label="Remove ${esc(f.name)}">Remove</button></li>`).join("")}</ul>` : ""}
    <div id="res"></div>`;
  $("#cmpq").addEventListener("input", e => { ui.cmpq = e.target.value; suggest(); });
  const suggest = () => {
    const q = ui.cmpq.trim();
    const list = q.length < 2 ? [] : DATA.funds.filter(f => f.s?.length && !picked.includes(f.id) && match(fundText(f), q)).slice(0, 8);
    $("#sug").innerHTML = list.length ? `<ul class="list">${list.map(f => `<li><div class="grow"><span class="name">${esc(f.name)}</span><span class="sub">${esc(f.amc)} · ${esc(f.cat)}</span></div><button data-pick="${esc(f.id)}">Add</button></li>`).join("")}</ul>` : q.length >= 2 ? `<p class="note">No fund with stock holdings matches.</p>` : "";
  };
  suggest();
  const res = $("#res");
  if (funds.length < 2) return res.innerHTML = `<p class="note">Add at least two funds to see the stocks they share.</p>`;
  const common = rows.filter(r => r.n === funds.length).length;
  res.innerHTML = `${new Set(funds.map(f => f.asof)).size > 1 ? `<p class="warn">These funds have different filing dates, so some differences may come from timing.</p>` : ""}
    ${funds.some(f => !f.ok) ? `<p class="warn">One of these filings does not add up to 100%. Treat its weights with care.</p>` : ""}
    <h3>Overlap by weight</h3>
    <ul class="list">${pairs.map(p => `<li><span class="key k${p.a}">${LETTERS[p.a]}</span><span class="key k${p.b}">${LETTERS[p.b]}</span><div class="grow"><span class="sub">${p.n} stocks in both</span><div class="meter" style="width:${Math.min(100, p.overlap)}%"></div></div><div class="num">${pct(p.overlap)}</div></li>`).join("")}</ul>
    <p class="note">Overlap adds up the smaller of the two weights for every stock both funds hold. ${funds.length > 2 ? `${common} stocks are in all ${funds.length} funds.` : ""}</p>
    <div class="seg">${[["all", "All stocks"], ["common", funds.length > 2 ? "In all funds" : "In both"], ...(funds.length > 2 ? [["some", "In 2 or more"]] : []), ["only", "Only in one"]].map(([k, l]) => `<button data-mode="${k}" class="${ui.mode === k ? "on" : ""}" aria-pressed="${ui.mode === k}">${l}</button>`).join("")}<button id="copy">Copy table</button></div>
    <div id="tbl"></div>`;
  const shown = rows.filter(r => ui.mode === "all" || (ui.mode === "common" && r.n === funds.length) || (ui.mode === "some" && r.n > 1) || (ui.mode === "only" && r.n === 1));
  let n = 0;
  $("#tbl").innerHTML = shown.length ? `<p class="note">${shown.length} stocks. ▲ ▼ show shares added or reduced since each fund's previous filing.</p><div class="scroll"><table><thead><tr><th>Stock</th>${funds.map((f, k) => `<th><span class="key k${k}" title="${esc(f.name)}">${LETTERS[k]}</span></th>`).join("")}</tr></thead><tbody></tbody></table></div><button class="more">Show more</button>` : `<p class="note">No stocks in this view.</p>`;
  const mark = (f, r) => { if (!r) return "–"; const c = change(f, r);
    return pct(r[1]) + (c.kind === "new" ? `<span class="chg up">New</span>` : c.kind === "added" ? `<span class="chg up">▲</span>` : c.kind === "reduced" ? `<span class="chg down">▼</span>` : ""); };
  if (shown.length) {
    const more = $("#tbl .more");
    const next = () => { $("#tbl tbody").insertAdjacentHTML("beforeend", shown.slice(n, n + 80).map(r => `<tr><td><a href="#stock-${esc(stockKey(r.i))}">${esc(DATA.stocks[r.i][1])}</a></td>${r.cells.map((c, k) => `<td>${mark(funds[k], c)}</td>`).join("")}</tr>`).join("")); n += 80; more.hidden = n >= shown.length; };
    more.onclick = next; next();
  }
  $("#copy").onclick = () => {
    const q = s => { s = String(s); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const csv = [["Stock", "ISIN", ...funds.map(f => `${f.name} % (${f.asof})`)].map(q).join(","),
      ...shown.map(r => [q(DATA.stocks[r.i][1]), q(DATA.stocks[r.i][0]), ...r.cells.map(c => c ? c[1] : "")].join(","))].join("\n");
    (navigator.clipboard ? navigator.clipboard.writeText(csv) : Promise.reject()).then(() => toast(`Copied ${shown.length} rows. Paste into Excel or Sheets.`), () => toast("Copying is not allowed here."));
  };
}

/* ---------- stocks ---------- */
function stocksView() {
  view.innerHTML = `<input id="sq" type="search" placeholder="Search a company or ISIN" aria-label="Search stocks" value="${esc(ui.sq)}"><p class="note">Sorted by the number of funds holding each stock.</p><div id="out"></div>`;
  const all = DATA.stocks.map((s, i) => ({s, i, h: holders[i]})).sort((a, b) => b.h.now.length - a.h.now.length || a.s[1].localeCompare(b.s[1]));
  const draw = () => paged($("#out"), all.filter(x => match(`${x.s[1]} ${x.s[0]} ${x.s[2]}`, ui.sq)), x => `<li><div class="grow"><a class="name" href="#stock-${esc(stockKey(x.i))}">${esc(x.s[1])}</a><span class="sub">${esc(x.s[2] || "Industry not stated")}</span></div><div class="num">${x.h.now.length}<span class="chg flat">funds</span></div></li>`, "No company matches.");
  $("#sq").addEventListener("input", e => { ui.sq = e.target.value; draw(); });
  draw();
}
function stockView(key) {
  const i = stockIndex(key);
  if (i < 0) return view.innerHTML = `<p class="note">This stock is not in the current data.</p>`;
  const s = DATA.stocks[i];
  const inGroup = ([f]) => !ui.sgroup || f.group === ui.sgroup;
  const now = holders[i].now.filter(inGroup).sort((a, b) => b[1][1] - a[1][1]);
  const gone = holders[i].gone.filter(inGroup).sort((a, b) => b[1][1] - a[1][1]);
  const sets = {all: now, new: [], added: [], reduced: [], exited: gone};
  for (const h of now) sets[change(h[0], h[1]).kind]?.push(h);
  sets.all = now;
  const groups = [...new Set([...holders[i].now, ...holders[i].gone].map(h => h[0].group))].sort();
  view.innerHTML = `<h2>${esc(s[1])}</h2><p class="note">${esc(s[2] || "Industry not stated")}${s[0] ? " · " + esc(s[0]) : ""}</p>
    ${s[3] ? `<p class="warn">The price moved sharply between filings. A split, bonus or demerger may explain share changes.</p>` : ""}
    <select id="sgroup" aria-label="Fund type">${options(groups, ui.sgroup, "All fund types")}</select>
    <div class="seg">${[["all", "Holding"], ["new", "New"], ["added", "Added"], ["reduced", "Reduced"], ["exited", "Exited"]].map(([k, l]) => `<button data-stab="${k}" class="${ui.stab === k ? "on" : ""}" aria-pressed="${ui.stab === k}">${l} ${sets[k].length}</button>`).join("")}</div><div id="out"></div>`;
  $("#sgroup").addEventListener("input", e => { ui.sgroup = e.target.value; stockView(key); });
  paged($("#out"), sets[ui.stab], ([f, r]) => `<li><div class="grow"><a class="name" href="#fund-${esc(f.id)}">${esc(f.name)}</a><span class="sub">${esc(f.cat)} · ${day(f.asof)}</span></div><div class="num">${ui.stab === "exited" ? `0.00%<span class="chg down">was ${pct(r[1])}</span>` : pct(r[1]) + change(f, r).html}</div></li>`, "No funds in this view.");
}

/* ---------- updates ---------- */
function updatesView() {
  const c = store.get("changed", null);
  const fresh = (c?.ids || []).map(id => byId.get(id)).filter(Boolean).sort((a, b) => picked.includes(b.id) - picked.includes(a.id));
  const top = key => holders.map((h, i) => ({i, n: key(h)})).filter(x => x.n).sort((a, b) => b.n - a.n).slice(0, 10);
  const active = f => !["Index", "ETF"].includes(f.group);
  const list = rows => `<ul class="list">${rows.map(x => `<li><div class="grow"><a class="name" href="#stock-${esc(stockKey(x.i))}">${esc(DATA.stocks[x.i][1])}</a></div><div class="num">${x.n}<span class="chg flat">funds</span></div></li>`).join("")}</ul>`;
  view.innerHTML = `<h2>Updates</h2>
    <div class="stats"><div><b>${day(MAN.latest_month_end)}</b><span>latest month-end</span></div><div><b>${day(MAN.latest_as_of)}</b><span>latest filing of any kind</span></div></div>
    ${PREVIEW ? `<p class="warn">This web preview is a fixed snapshot prepared ${stamp(MAN.built_at)}. It does not update itself. The app updates once its data job is set up.</p>` : `<p class="note">Data prepared ${stamp(MAN.built_at)}. Last checked ${stamp(lastChecked)}.</p>
    <button id="check">Check for new holdings</button>`}
    <p class="note">Fund houses publish portfolios after each month ends, and some debt funds every fortnight. The app picks up new filings after the data job publishes them. Daily trades are not published.</p>
    ${fresh.length ? `<h3>New filings received on ${stamp(c.at)}</h3><div id="fresh"></div>` : ""}
    <h3>Newly bought by the most active funds</h3>${list(top(h => h.now.filter(([f, r]) => active(f) && f.prev && r[4] === null).length))}
    <h3>Fully sold by the most active funds</h3>${list(top(h => h.gone.filter(([f]) => active(f)).length))}
    <p class="note">Active funds means all funds except index funds and ETFs. Each fund is compared with its own previous filing.</p>
    <h3>About this data</h3>
    <p class="note">Compiled from fund houses' statutory portfolio disclosures by the open <a href="https://github.com/kushagra-agarwal-a/fund-holdings-data" target="_blank" rel="noopener">fund-holdings-data</a> project. This app is independent and is not affiliated with any fund house, AMFI or SEBI. It is for information only and is not investment advice. Verify figures with the fund house.</p>`;
  if (!PREVIEW) $("#check").onclick = () => checkForUpdate(true);
  if (fresh.length) paged($("#fresh"), fresh, f => `<li><div class="grow"><a class="name" href="#fund-${esc(f.id)}">${esc(f.name)}</a><span class="sub">${picked.includes(f.id) ? "In your comparison · " : ""}as of ${day(f.asof)}</span></div></li>`, "", 15);
}

/* ---------- routing ---------- */
function route() {
  const h = location.hash.slice(1);
  const m = h.match(/^(fund|stock)-(.+)$/);
  return m ? [m[1], decodeURIComponent(m[2])] : [["funds", "compare", "stocks", "updates"].includes(h) ? h : "funds"];
}
let depth = 0, shownHash = null;
function render() {
  if (!DATA) return;
  const [name, arg] = route();
  const moved = shownHash !== location.hash;
  shownHash = location.hash;
  ({funds: fundsView, fund: fundView, compare: compareView, stocks: stocksView, stock: stockView, updates: updatesView})[name](arg);
  const tab = name === "fund" ? "funds" : name === "stock" ? "stocks" : name;
  document.querySelectorAll("[data-tab]").forEach(a => a.toggleAttribute("aria-current", false));
  $(`[data-tab="${tab}"]`).setAttribute("aria-current", "page");
  $("#back").hidden = !(arg && depth);
  badge();
  if (moved) window.scrollTo(0, 0);
}
window.addEventListener("hashchange", () => { depth++; ui.ftab = "stocks"; ui.stab = "all"; ui.sgroup = ""; render(); });
$("#back").onclick = () => history.back();
view.addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  const y = window.scrollY;
  if (b.dataset.pick) {
    if (!togglePick(b.dataset.pick)) return;
    if (route()[0] === "compare") { ui.cmpq = ""; render(); }
    else { const on = picked.includes(b.dataset.pick); b.classList.toggle("on", on); b.textContent = on ? "Added" : "Compare"; b.setAttribute("aria-pressed", on); }
    return;
  }
  for (const k of ["ftab", "stab", "mode"]) if (b.dataset[k]) { ui[k] = b.dataset[k]; render(); window.scrollTo(0, y); }
});
boot();
})();
