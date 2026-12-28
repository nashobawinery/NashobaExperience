/* The Nashoba and J's websites. One page of code for both sites and every template.
   Words, photos, hours and the template come from Media Center > Website. Menus, bottles, music and events come from the app. */
(function () {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const q = new URLSearchParams(location.search), draft = q.get("preview") === "draft", edit = draft && q.get("edit") === "1" && window.parent !== window;
  const mini = q.get("mini") === "1", template = draft ? q.get("template") || "" : "", HASH = !!window.WEBSITE_HASH, ROOT = window.WEBSITE_ROOT ?? "/website/";
  const API = draft ? "/api/media/website/preview" : "/api/public/website";
  const still = matchMedia("(prefers-reduced-motion:reduce)").matches || mini;
  let D, site = "winery", page = "", picked = "", tab = {}, group = "Fruit wine", all = false, timer, talk = [];
  const JSPAGES = ["dinner", "lunch", "brunch"];
  const HOLD = { js: "https://www.opentable.com/r/js-at-nashoba-winery-bolton" };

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
  const change = (path) => (edit ? `<button class="swap" data-swap="${path}">Change photo</button>` : "");
  const out = (link, label, cls = "btn") => (link ? link.startsWith("/") ? `<a class="${cls}" href="${esc(link)}" ${HASH ? 'target="_blank" rel="noopener"' : ""}>${label}</a>` : `<a class="${cls}" href="${esc(link)}" target="_blank" rel="noopener">${label}</a>` : "");
  const book = (id, cls) => { const a = D.activities[id]; return a?.link ? out(a.link, t(`activities.${id}.button`), cls) : ""; };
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
    winery: [["today", "What’s on"], ["taste", "Tastings and tours"], ["eat", "Eat"], ["music", "Music"], ["drinks", "Our drinks"], ["events", "Events"], ["visit", "Visit"]],
    js: [["menus", "Menus"], ["today", "Hours"], ["kitchen", "Our kitchen"], ["story", "Our story"], ["know", "Before you come"], ["private", "Private events"]],
  };
  const nav = () => `<a class="skip" href="#main" data-skip>Skip to the page</a><header class="top"><a class="brand" href="${esc(url(site))}" data-in aria-label="${site === "js" ? "J’s Restaurant" : "Nashoba Valley Winery"}, home"><img src="${ROOT}img/${site === "js" ? "jlogo" : "logo"}.png" alt="">${site === "js" ? "<span>at Nashoba Winery</span>" : "<b>Nashoba</b><span>Valley Winery</span>"}</a>
<button class="burger" aria-expanded="false" aria-controls="nav">Menu</button><nav id="nav" aria-label="Main">${NAV[site].map(([id, n]) => `<a href="${esc(url(site))}" data-to="${id}">${n}</a>`).join("")}${site === "js" ? inside("winery", "", "The winery", "other") : inside("js", "", "J’s Restaurant", "other")}</nav>
${site === "js" ? out(D.activities.dinner?.link || HOLD.js, "Reserve", "btn small") : `<a class="btn small" href="${esc(url("winery", "tasting"))}" data-in>Book</a>`}</header>`;
  const notices = () => D.notices.map((n) => `<p class="notice">${esc(n)}</p>`).join("");
  const foot = () => `<footer><div><b>Nashoba Valley Winery</b><p>100 Wattaquadock Hill Road<br>Bolton, MA 01740</p><p>${esc(D.status.winery.text)}</p></div><div><b>J’s Restaurant</b><p>92 Wattaquadock Hill Road<br>Bolton, MA 01740</p><p>${esc(D.status.js.text)}</p></div><div><b>Get in touch</b><p><a href="mailto:support@nashobawinery.com">support@nashobawinery.com</a></p><p>${out("https://nashobawinery.shop", "Shop online", "")}</p><p>${out("/private-events", "Weddings and private events", "")}</p><p>${out("/why-nashoba", "Why Nashoba?", "")}</p></div><p class="fine">Tastings and alcohol are for guests 21 and over. Please choose a driver before you visit.</p></footer>
<button class="askfab" data-ask>Ask us anything</button>`;
  const head = (h, p, extra = "") => `<div class="head"><div><h2>${t("text." + h)}</h2>${p ? `<p>${t("text." + p)}</p>` : ""}</div>${extra}</div>`;
  const arrows = `<div class="arrows"><button aria-label="Back">←</button><button aria-label="Forward">→</button></div>`;

  function hero() {
    const js = site === "js", s = D.status[site], keys = js ? [D.season === "winter" ? "js.winter" : "js.warm", "js.2", "js.3"] : [1, 2, 3].map((n) => `${D.season}.${n}`);
    return `<section class="hero"><div class="in"><h1 tabindex="-1">${t(js ? "text.js.title" : "text.home.title")}</h1><p class="lead">${t(js ? "text.js.intro" : "text.home.intro")}</p>
<div class="go">${js ? out(D.activities.dinner?.link || HOLD.js, "Reserve a table") + `<a class="btn alt" href="#" data-to="menus">See the menus</a>` : `<a class="btn" href="#" data-to="today">What’s happening today</a><a class="btn alt" href="#" data-to="today" data-pickday>Pick another day</a>`}</div>
<p class="live ${s.open ? "on" : ""}">${esc(s.text)}</p>
<form class="askline" data-askform><input aria-label="Ask a question" maxlength="400" placeholder="${js ? "Ask us: What’s vegetarian?" : "Ask us: Can I bring my dog?"}" autocomplete="off"><button>Ask</button></form></div>
<div class="photos">${keys.map((k, i) => pic(D.photo[k], "photo." + k, `class="slide ${i ? "" : "on"}" ${i ? 'aria-hidden="true" loading="lazy"' : ""}`)).join("")}<button class="pause" aria-label="Pause the photos">❚❚</button>${edit ? `<div class="swaps">${keys.map((k, i) => `<button class="swap" data-swap="photo.${k}">Change photo ${i + 1}</button>`).join("")}</div>` : ""}</div></section>`;
  }

  /* ---------- What's happening ---------- */
  const planner = () => `<section id="today" class="today">${site === "js" ? head("js.open", "js.open.intro") : head("today.title", "today.intro")}
<div class="dates"><div class="strip" role="group" aria-label="Next 14 days"></div><label class="pick">Another date<input type="date"></label></div><div class="plan" aria-live="polite"></div>
${site === "js" ? `<table class="week"><caption>Our usual week</caption>${D.week.js.map((w) => `<tr><th scope="row">${esc(w.days)}</th><td>${esc(w.text).replace(/\n/g, "<br>")}</td></tr>`).join("")}</table>` : ""}</section>`;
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
    const js = site === "js", items = js ? p.items.filter((i) => i.place === "js") : p.items, notes = js ? [p.js.why].filter(Boolean) : p.notes;
    const live = (i) => picked === t0 && D.now.min >= i.start && D.now.min < i.end;
    const key = js ? (p.js.open ? "js.room" : "js.3") : `${p.season}.1`;
    box.innerHTML = `<div class="photo">${photo(key)}</div><div class="prog"><h3>${picked === t0 ? "Today, " : ""}${esc(p.label)}${picked.slice(0, 4) !== t0.slice(0, 4) ? ", " + picked.slice(0, 4) : ""}</h3>
${items.map((i) => `<a class="row" href="${esc(url(i.place === "js" ? "js" : "winery", i.happening ? i.happening.id : i.activity, picked))}" data-in><span class="time">${esc(i.when)}</span><span><b>${esc(i.title)}</b>${live(i) ? "<em>On now</em>" : ""}<small>${esc(i.detail.length > 120 ? i.detail.slice(0, i.detail.lastIndexOf(" ", 117)) + "…" : i.detail)}</small></span><i aria-hidden="true">→</i></a>`).join("")}
${notes.map((n) => `<p class="note">${esc(n)}</p>`).join("")}${js && p.nextJs ? `<button class="btn alt" data-day="${p.nextJs}">See ${esc(fmt(p.nextJs, { weekday: "long", month: "long", day: "numeric" }))}</button>` : ""}</div>`;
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
  const drinks = () => D.drinks.length ? `<section id="drinks">${head("drinks.title", "drinks.intro")}<div class="find"><input type="search" aria-label="Search our drinks" placeholder="Search: dry, blueberry, gin"><div class="tabs" role="group" aria-label="Kind of drink">${GROUPS.map((g) => `<button data-group="${g}">${g}</button>`).join("")}</div></div><div class="bottles"></div><button class="btn alt" data-alldrinks>Show all</button></section>` : "";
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
    return (e.length ? `<section id="special"><div class="head"><div><h2>Special events and food trucks</h2></div></div><div class="gigs">${e.map(row).join("")}</div></section>` : "") + (g.length ? `<section id="music">${head("music.title", "music.intro")}<div class="gigs">${g.map(row).join("")}</div></section>` : "");
  };
  const grid = (rows) => `<dl class="facts">${rows.map(([h, k]) => `<div><dt>${h}</dt><dd>${t("text." + k)}</dd></div>`).join("")}</dl>`;
  const HOME = {
    winery: () => hero() + notices() + planner() +
      `<section class="walk" aria-label="A walk around the farm"><div class="stick">${WALK.map((w, i) => photo("walk." + w, `class="${i ? "" : "on"}" loading="lazy"`)).join("")}</div><div class="steps">${WALK.map((w) => `<div class="step"><div><h2>${t("text.walk." + w)}</h2><p>${t(`text.walk.${w}.text`)}</p>${change("photo.walk." + w)}</div></div>`).join("")}</div></section>` +
      `<section id="taste">${head("taste.title", "taste.intro", arrows)}<div class="cards">${Object.keys(D.activities).filter((x) => !JSPAGES.includes(x) && x !== "plates").map((x) => card(x)).join("")}</div></section>` +
      menus("eat", "eat.title", "eat.intro") + feature("jteaser", "jteaser", "jteaser.title", "jteaser.text", inside("js", "", "Visit J’s", "btn") + out(D.activities.dinner?.link, "Reserve a table", "btn alt")) + music() + drinks() +
      feature("events", "events", "events.title", "events.text", out("/private-events", "See places and prices") + out("/why-nashoba", "Why Nashoba?", "btn alt"), true) +
      `<section id="visit" class="tint">${head("visit.title")}<table class="week"><caption>Winery hours</caption>${D.week.winery.map((w) => `<tr><th scope="row">${esc(w.days)}</th><td>${esc(w.text)}</td></tr>`).join("")}</table>${grid([["Find us", "visit.find"], ["Dogs", "visit.dogs"], ["Apple picking", "visit.apples"], ["Rewards", "visit.rewards"]])}${out("https://www.google.com/maps/search/?api=1&query=Nashoba+Valley+Winery+Bolton+MA", "Get directions", "btn alt")}</section>`,
    js: () => hero() + notices() + menus("menus", "js.menus", "js.menus.intro") + planner() +
      `<section id="kitchen">${head("js.kitchen", "js.kitchen.intro", arrows)}<div class="cards shots">${[1, 2, 3, 4, 5, 6, 7].map((n) => `<figure>${photo("k." + n)}${change("photo.k." + n)}<figcaption>${esc(D.photo["k." + n]?.alt)}</figcaption></figure>`).join("")}</div></section>` +
      feature("story", "js.story", "js.story", "js.story.text", `<p class="award">${t("text.js.award")}</p>`) +
      `<section id="know">${head("js.know")}${grid([["Reservations", "js.reserve"], ["Larger groups", "js.large"], ["Allergies", "js.allergies"], ["Bringing a cake", "js.cake"], ["Find us", "js.find"]])}</section>` +
      feature("private", "js.private", "js.private", "js.private.text", out("/private-events", "See private events"), true),
  };

  /* ---------- One page for each activity or event ---------- */
  function activityPage(id) {
    const a = D.activities[id], js = site === "js", happen = D.happenings.find((h) => h.id === id), d = picked || D.now.date;
    if (!a && !happen) return `<section class="lost"><h1 tabindex="-1">That page has moved</h1><p>It may be for an event that has passed.</p>${inside(site, "", "See what’s happening", "btn")}</section>`;
    const back = `<a class="back" href="${esc(url(site))}" data-to="today">← Back to ${esc(fmt(happen ? happen.date : d, { weekday: "long", month: "long", day: "numeric" }))}</a>`;
    if (happen) {
      const h = happen, image = h.image || src((D.photo.music || {}).src || "");
      return `<article class="act">${back}<div class="acthead"><div class="photo"><img src="${esc(image)}" alt="${h.image ? esc(h.title) : esc(D.photo.music?.alt)}"></div><div class="in"><h1 tabindex="-1">${esc(h.title)}</h1><p class="whenline"><b>${esc(fmt(h.date, { weekday: "long", month: "long", day: "numeric" }))}</b><br>${esc(from(h))}${h.where ? `<br>${esc(h.where)}` : ""}</p>${h.price ? `<strong>${esc(h.price)}</strong>` : ""}
<div class="go">${h.link ? out(h.link, "Book this event") : `<p class="note">No booking needed. Just come along.</p>`}<a class="btn alt" href="${esc(url("winery"))}" data-to="today">What else is on that day</a></div></div></div>${h.detail ? `<div class="actbody"><p>${esc(h.detail)}</p></div>` : ""}</article>`;
    }
    const others = Object.keys(D.activities).filter((x) => x !== id && JSPAGES.includes(x) === js).slice(0, 3);
    return `<article class="act">${back}<div class="acthead"><div class="photo">${pic(a.photo, `activities.${id}.photo`)}${change(`activities.${id}.photo`)}</div><div class="in"><h1 tabindex="-1">${t(`activities.${id}.title`)}</h1>${a.price ? `<strong>${t(`activities.${id}.price`)}</strong>` : ""}<p class="lead">${t(`activities.${id}.short`)}</p><div class="when" aria-live="polite"></div><div class="go">${book(id)}${a.menu && D.menuNames[a.menu] ? `<a class="btn alt" href="#" data-menuhere>See the menu</a>` : ""}</div>${a.link.startsWith("https") ? `<p class="fine">Booking opens in a new tab. Choose your date and time there.</p>` : ""}</div></div>
<div class="actbody"><div><p>${t(`activities.${id}.body`)}</p></div>${a.facts.length ? `<div><h2>Good to know</h2><ul>${a.facts.map((_, i) => `<li>${t(`activities.${id}.facts.${i}`)}</li>`).join("")}</ul></div>` : ""}</div></article>
${a.menu && D.menuNames[a.menu] ? `<section id="menuhere" class="tint"><div class="head"><h2>${esc(D.menuNames[a.menu].name)}</h2></div>${menuHtml(a.menu)}</section>` : ""}
<section><div class="head"><h2>More to do</h2></div><div class="cards three">${others.map((x) => card(x, site)).join("")}</div></section>`;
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
    const p = D.days[d], why = site === "js" ? p.js.why : p.winery.why, day = fmt(d, { weekday: "long", month: "long", day: "numeric" });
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
    el.dataset.site = site; el.dataset.page = page ? "act" : "home"; el.classList.toggle("editing", edit); el.classList.toggle("mini", mini);
    for (const [k, v] of Object.entries(c)) el.style.setProperty("--" + k, v);
    el.style.setProperty("--head", `"${r.head}"`); el.style.setProperty("--body", `"${r.body}"`);
    document.title = (page ? (D.activities[page]?.title || D.happenings.find((h) => h.id === page)?.title || "Page moved") + " | " : "") + (site === "js" ? "J’s Restaurant at Nashoba Winery" : "Nashoba Valley Winery");
    $("#site").innerHTML = nav() + `<main id="main">${page ? activityPage(page) : HOME[site]()}</main>` + foot();
    if (page) drawWhen(page, picked || D.now.date);
    else { drawPlan(picked || D.now.date); drawDrinks(); }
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
  const answerButton = (b) => (b.kind === "book" ? out(b.link, esc(b.label), "btn small") : b.kind === "page" ? inside(b.site, b.page, esc(b.label), "btn small", b.date) : b.kind === "day" ? `<button class="btn small" data-goday="${esc(b.date)}">${esc(b.label)}</button>` : "");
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
    if (edit) {
      const sw = e.target.closest("[data-swap]");
      if (sw) { e.preventDefault(); return parent.postMessage({ type: "website-photo", path: sw.dataset.swap }, location.origin); }
      const ed = e.target.closest("[data-e]");
      if (ed) { e.preventDefault(); return begin(ed); }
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
    else if (d.pour) { const n = x.nextElementSibling; if (n) { n.remove(); x.setAttribute("aria-expanded", "false"); } else { const w = D.drinks.find((v) => v.name === d.pour); x.setAttribute("aria-expanded", "true"); x.insertAdjacentHTML("afterend", `<p class="pour"><b>${esc(w.name)}</b> ${esc(w.price)} a bottle in our shop. ${esc(w.desc)}</p>`); } }
    else if ("ask" in d) openAsk();
    else if ("close" in d) x.closest("dialog").close();
    else if (x.closest(".arrows")) { const r = $(".cards", x.closest("section")); r.scrollBy({ left: (x === x.parentElement.firstElementChild ? -1 : 1) * r.clientWidth * 0.8, behavior: still ? "auto" : "smooth" }); }
  });
  document.addEventListener("change", (e) => { if (e.target.matches("#today .pick input") && isDate(e.target.value)) drawPlan(e.target.value); if (e.target.matches("[data-whendate]") && isDate(e.target.value)) drawWhen(page, e.target.value); });
  document.addEventListener("input", (e) => { if (e.target.closest("#drinks")) drawDrinks(); });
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
  load().then(() => { draw(); if (q.get("part")) $("#" + CSS.escape(q.get("part")))?.scrollIntoView(); if (edit) parent.postMessage({ type: "website-ready" }, location.origin); })
    .catch(() => { $("#site").innerHTML = `<p class="loading">Our new website is on its way. Until then, please visit <a href="https://nashobawinery.com">nashobawinery.com</a>.</p>`; });
  /* A page left open catches up with menu, hours and music changes when someone comes back to it. */
  let last = Date.now();
  document.addEventListener("visibilitychange", async () => { if (document.hidden || edit || !D || Date.now() - last < 6e5) return; last = Date.now(); const y = scrollY; try { await load(); draw(); scrollTo(0, y); } catch { /* keep what is shown */ } });
})();
