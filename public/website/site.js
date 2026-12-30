/* The Nashoba and J's websites. One page of code for both sites and every template.
   Words, photos and the template come from Media Center > Website. Hours of operation come from Media Center > Hours. Menus, bottles, music and events come from the app. */
(function () {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const q = new URLSearchParams(location.search), draft = q.get("preview") === "draft";
  let edit = draft && q.get("edit") === "1" && window.parent !== window;
  const mini = q.get("mini") === "1", template = draft ? q.get("template") || "" : "", HASH = !!window.WEBSITE_HASH, ROOT = window.WEBSITE_ROOT ?? "/website/";
  let API = draft ? "/api/media/website/preview" : "/api/public/website";
  let draftVersion = 0, staffPage = false;
  const still = matchMedia("(prefers-reduced-motion:reduce)").matches || mini;
  let D, site = "winery", page = "", picked = "", tab = {}, group = "Fruit wine", all = false, timer, talk = [];
  const SHOP = "/api/public/website/shop", CARTKEY = "nashoba-shop-cart";
  let shop = null, item = null, cart = null, shopGroup = "All", shopFind = "", shopBusy = false, shopNote = "";
  const JSPAGES = ["dinner", "lunch", "brunch"];
  const HOLD = { js: "https://www.opentable.com/r/js-at-nashoba-winery-bolton" };
  const tableOnSite = (link) => !link || /opentable\.com/i.test(String(link)) || String(link).includes("js-restaurant/reserve");
  const jsBooksHere = () => tableOnSite(D.activities.dinner?.link);
  const reserveGo = (label, cls = "btn") => jsBooksHere() ? inside("js", "reserve", label, cls) : out(D.activities.dinner?.link || HOLD.js, label, cls);
  const otFrame = () => `<iframe class="otframe" title="Reserve a table at J’s Restaurant" src="${esc(ROOT)}opentable.html"></iframe>`;
  const reserveNote = () => `<p class="reservenote">${t("text.js.reserve")}</p>`;
  const reserveSection = () => jsBooksHere() ? `<section id="reserve" class="tint reserve"><div class="head"><div><h2>Reserve a table</h2></div></div>${otFrame()}${reserveNote()}<p class="fine">If the form doesn’t load, <a href="${esc(HOLD.js)}" target="_blank" rel="noopener">open the reservation page</a>.</p></section>` : "";

  /* ---------- Addresses ---------- */
  const where = () => {
    const path = HASH ? (location.hash.slice(1) || D.paths.winery) : location.pathname + location.search;
    const [p, query] = path.split("?"), js = p.startsWith(D.paths.js), rest = p.slice((js ? D.paths.js : D.paths.winery).length).replace(/^\/|\/$/g, "");
    return { site: js ? "js" : "winery", page: rest, date: new URLSearchParams(query || "").get("date") };
  };
  const url = (s, p = "", date = "") => {
    const keep = new URLSearchParams();
    if (!HASH && draft) for (const k of ["preview", "edit", "template"]) if (q.get(k)) keep.set(k, q.get(k));
    if (date) keep.set("date", date);
    return (HASH ? "#" : "") + D.paths[s] + (p ? "/" + p : "") + (keep.size ? "?" + keep : "");
  };
  function go(href, anchor) {
    history.pushState({}, "", href);
    draw();
    if (anchor) $("#" + anchor)?.scrollIntoView();
    else scrollTo(0, 0);
    if (!anchor) $("h1")?.focus({ preventScroll: true });
  }

  /* ---------- Small pieces ---------- */
  const words = (path) => { const [a, ...r] = path.split("."); if (a === "text") return D.text[r.join(".")] ?? ""; const x = D.activities[r[0]]; return r[1] === "facts" ? x.facts[r[2]] : x[r[1]]; };
  const t = (path) => (edit ? `<span data-e="${path}">${esc(words(path)) || "Add words here"}</span>` : esc(words(path)));
  const src = (s) => (s.startsWith("/website/") ? ROOT + s.slice(9) : s);
  const pic = (p, path, x = "") => `<img src="${esc(src(p.src))}" alt="${esc(p.alt)}" ${path && edit ? `data-p="${path}"` : ""} ${x}>`;
  const photo = (k, x = 'loading="lazy"') => (D.photo[k] ? pic(D.photo[k], "photo." + k, x) : "");
  const change = (path) => (edit || staffPage ? `<button type="button" class="swap" data-swap="${path}">Replace</button>` : "");
  const out = (link, label, cls = "btn") => (link ? link.startsWith("/") ? `<a class="${cls}" href="${esc(link)}" ${HASH ? 'target="_blank" rel="noopener"' : ""}>${label}</a>` : `<a class="${cls}" href="${esc(link)}" target="_blank" rel="noopener">${label}</a>` : "");
  const book = (id, cls) => { if (id === "shop") return inside("winery", "store", t("activities.shop.button") || "Shop online", cls); if (JSPAGES.includes(id) && tableOnSite(D.activities[id]?.link)) return inside("js", "reserve", t(`activities.${id}.button`) || "Reserve a table", cls); const a = D.activities[id]; return a?.link ? out(a.link, t(`activities.${id}.button`), cls) : ""; };
  const inside = (s, p, label, cls = "more", date = "") => `<a class="${cls}" href="${esc(url(s, p, date))}" data-in>${label}</a>`;
  const fmt = (d, o) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o }).format(new Date(d + "T12:00:00Z"));
  const add = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  const clock = (h) => { const [a, b] = h.split(":").map(Number); return (a % 12 || 12) + (b ? ":" + String(b).padStart(2, "0") : "") + (a < 12 ? " am" : " pm"); };
  const from = (h) => clock(h.start) + (h.end ? " to " + clock(h.end) : "");
  const isDate = (s) => /^\d{4}-\d\d-\d\d$/.test(s || "") && !isNaN(Date.parse(s));
  async function plan(d) {
    if (D.days[d]) return D.days[d];
    const r = await fetch(`${API}/day?date=${d}`, { credentials: "include" });
    if (!r.ok) throw new Error("day");
    return (D.days[d] = await r.json());
  }

  /* ---------- Shared parts ---------- */
  const NAV = {
    winery: [["today", "What’s on"], ["taste", "Tastings and tours"], ["eat", "Eat"], ["music", "Music"], ["special", "Public Events & Festivals"], ["drinks", "Our drinks"], ["store", "Shop"], ["events", "Private Functions"], ["visit", "Visit"]],
    js: [["menus", "Menus"], ["today", "Hours"], ["kitchen", "Our kitchen"], ["story", "Our story"], ["know", "Before you come"], ["private", "Private Functions"]],
  };
  const nav = () => `<a class="skip" href="#main" data-skip>Skip to the page</a><header class="top"><a class="brand" href="${esc(url(site))}" data-in aria-label="${site === "js" ? "J’s Restaurant" : "Nashoba Valley Winery, Distillery, Brewery and home of J’s Restaurant"}, home"><img src="${ROOT}img/${site === "js" ? "jlogo" : "logo"}.png" alt="">${site === "js" ? "<span>at Nashoba Winery</span>" : "<span class=\"who\"><b>Nashoba Valley Winery</b><span>Distillery, Brewery and home of J’s Restaurant</span></span>"}</a>
<button class="burger" aria-expanded="false" aria-controls="nav">Menu</button><nav id="nav" aria-label="Main">${NAV[site].map(([id, n]) => id === "store" ? `<a href="${esc(url("winery", "store"))}" data-in>${n}</a>` : `<a href="${esc(url(site))}" data-to="${id}">${n}</a>`).join("")}${site === "js" ? inside("winery", "", "The winery", "other") : inside("js", "", "J’s Restaurant", "other")}</nav>
${site === "js" ? reserveGo("Reserve", "btn small") : `${inside("winery", "store/cart", cart?.totalQuantity ? `Cart (${cart.totalQuantity})` : "Cart", "btn alt small")}<a class="btn small" href="${esc(url("winery", "tasting"))}" data-in>Book</a>`}</header>`;
  const notices = () => D.notices.map((n) => `<p class="notice">${esc(n)}</p>`).join("");
  const foot = () => `<footer><div><b>Nashoba Valley Winery</b><p>100 Wattaquadock Hill Road<br>Bolton, MA 01740</p><p>${esc(D.status.winery.text)}</p></div><div><b>J’s Restaurant</b><p>92 Wattaquadock Hill Road<br>Bolton, MA 01740</p><p>${esc(D.status.js.text)}</p></div><div><b>Get in touch</b><p><a href="mailto:support@nashobawinery.com">support@nashobawinery.com</a></p><p>${inside("winery", "store", "Shop online", "")}</p><p>${out("/private-events", "Private Functions", "")}</p><p>${out("/why-nashoba", "Why Nashoba?", "")}</p></div><p class="fine">Tastings and alcohol are for guests 21 and over. Please choose a driver before you visit.</p></footer>
<button class="askfab" data-ask>Ask us anything</button>`;
  const head = (h, p, extra = "") => `<div class="head"><div><h2>${t("text." + h)}</h2>${p ? `<p>${t("text." + p)}</p>` : ""}</div>${extra}</div>`;
  const arrows = `<div class="arrows"><button aria-label="Back">←</button><button aria-label="Forward">→</button></div>`;

  function hero() {
    const js = site === "js", s = D.status[site], keys = js ? ["js.warm", "js.2", "js.3"] : ["spring.1", "spring.2", "spring.3", "summer.1", "summer.3", "fall.1", "fall.2", "fall.3"].filter((k) => D.photo[k]?.src);
    return `<section class="hero"><div class="in"><h1 tabindex="-1">${t(js ? "text.js.title" : "text.home.title")}</h1><p class="lead">${t(js ? "text.js.intro" : "text.home.intro")}</p>
<div class="go">${js ? reserveGo("Reserve a table") + `<a class="btn alt" href="#" data-to="menus">See the menus</a>` : `<a class="btn" href="#" data-to="today">What’s happening today</a><a class="btn alt" href="#" data-to="today" data-pickday>Pick another day</a>`}</div>
<p class="live ${s.open ? "on" : ""}">${esc(s.text)}</p>
<form class="askline" data-askform><input aria-label="Ask a question" maxlength="400" placeholder="${js ? "Ask us: What’s vegetarian?" : "Ask us: Can I bring my dog?"}" autocomplete="off"><button>Ask</button></form></div>
<div class="photos">${keys.map((k, i) => pic(D.photo[k], "photo." + k, `class="slide ${i ? "" : "on"}" ${i ? 'aria-hidden="true" loading="lazy"' : ""}`)).join("")}<button class="pause" aria-label="Pause the photos">❚❚</button>${edit || staffPage ? `<div class="swaps">${keys.map((k, i) => `<button type="button" class="swap" data-swap="photo.${k}">Replace photo ${i + 1}</button>`).join("")}</div>` : ""}</div></section>`;
  }

  /* ---------- What's happening ---------- */
  const weekTable = (loc, caption) => {
    const rows = D.week?.[loc] || [];
    return rows.length ? `<table class="week"${edit ? ` data-hours="${loc}" tabindex="0"` : ""}><caption>${esc(caption)}</caption>${rows.map((w) => `<tr><th scope="row">${esc(w.days)}</th><td>${esc(w.text).replace(/\n/g, "<br>")}</td></tr>`).join("")}</table>` : "";
  };
  const farmHours = () => `<div class="weeks">${weekTable("winery", "Winery hours")}${weekTable("knoll", "The Knoll")}${weekTable("pavilion", "The Pavilion")}${weekTable("js", "J’s Restaurant")}</div>`;
  const placeHours = (id) => ({ knoll: "knoll", pavilion: "pavilion", plates: "pavilion", dinner: "js", lunch: "js", brunch: "js" }[id] || (site === "js" ? "js" : "winery"));
  const planner = () => `<section id="today" class="today">${site === "js" ? head("js.open", "js.open.intro") : head("today.title", "today.intro")}
<div class="dates"><div class="strip" role="group" aria-label="Next 14 days"></div><label class="pick">Another date<input type="date"></label></div><div class="plan" aria-live="polite"></div>
${site === "js" ? weekTable("js", "Our usual week") : ""}</section>`;
  async function drawPlan(d) {
    const root = $("#today");
    if (!root) return;
    const t0 = D.now.date, max = add(t0, 365);
    picked = d < t0 ? t0 : d > max ? max : d;
    $(".strip", root).innerHTML = Array.from({ length: 14 }, (_, i) => add(t0, i)).map((x, i) => `<button data-day="${x}" aria-pressed="${x === picked}" aria-label="${esc(fmt(x, { weekday: "long", month: "long", day: "numeric" }))}">${i ? fmt(x, { weekday: "short" }) : "Today"}<b>${+x.slice(8)}</b>${fmt(x, { month: "short" })}</button>`).join("");
    const inp = $(".pick input", root);
    inp.min = t0; inp.max = max; inp.value = picked;
    const box = $(".plan", root), mine = picked;
    let p;
    try { p = await plan(picked); } catch { box.innerHTML = `<p class="note">We couldn’t load that day. Please try again.</p>`; return; }
    if (mine !== picked || !box.isConnected) return;
    const js = site === "js", items = js ? p.items.filter((i) => i.place === "js") : p.items;
    const alerts = (p.alerts || []).filter((a) => !js || a.place === "js" || a.place === "all");
    const notes = (js ? [p.js.why].filter(Boolean) : p.notes).filter((n) => !alerts.length || (n !== p.js.why && n !== p.winery.why));
    const live = (i) => picked === t0 && D.now.min >= i.start && D.now.min < i.end;
    const key = js ? (p.js.open ? "js.room" : "js.3") : `${p.season === "winter" ? "fall" : p.season}.1`;
    const closed = alerts.length ? `<div class="closed"><p class="closed-h">${picked === t0 ? "Not open today" : "Not open on this date"}</p>${alerts.map((a) => `<p>${esc(a.text)}</p>`).join("")}</div>` : "";
    box.innerHTML = `<div class="photo">${photo(key)}${change("photo." + key)}</div><div class="prog"><h3>${picked === t0 ? "Today, " : ""}${esc(p.label)}${picked.slice(0, 4) !== t0.slice(0, 4) ? ", " + picked.slice(0, 4) : ""}</h3>
${items.map((i) => `<a class="row" href="${esc(url(i.place === "js" ? "js" : "winery", i.happening ? i.happening.id : i.activity, picked))}" data-in><span class="time">${esc(i.when)}</span><span><b>${esc(i.title)}</b>${live(i) ? "<em>On now</em>" : ""}<small>${esc(i.detail.length > 120 ? i.detail.slice(0, i.detail.lastIndexOf(" ", 117)) + "…" : i.detail)}</small></span><i aria-hidden="true">→</i></a>`).join("")}
${closed}${notes.map((n) => `<p class="note">${esc(n)}</p>`).join("")}${js && p.nextJs ? `<button class="btn alt" data-day="${p.nextJs}">See ${esc(fmt(p.nextJs, { weekday: "long", month: "long", day: "numeric" }))}</button>` : ""}</div>`;
  }

  /* ---------- Menus and drinks ---------- */
  const TAG = { GF: "Gluten free", GFO: "Gluten free on request", V: "Vegetarian", VG: "Vegan", VO: "Vegetarian on request", DF: "Dairy free", N: "Contains nuts" };
  const dish = (i) => `<div class="dish"><div class="n"><span>${esc(i.name)}${(i.tags || []).map((x) => ` <abbr title="${esc(TAG[x] || x)}">${esc(x)}</abbr>`).join("")}</span><span>${esc(i.price)}</span></div>${i.desc ? `<p>${esc(i.desc)}</p>` : ""}${i.drink ? `<button class="more" data-pour="${esc(i.drink)}" aria-expanded="false">Goes with ${esc(i.pair)}</button>` : i.pair ? `<p>Goes with ${esc(i.pair)}</p>` : ""}</div>`;
  const menuHtml = (k) => {
    const m = D.menus[k];
    if (!m?.length) return `<p class="note">This menu isn’t available right now. Please check back soon.</p>`;
    const tags = [...new Set(m.flatMap((s) => s.items.flatMap((i) => i.tags || [])))].filter((x) => TAG[x]);
    return `<div class="menu">${m.map((s) => `<div class="sec">${s.name ? `<h3>${esc(s.name)}</h3>` : ""}${s.note ? `<p>${esc(s.note)}</p>` : ""}${s.items.map(dish).join("")}</div>`).join("")}</div><p class="fine">${tags.length ? tags.map((x) => `${x}: ${TAG[x].toLowerCase()}`).join(". ") + ". " : ""}Eating raw or undercooked meat, poultry, eggs or seafood may raise your risk of food-borne illness. Please email us about allergies before you visit, and tell your server.</p>`;
  };
  const menus = (id, h, p) => {
    const keys = Object.keys(D.menuNames).filter((k) => D.menuNames[k].place === site), k = keys.includes(tab[site]) ? tab[site] : keys[0];
    return keys.length ? `<section id="${id}" class="tint">${head(h, p, keys.length > 1 ? `<div class="tabs" role="group" aria-label="Choose a menu">${keys.map((x) => `<button data-tab="${x}" aria-pressed="${x === k}">${esc(D.menuNames[x].name)}</button>`).join("")}</div>` : "")}<div class="menubox">${menuHtml(k)}</div></section>` : "";
  };
  const GROUPS = ["Fruit wine", "Grape wine", "Spirits", "Beer, cider and cans"];
  const drinks = () => D.drinks.length ? `<section id="drinks">${head("drinks.title", "drinks.intro")}<div class="find"><input type="search" aria-label="Search our drinks" placeholder="Search: dry, blueberry, gin"><div class="tabs" role="group" aria-label="Kind of drink">${GROUPS.map((g) => `<button data-group="${g}">${g}</button>`).join("")}</div></div><div class="bottles"></div><button class="btn alt" data-alldrinks>Show all</button> ${inside("winery", "store", "Shop online", "btn")}</section>` : "";
  function drawDrinks() {
    const root = $("#drinks");
    if (!root) return;
    const s = $("input", root).value.trim().toLowerCase(), L = D.drinks.filter((d) => (s ? ` ${d.name} ${d.group} ${d.desc}`.toLowerCase().replace(/[^a-z0-9é]+/g, " ").includes(" " + s) : d.group === group));
    $$("[data-group]", root).forEach((b) => b.setAttribute("aria-pressed", !s && b.dataset.group === group));
    const S = all || s ? L : L.slice(0, 9);
    $(".bottles", root).innerHTML = S.map((d) => `<div class="dish"><div class="n"><span>${esc(d.name)}</span><span>${esc(d.price)}</span></div>${d.desc ? `<p>${esc(d.desc)}</p>` : ""}</div>`).join("") || `<p>Nothing matches that word. Try “dry”, “blueberry” or “oak”.</p>`;
    const b = $("[data-alldrinks]", root);
    b.hidden = S.length >= L.length; b.textContent = `Show all ${L.length}`;
  }

  /* ---------- The two home pages ---------- */
  const card = (id, s = "winery") => { const a = D.activities[id]; return a ? `<article class="card"><div class="photo">${pic(a.photo, `activities.${id}.photo`, 'loading="lazy"')}${change(`activities.${id}.photo`)}</div><div class="in"><h3>${t(`activities.${id}.title`)}</h3>${a.price ? `<strong>${t(`activities.${id}.price`)}</strong>` : ""}<p>${t(`activities.${id}.short`)}</p><div>${inside(s, id, "Read more", "more cover")}${book(id, "more")}</div></div></article>` : ""; };
  const feature = (id, key, h, p, buttons, flip) => `<section id="${id}" class="feature ${flip ? "flip" : ""}"><div class="photo">${photo(key)}${change("photo." + key)}</div><div class="in"><h2>${t("text." + h)}</h2><p>${t("text." + p)}</p><div class="go">${buttons}</div></div></section>`;
  const WALK = ["vineyard", "orchard", "cellar", "stills", "brewery", "table"];
  const music = () => {
    const g = D.happenings.filter((h) => h.kind === "music").slice(0, 8), e = D.happenings.filter((h) => h.kind !== "music").slice(0, 6);
    const row = (h) => `<a class="gig" href="${esc(url("winery", h.id, h.date))}" data-in><span class="d">${fmt(h.date, { month: "short" })}<b>${+h.date.slice(8)}</b>${fmt(h.date, { weekday: "short" })}</span><span><strong>${esc(h.title.replace(/^Live music: /, ""))}</strong><small>${esc(from(h))}${h.where ? ", " + esc(h.where) : ""}</small></span></a>`;
    const fest = `<section id="special"><div class="head"><div><h2>Public Events &amp; Festivals</h2><p>Festivals, Sip and Shop, and other days open to everyone.</p></div></div>${e.length ? `<div class="gigs">${e.map(row).join("")}</div>` : `<p class="note">No public events are listed just now. See What’s on for today’s hours and music.</p>`}</section>`;
    return (g.length ? `<section id="music">${head("music.title", "music.intro")}<div class="gigs">${g.map(row).join("")}</div></section>` : "") + fest;
  };
  const grid = (rows) => `<dl class="facts">${rows.map(([h, k]) => `<div><dt>${h}</dt><dd>${t("text." + k)}</dd></div>`).join("")}</dl>`;
  const HOME = {
    winery: () => hero() + notices() + planner() +
      `<section class="walk" aria-label="A walk around the farm"><div class="stick">${WALK.map((w, i) => { const shot = w === "orchard" && /sunrise|winter|jswinter/i.test(D.photo["walk.orchard"]?.src || "") ? D.photo["spring.1"] : D.photo["walk." + w]; return shot ? pic(shot, "photo.walk." + w, `class="${i ? "" : "on"}" loading="lazy"`) : ""; }).join("")}</div><div class="steps">${WALK.map((w) => `<div class="step"><div><h2>${t("text.walk." + w)}</h2><p>${t(`text.walk.${w}.text`)}</p>${change("photo.walk." + w)}</div></div>`).join("")}</div></section>` +
      `<section id="taste">${head("taste.title", "taste.intro", arrows)}<div class="cards">${Object.keys(D.activities).filter((x) => !JSPAGES.includes(x) && x !== "plates" && x !== "knoll").map((x) => card(x)).join("")}</div></section>` +
      (D.activities.knoll ? `<section id="knoll"><div class="head"><div><h2>${t("activities.knoll.title")}</h2><p>${t("activities.knoll.short")}</p></div></div><div class="cards three">${card("knoll")}</div></section>` : "") +
      menus("eat", "eat.title", "eat.intro") + feature("jteaser", "jteaser", "jteaser.title", "jteaser.text", inside("js", "", "Visit J’s", "btn") + reserveGo("Reserve a table", "btn alt")) + music() + drinks() +
      feature("events", "events", "events.title", "events.text", out("/private-events", "See Private Functions") + out("/why-nashoba", "Why Nashoba?", "btn alt"), true) +
      `<section id="visit" class="tint">${head("visit.title")}${farmHours()}${grid([["Find us", "visit.find"], ["Dogs", "visit.dogs"], ["Apple picking", "visit.apples"], ["Rewards", "visit.rewards"]])}${out("https://www.google.com/maps/search/?api=1&query=Nashoba+Valley+Winery+Bolton+MA", "Get directions", "btn alt")}</section>`,
    js: () => hero() + notices() + menus("menus", "js.menus", "js.menus.intro") + planner() + reserveSection() +
      `<section id="kitchen">${head("js.kitchen", "js.kitchen.intro", arrows)}<div class="cards shots">${[1, 2, 3, 4, 5, 6, 7].map((n) => `<figure>${photo("k." + n)}${change("photo.k." + n)}<figcaption>${esc(D.photo["k." + n]?.alt)}</figcaption></figure>`).join("")}</div></section>` +
      feature("story", "js.story", "js.story", "js.story.text", `<p class="award">${t("text.js.award")}</p>`) +
      `<section id="know">${head("js.know")}${weekTable("js", "J’s hours")}${grid([["Reservations", "js.reserve"], ["Larger groups", "js.large"], ["Allergies", "js.allergies"], ["Bringing a cake", "js.cake"], ["Find us", "js.find"]])}</section>` +
      feature("private", "js.private", "js.private", "js.private.text", out("/private-events", "See Private Functions"), true),
  };

  /* ---------- Shop: catalog and cart stay on this site, checkout goes to Shopify ---------- */
  const shopKind = () => site !== "winery" ? "" : page === "store" ? "list" : page === "store/cart" ? "cart" : page.startsWith("store/") ? "item" : "";
  const shopHandle = () => page.startsWith("store/") && page !== "store/cart" ? page.slice(6) : "";
  const money = (n) => n || "";
  const saveCart = (c) => { cart = c; try { if (c?.id) localStorage.setItem(CARTKEY, c.id); else localStorage.removeItem(CARTKEY); } catch { /* private mode */ } };
  async function loadCart() {
    let id = "";
    try { id = localStorage.getItem(CARTKEY) || ""; } catch { id = ""; }
    if (!id) { cart = null; return; }
    try {
      const r = await fetch(`${SHOP}/cart?id=${encodeURIComponent(id)}`);
      const j = await r.json().catch(() => ({}));
      saveCart(j.cart || null);
    } catch { /* keep the last cart we had */ }
  }
  async function changeCart(body) {
    shopBusy = true; shopNote = "";
    try {
      const r = await fetch(`${SHOP}/cart`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cartId: cart?.id, ...body }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "The cart couldn’t be updated.");
      saveCart(j.cart);
      shopNote = body.action === "add" ? "Added to your cart." : "";
    } catch (e) { shopNote = e.message || "The cart couldn’t be updated."; }
    shopBusy = false;
  }
  const shopPic = (img, alt) => img?.url ? `<img src="${esc(img.url)}" alt="${esc(img.alt || alt)}" loading="lazy">` : `<div class="nopic" aria-hidden="true"></div>`;
  function shopList() {
    const products = shop?.products || [];
    const groups = ["All", ...(shop?.groups || [])];
    const s = shopFind.trim().toLowerCase();
    const L = products.filter((p) => (shopGroup === "All" || p.group === shopGroup) && (!s || `${p.title} ${p.group} ${p.description}`.toLowerCase().includes(s)));
    return `<article class="act shop"><a class="back" href="${esc(url("winery"))}" data-in>← Back to the farm</a>
<div class="shophead"><h1 tabindex="-1">Shop</h1><p class="lead">Wines, spirits, beer, cider, gifts and more from the farm. Alcohol is for guests 21 and over.</p></div>
<div class="find"><input type="search" data-shopfind aria-label="Search the shop" placeholder="Search: blueberry, gin, gift" value="${esc(shopFind)}"><div class="tabs" role="group" aria-label="Kind of item">${groups.map((g) => `<button data-shopgroup="${esc(g)}" aria-pressed="${g === shopGroup}">${esc(g)}</button>`).join("")}</div></div>
${shopNote ? `<p class="note" role="status">${esc(shopNote)}</p>` : ""}
<div class="shopgrid">${L.map((p) => `<a class="shopcard" href="${esc(url("winery", "store/" + p.handle))}" data-in><div class="photo">${shopPic(p.image, p.title)}</div><div class="in"><h3>${esc(p.title)}</h3><strong>${esc(p.price)}</strong>${p.available ? "" : "<p>Sold out</p>"}</div></a>`).join("") || `<p class="note">Nothing matches that. Try another word, or see everything.</p>`}</div></article>`;
  }
  function shopItem() {
    if (!item) return `<section class="lost"><h1 tabindex="-1">That item isn’t in the shop</h1><p>It may have sold out, or the address may have changed.</p>${inside("winery", "store", "See the shop", "btn")}</section>`;
    const v = item.variants.find((x) => x.available) || item.variants[0];
    const pics = item.images?.length ? item.images : item.image ? [item.image] : [];
    return `<article class="act shop"><a class="back" href="${esc(url("winery", "store"))}" data-in>← Back to the shop</a>
<div class="acthead"><div class="photo">${shopPic(pics[0], item.title)}</div><div class="in"><h1 tabindex="-1">${esc(item.title)}</h1><strong>${esc(v?.price || item.price)}</strong>
${item.description ? `<p>${esc(item.description)}</p>` : ""}
${item.variants.length > 1 ? `<label class="pick">Choice<select data-variant>${item.variants.map((x) => `<option value="${esc(x.id)}" ${x.available ? "" : "disabled"}>${esc(x.title || item.title)} · ${esc(x.price)}${x.available ? "" : " · sold out"}</option>`).join("")}</select></label>` : ""}
<div class="go"><button class="btn" data-add="${esc(v?.id || "")}" ${!item.available || shopBusy ? "disabled" : ""}>${item.available ? "Add to cart" : "Sold out"}</button>${inside("winery", "store/cart", cart?.totalQuantity ? `See cart (${cart.totalQuantity})` : "See cart", "btn alt")}</div>
${shopNote ? `<p class="note" role="status">${esc(shopNote)}</p>` : ""}
<p class="fine">Alcohol is for guests 21 and over. Shipping and pickup are chosen at checkout.</p></div></div></article>`;
  }
  function shopCart() {
    const lines = cart?.lines || [];
    return `<article class="act shop"><a class="back" href="${esc(url("winery", "store"))}" data-in>← Back to the shop</a>
<div class="shophead"><h1 tabindex="-1">Your cart</h1><p class="lead">${lines.length ? "Change anything here, then check out when you’re ready." : "Your cart is empty."}</p></div>
${shopNote ? `<p class="note" role="status">${esc(shopNote)}</p>` : ""}
${lines.length ? `<div class="cart">${lines.map((l) => `<div class="cartline"><div class="photo">${shopPic(l.image, l.title)}</div><div><h3>${l.handle ? `<a href="${esc(url("winery", "store/" + l.handle))}" data-in>${esc(l.title)}</a>` : esc(l.title)}</h3>${l.variant ? `<p>${esc(l.variant)}</p>` : ""}<p>${esc(l.price)}</p>
<div class="qty"><button data-qty="${esc(l.id)}" data-n="${l.quantity - 1}" aria-label="Fewer ${esc(l.title)}">−</button><span>${l.quantity}</span><button data-qty="${esc(l.id)}" data-n="${l.quantity + 1}" aria-label="More ${esc(l.title)}">+</button><button class="more" data-remove="${esc(l.id)}">Remove</button></div></div></div>`).join("")}
<p class="carttotal"><b>Total ${esc(cart.total || cart.subtotal)}</b></p>
<div class="go">${cart.checkoutUrl ? `<a class="btn" href="${esc(cart.checkoutUrl)}">Check out</a>` : ""}${inside("winery", "store", "Keep shopping", "btn alt")}</div>
<p class="fine">Checkout asks for your details and payment. Alcohol is for guests 21 and over.</p></div>` : `<div class="go">${inside("winery", "store", "See the shop", "btn")}</div>`}</article>`;
  }
  async function drawShop() {
    const kind = shopKind(), main = $("#main");
    if (!kind || !main) return;
    try {
      if (!shop) {
        const r = await fetch(SHOP);
        if (!r.ok) throw new Error();
        shop = await r.json();
      }
      await loadCart();
      if (kind === "item") {
        const handle = shopHandle();
        if (!item || item.handle !== handle) {
          const r = await fetch(`${SHOP}/item/${encodeURIComponent(handle)}`);
          item = r.ok ? await r.json() : null;
        }
      }
    } catch {
      main.innerHTML = `<section class="lost"><h1 tabindex="-1">The shop isn’t available just now</h1><p>Please try again, or visit us in Bolton.</p>${inside("winery", "", "Back to the farm", "btn")}</section>`;
      return;
    }
    if (shopKind() !== kind || !$("#main")) return;
    if (kind === "cart" && shopNote === "Added to your cart.") shopNote = "";
    document.title = (kind === "cart" ? "Your cart" : kind === "item" && item ? item.title : "Shop") + " | Nashoba Valley Winery";
    $("#main").innerHTML = kind === "cart" ? shopCart() : kind === "item" ? shopItem() : shopList();
    const cartLink = $(".top a[href*='store/cart']");
    if (cartLink) cartLink.textContent = cart?.totalQuantity ? `Cart (${cart.totalQuantity})` : "Cart";
  }

  /* ---------- One page for each activity or event ---------- */
  function activityPage(id) {
    const a = D.activities[id], js = site === "js", happen = D.happenings.find((h) => h.id === id), d = picked || D.now.date;
    if (!a && !happen) return `<section class="lost"><h1 tabindex="-1">That page has moved</h1><p>It may be for an event that has passed.</p>${inside(site, "", "See what’s happening", "btn")}</section>`;
    const back = `<a class="back" href="${esc(url(site))}" data-to="today">← Back to ${esc(fmt(happen ? happen.date : d, { weekday: "long", month: "long", day: "numeric" }))}</a>`;
    if (happen) {
      const h = happen, image = h.image || src((D.photo.music || {}).src || "");
      return `<article class="act">${back}<div class="acthead"><div class="photo"><img src="${esc(image)}" alt="${h.image ? esc(h.title) : esc(D.photo.music?.alt)}">${!h.image && D.photo.music ? change("photo.music") : ""}</div><div class="in"><h1 tabindex="-1">${esc(h.title)}</h1><p class="whenline"><b>${esc(fmt(h.date, { weekday: "long", month: "long", day: "numeric" }))}</b><br>${esc(from(h))}${h.where ? `<br>${esc(h.where)}` : ""}</p>${h.price ? `<strong>${esc(h.price)}</strong>` : ""}
<div class="go">${h.link ? out(h.link, "Book this event") : `<p class="note">No booking needed. Just come along.</p>`}<a class="btn alt" href="${esc(url("winery"))}" data-to="today">What else is on that day</a></div></div></div>${h.detail ? `<div class="actbody"><p>${esc(h.detail)}</p></div>` : ""}</article>`;
    }
    const others = Object.keys(D.activities).filter((x) => x !== id && JSPAGES.includes(x) === js).slice(0, 3);
    const jsBook = js && tableOnSite(a.link);
    const highlights = (a.photos || []).filter((p) => p?.src);
    return `<article class="act">${back}<div class="acthead"><div class="photo">${pic(a.photo, `activities.${id}.photo`)}${change(`activities.${id}.photo`)}</div><div class="in"><h1 tabindex="-1">${t(`activities.${id}.title`)}</h1>${a.price ? `<strong>${t(`activities.${id}.price`)}</strong>` : ""}<p class="lead">${t(`activities.${id}.short`)}</p><div class="when" aria-live="polite"></div><div class="go">${book(id)}${a.menu && D.menuNames[a.menu] ? `<a class="btn alt" href="#" data-menuhere>See the menu</a>` : ""}</div>${!jsBook && id !== "shop" && a.link.startsWith("https") ? `<p class="fine">Booking opens in a new tab. Choose your date and time there.</p>` : ""}</div></div>
<div class="actbody"><div><p>${t(`activities.${id}.body`)}</p></div>${a.facts.length ? `<div><h2>Good to know</h2><ul>${a.facts.map((_, i) => `<li>${t(`activities.${id}.facts.${i}`)}</li>`).join("")}</ul></div>` : ""}${weekTable(placeHours(id), "Hours of operation")}</div></article>
${jsBook ? reserveSection() : ""}
${a.menu && D.menuNames[a.menu] ? `<section id="menuhere" class="tint"><div class="head"><h2>${esc(D.menuNames[a.menu].name)}</h2></div>${menuHtml(a.menu)}</section>` : ""}
<section><div class="head"><h2>More to do</h2></div><div class="cards three">${others.map((x) => card(x, site)).join("")}</div></section>
${highlights.length ? `<section class="highlights"><div class="head"><h2>Highlights</h2></div><div class="cards shots">${highlights.map((p, i) => `<figure>${pic(p, `activities.${id}.photos.${i}`, 'loading="lazy"')}${change(`activities.${id}.photos.${i}`)}<figcaption>${esc(p.alt)}</figcaption></figure>`).join("")}</div></section>` : ""}`;
  }
  function reservePage() {
    return `<article class="act reserve"><a class="back" href="${esc(url("js"))}" data-in>← Back to J’s</a>
<div class="shophead"><h1 tabindex="-1">Reserve a table</h1></div>
${otFrame()}
${reserveNote()}
<p class="fine">If the form doesn’t load, <a href="${esc(HOLD.js)}" target="_blank" rel="noopener">open the reservation page</a>.</p></article>`;
  }
  /** Says when the activity runs on the chosen date, and offers the next days it runs. */
  async function drawWhen(id, d) {
    const box = $(".when");
    if (!box || !D.activities[id]) return;
    const on = async (x) => (await plan(x)).items.filter((i) => i.activity === id);
    picked = d;
    let here, next = [];
    try {
      here = await on(d);
      for (let i = 0, x = D.now.date; i < 45 && next.length < 5; i += 7) {
        const days = Array.from({ length: 7 }, (_, k) => add(x, i + k)), got = await Promise.all(days.map(on));
        days.forEach((y, k) => got[k].length && next.length < 5 && next.push([y, got[k]]));
      }
    } catch { box.innerHTML = ""; return; }
    if (picked !== d || !box.isConnected) return;
    const p = await plan(d), place = placeHours(id), alerts = (p.alerts || []).filter((a) => site !== "js" || a.place === "js" || a.place === "all"), why = alerts.find((a) => a.place === place || a.place === "all")?.text || (site === "js" ? p.js.why : p.winery.why), day = fmt(d, { weekday: "long", month: "long", day: "numeric" });
    box.innerHTML = here.length ? `<p class="whenline"><b>${esc(day)}</b><br>${here.map((i) => esc(i.when)).join("<br>")}</p>` : `<p class="whenline"><b>Not on ${esc(day)}</b>${why ? `<br>${esc(why)}` : ""}</p>`;
    if (next.length) box.innerHTML += `<p class="fine">Next days</p><div class="chips">${next.map(([x]) => `<button data-when="${x}" aria-pressed="${x === d}">${esc(fmt(x, { weekday: "short", month: "short", day: "numeric" }))}</button>`).join("")}<label class="pick">Another date<input type="date" data-whendate min="${D.now.date}" max="${add(D.now.date, 365)}" value="${d}"></label></div>`;
    const b = $(".back"); if (b) b.textContent = `← Back to ${day}`;
  }

  /* ---------- Drawing ---------- */
  function draw() {
    const w = where();
    site = w.site; page = w.page;
    const url_date = isDate(w.date) && w.date >= D.now.date ? w.date : "";
    if (url_date) picked = url_date;
    const el = document.documentElement, r = D.recipe, c = D.colors[site];
    for (const k of ["nav", "hero", "today", "cards", "feature", "corners", "capitals", "style", "weight", "align", "photos", "edge"]) el.dataset[k] = r[k];
    el.dataset.site = site; el.dataset.page = page ? "act" : "home"; el.classList.toggle("editing", edit || staffPage); el.classList.toggle("mini", mini);
    for (const [k, v] of Object.entries(c)) el.style.setProperty("--" + k, v);
    el.style.setProperty("--head", `"${r.head}"`); el.style.setProperty("--body", `"${r.body}"`);
    const shopHere = shopKind();
    const reserveHere = site === "js" && page === "reserve";
    document.title = (shopHere ? (shopHere === "cart" ? "Your cart" : shopHere === "item" ? "Shop" : "Shop") + " | " : reserveHere ? "Reserve a table | " : page ? (D.activities[page]?.title || D.happenings.find((h) => h.id === page)?.title || "Page moved") + " | " : "") + (site === "js" ? "J’s Restaurant at Nashoba Winery" : "Nashoba Valley Winery");
    $("#site").innerHTML = (staffPage ? `<p class="replace-bar">Replace any picture to choose a new one from the Media Library. The new photo keeps this page’s size and crop. Guests see it after you publish in Media Center.</p>` : "") + nav() + `<main id="main">${shopHere ? `<section class="lost"><h1 tabindex="-1">Shop</h1><p>Loading the shop…</p></section>` : reserveHere ? reservePage() : page ? activityPage(page) : HOME[site]()}</main>` + foot();
    if (shopHere) drawShop();
    else {
      if (page && !reserveHere) drawWhen(page, picked || D.now.date);
      else if (!page) { drawPlan(picked || D.now.date); drawDrinks(); }
      if (site === "winery") loadCart().then(() => { const cartLink = $(".top a[href*='store/cart']"); if (cartLink) cartLink.textContent = cart?.totalQuantity ? `Cart (${cart.totalQuantity})` : "Cart"; });
    }
    clearInterval(timer);
    let n = 0, stop = still;
    const slides = $$(".slide"), pause = $(".pause");
    const turn = () => { n = (n + 1) % slides.length; slides.forEach((s, i) => { s.classList.toggle("on", i === n); s.setAttribute("aria-hidden", i !== n); }); };
    const run = () => { clearInterval(timer); if (!stop && slides.length > 1) timer = setInterval(turn, 6500); if (pause) { pause.textContent = stop ? "▶" : "❚❚"; pause.setAttribute("aria-label", stop ? "Play the photos" : "Pause the photos"); } };
    pause?.addEventListener("click", () => { stop = !stop; run(); });
    run();
    const pics = $$(".stick img");
    if (pics.length) {
      const seen = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { const i = $$(".step").indexOf(e.target); pics.forEach((p, k) => p.classList.toggle("on", k === i)); } }), { rootMargin: "-45% 0px -45% 0px" });
      $$(".step").forEach((s) => seen.observe(s));
    }
    scrolled();
  }
  const scrolled = () => document.documentElement.classList.toggle("scrolled", scrollY > 60);
  addEventListener("scroll", scrolled, { passive: true });

  function to(id) {
    const s = $("#" + id);
    if (s && !page) return s.scrollIntoView({ behavior: still ? "auto" : "smooth" });
    go(url(site), id);
  }

  /* ---------- Ask ---------- */
  function openAsk(text) {
    let d = $("dialog.ask");
    if (!d) {
      d = document.createElement("dialog");
      d.className = "ask";
      d.setAttribute("aria-label", "Ask us anything");
      d.innerHTML = `<div class="askhead"><b>Ask us anything</b><button data-close aria-label="Close">✕</button></div><div class="talk" aria-live="polite"><p class="them">Hello! I’m the farm’s AI helper. Ask about hours, menus, wine, music or tours.</p></div><form data-askform class="askline"><input aria-label="Your question" maxlength="400" placeholder="Type a question" autocomplete="off"><button>Ask</button></form><p class="fine">Answers come from an AI helper and can be wrong. For allergies, please email us.</p>`;
      document.body.append(d);
    }
    if (!d.open) d.showModal();
    if (text) send(text); else $("input", d).focus();
  }
  const answerButton = (b) => (b.kind === "book" ? (tableOnSite(b.link) && /opentable\.com|js-restaurant\/reserve/i.test(b.link || "") ? inside("js", "reserve", esc(b.label), "btn small") : out(b.link, esc(b.label), "btn small")) : b.kind === "page" ? inside(b.site, b.page, esc(b.label), "btn small", b.date) : b.kind === "day" ? `<button class="btn small" data-goday="${esc(b.date)}">${esc(b.label)}</button>` : "");
  let busy = false;
  async function send(text) {
    const box = $("dialog.ask .talk");
    if (busy || !text.trim()) return;
    busy = true;
    talk.push({ me: true, text });
    box.insertAdjacentHTML("beforeend", `<p class="me">${esc(text)}</p><p class="them wait">One moment…</p>`);
    const wait = box.lastElementChild;
    box.scrollTop = 1e6;
    try {
      const r = await fetch("/api/public/website/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ history: talk.slice(-10), site }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || j.message || "");
      talk.push({ me: false, text: j.text });
      wait.className = "them";
      wait.innerHTML = esc(j.text).replace(/\n/g, "<br>") + (j.buttons?.length ? `<span class="acts">${j.buttons.map(answerButton).join("")}</span>` : "");
    } catch (e) {
      talk.pop();
      wait.className = "them";
      wait.textContent = e.message && !/fetch|JSON/i.test(e.message) ? e.message : "Sorry, I can’t answer just now. Please email support@nashobawinery.com.";
    }
    busy = false;
    box.scrollTop = wait.offsetTop - 60;
  }

  /* ---------- Clicks ---------- */
  document.addEventListener("click", (e) => {
    const x = e.target.closest("a,button");
    if (staffPage) {
      const sw = e.target.closest("[data-swap]");
      if (sw) { e.preventDefault(); return replacePhoto(sw.dataset.swap); }
    }
    if (edit) {
      const sw = e.target.closest("[data-swap]");
      if (sw) { e.preventDefault(); return parent.postMessage({ type: "website-photo", path: sw.dataset.swap }, location.origin); }
      const hrs = e.target.closest("[data-hours]");
      if (hrs) { e.preventDefault(); return parent.postMessage({ type: "website-hours" }, location.origin); }
      const ed = e.target.closest("[data-e]");
      if (ed) { e.preventDefault(); return begin(ed); }
      const href = x?.tagName === "A" ? x.getAttribute("href") || "" : "";
      if (/^\/(private-events|why-nashoba|celebrate)\/?(\?|$)/.test(href)) { e.preventDefault(); return parent.postMessage({ type: "website-events", page: href.replace(/^\//, "").split("?")[0].replace(/\/$/, "") }, location.origin); }
      if (x?.target === "_blank" || (x?.tagName === "A" && !x.matches("[data-in],[data-to],[data-skip],[data-menuhere]"))) return e.preventDefault();
    }
    if (!x) return;
    const d = x.dataset;
    if (x.matches(".burger")) { const on = x.getAttribute("aria-expanded") !== "true"; x.setAttribute("aria-expanded", on); $("#nav").classList.toggle("open", on); return; }
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    if ("skip" in d) { e.preventDefault(); const h = $("h1"); h.focus(); h.scrollIntoView(); }
    else if ("in" in d) { e.preventDefault(); $("dialog.ask")?.close(); go(x.getAttribute("href")); }
    else if (d.to) { e.preventDefault(); $("#nav").classList.remove("open"); $(".burger")?.setAttribute("aria-expanded", "false"); to(d.to); if ("pickday" in d) try { $(".pick input").showPicker(); } catch { $(".pick input").focus(); } }
    else if (d.day) drawPlan(d.day);
    else if (d.goday) { $("dialog.ask").close(); picked = d.goday; page ? go(url(site), "today") : (drawPlan(d.goday), to("today")); }
    else if (d.when) drawWhen(page, d.when);
    else if ("menuhere" in d) { e.preventDefault(); $("#menuhere").scrollIntoView({ behavior: still ? "auto" : "smooth" }); }
    else if (d.tab) { tab[site] = d.tab; $$("[data-tab]").forEach((b) => b.setAttribute("aria-pressed", b === x)); $(".menubox").innerHTML = menuHtml(d.tab); }
    else if (d.group) { group = d.group; all = false; $("#drinks input").value = ""; drawDrinks(); }
    else if ("alldrinks" in d) { all = true; drawDrinks(); }
    else if (d.shopgroup) { shopGroup = d.shopgroup; shopNote = ""; drawShop(); }
    else if (d.add) { e.preventDefault(); const sel = $("[data-variant]"), variantId = sel?.value || d.add; changeCart({ action: "add", variantId, quantity: 1 }).then(() => draw()); }
    else if (d.qty) { e.preventDefault(); changeCart({ action: "update", lineId: d.qty, quantity: +d.n }).then(() => draw()); }
    else if (d.remove) { e.preventDefault(); changeCart({ action: "remove", lineId: d.remove }).then(() => draw()); }
    else if (d.pour) { const n = x.nextElementSibling; if (n) { n.remove(); x.setAttribute("aria-expanded", "false"); } else { const w = D.drinks.find((v) => v.name === d.pour); x.setAttribute("aria-expanded", "true"); x.insertAdjacentHTML("afterend", `<p class="pour"><b>${esc(w.name)}</b> ${esc(w.price)} a bottle in our shop. ${esc(w.desc)}</p>`); } }
    else if ("ask" in d) openAsk();
    else if ("close" in d) x.closest("dialog").close();
    else if (x.closest(".arrows")) { const r = $(".cards", x.closest("section")); r.scrollBy({ left: (x === x.parentElement.firstElementChild ? -1 : 1) * r.clientWidth * 0.8, behavior: still ? "auto" : "smooth" }); }
  });
  document.addEventListener("keydown", (e) => { if (edit && (e.key === "Enter" || e.key === " ") && e.target.closest?.("[data-hours]")) { e.preventDefault(); parent.postMessage({ type: "website-hours" }, location.origin); } });
  document.addEventListener("change", (e) => { if (e.target.matches("#today .pick input") && isDate(e.target.value)) drawPlan(e.target.value); if (e.target.matches("[data-whendate]") && isDate(e.target.value)) drawWhen(page, e.target.value); });
  document.addEventListener("input", (e) => { if (e.target.closest("#drinks")) drawDrinks(); if (e.target.matches("[data-shopfind]")) { shopFind = e.target.value; shopNote = ""; const keep = e.target.selectionStart; drawShop().then(() => { const i = $("[data-shopfind]"); if (i) { i.focus(); i.setSelectionRange(keep, keep); } }); } });
  document.addEventListener("change", (e) => { if (e.target.matches("[data-variant]")) { const b = $("[data-add]"); if (b) b.dataset.add = e.target.value; const v = item?.variants.find((x) => x.id === e.target.value); if (v) { const p = $(".shop .acthead strong"); if (p) p.textContent = v.price; if (b) { b.disabled = !v.available; b.textContent = v.available ? "Add to cart" : "Sold out"; } } } });
  document.addEventListener("submit", (e) => { if (e.target.matches("[data-askform]")) { e.preventDefault(); const i = $("input", e.target), v = i.value; i.value = ""; if (v.trim()) openAsk(v); } });
  addEventListener("popstate", () => draw());

  /* ---------- Click to edit, only inside Media Center ---------- */
  function begin(el) {
    if (el.isContentEditable) return;
    const path = el.dataset.e, before = words(path);
    el.textContent = before; el.contentEditable = "plaintext-only";
    if (!el.isContentEditable) el.contentEditable = "true";
    el.focus(); getSelection().selectAllChildren(el);
    const end = (save) => { el.removeEventListener("blur", blur); el.contentEditable = "false"; const v = el.textContent.replace(/\s+/g, " ").trim(); if (save && v !== before) parent.postMessage({ type: "website-edit", path, value: v }, location.origin); else el.textContent = before || "Add words here"; };
    const blur = () => end(true);
    el.addEventListener("blur", blur);
    el.onkeydown = (k) => { if (k.key === "Enter") { k.preventDefault(); el.blur(); } if (k.key === "Escape") end(false); };
  }
  async function load() {
    const r = await fetch(API + (template ? `?template=${encodeURIComponent(template)}` : ""), { credentials: "include" });
    if (!r.ok) throw new Error();
    D = await r.json();
  }
  addEventListener("message", async (e) => {
    if (!edit || e.source !== parent || e.origin !== location.origin) return;
    if (e.data?.type === "website-go") { D && go(url(e.data.site, e.data.page)); }
    if (e.data?.type === "website-refresh") { const y = scrollY; try { await load(); } catch { return; } draw(); scrollTo(0, y); }
  });
  async function replacePhoto(path) {
    if (!window.PhotoReplace) return;
    window.PhotoReplace.open(async (item) => {
      try {
        if (!draftVersion) {
          const state = await fetch("/api/media/website", { credentials: "include" }).then((r) => r.ok ? r.json() : null);
          draftVersion = state?.draftVersion || 0;
        }
        const r = await fetch("/api/media/website/change", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ draftVersion, change: { type: "photo", path, src: window.PhotoReplace.srcOf(item), alt: window.PhotoReplace.altOf(item) } }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || j.message || "The photo couldn’t be replaced.");
        draftVersion = j.state?.draftVersion || draftVersion + 1;
        API = "/api/media/website/preview";
        const y = scrollY;
        await load();
        draw();
        scrollTo(0, y);
        if (window.parent !== window) parent.postMessage({ type: "website-saved" }, location.origin);
      } catch (err) {
        alert(err.message || "The photo couldn’t be replaced.");
      }
    });
  }
  async function startStaffReplace() {
    if (edit || mini) return;
    try {
      const r = await fetch("/api/media/website/editor", { credentials: "include" });
      if (!r.ok || !(r.headers.get("content-type") || "").includes("json")) return;
      const info = await r.json();
      const preview = await fetch("/api/media/website/preview", { credentials: "include" });
      if (!preview.ok) return;
      D = await preview.json();
      draftVersion = info.draftVersion || 0;
      staffPage = true;
      API = "/api/media/website/preview";
    } catch { /* guests keep the published page */ }
  }
  load().then(startStaffReplace).then(() => { draw(); if (q.get("part")) $("#" + CSS.escape(q.get("part")))?.scrollIntoView(); if (edit) parent.postMessage({ type: "website-ready" }, location.origin); })
    .catch(() => { $("#site").innerHTML = `<p class="loading">Our new website is on its way. Until then, please visit <a href="https://nashobawinery.com">nashobawinery.com</a>.</p>`; });
  /* A page left open catches up with menu, hours and music changes when someone comes back to it. */
  let last = Date.now();
  document.addEventListener("visibilitychange", async () => { if (document.hidden || edit || staffPage || !D || Date.now() - last < 6e4) return; last = Date.now(); const y = scrollY; try { await load(); draw(); scrollTo(0, y); } catch { /* keep what is shown */ } });
})();
