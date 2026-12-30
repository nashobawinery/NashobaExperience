/* Staff photo replacement. Opens the Media Library and returns the chosen photo.
   The page keeps its own image frame, so the new photo uses the same crop and scale. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const LABELS = {
    products: "Product Images",
    slideshow: "Slideshow Images",
    logos: "Logos",
    backgrounds: "Backgrounds",
    icons: "Icons",
    events: "Event Photos",
    "food pics": "food pics",
    marketing: "Marketing Materials",
    vineyard: "Vineyard Photos",
    staff: "Staff Photos",
    uncategorized: "Uncategorized",
  };
  let dialog, items = [], query = "", category = "all", pick = null, loading = false;

  function ensure() {
    if (dialog) return;
    const style = document.createElement("style");
    style.textContent = `
      dialog.photo-replace{border:0;border-radius:12px;padding:0;width:min(960px,calc(100vw - 24px));max-height:min(88vh,900px);box-shadow:0 18px 50px rgba(0,0,0,.28);color:#1c1c1c;background:#fff;font:16px/1.4 system-ui,sans-serif}
      dialog.photo-replace::backdrop{background:rgba(20,24,22,.55)}
      .photo-replace .pr-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;padding:18px 20px 8px}
      .photo-replace h2{margin:0;font:650 22px/1.2 system-ui,sans-serif}
      .photo-replace p{margin:6px 0 0;color:#555}
      .photo-replace .pr-close{border:0;background:none;font-size:22px;line-height:1;padding:4px 8px;cursor:pointer}
      .photo-replace .pr-tools{display:flex;gap:10px;flex-wrap:wrap;padding:8px 20px 12px}
      .photo-replace input,.photo-replace select{min-height:42px;border:1px solid #ccc;border-radius:8px;padding:8px 12px;font:inherit}
      .photo-replace input{flex:1;min-width:180px}
      .photo-replace .pr-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;padding:0 20px 20px;overflow:auto;max-height:min(62vh,640px)}
      .photo-replace button.pr-item{border:2px solid #e4e4e4;border-radius:8px;padding:0;background:#f6f6f6;overflow:hidden;cursor:pointer;text-align:left}
      .photo-replace button.pr-item:hover,.photo-replace button.pr-item:focus-visible{border-color:#1f5fb8}
      .photo-replace button.pr-item img{display:block;width:100%;height:110px;object-fit:cover}
      .photo-replace button.pr-item span{display:block;padding:6px 8px;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .photo-replace .pr-empty{padding:28px 20px 36px;color:#555}
      .replace-bar{position:sticky;top:0;z-index:40;background:#1f5fb8;color:#fff;padding:10px 16px;font:600 15px/1.4 system-ui,sans-serif;text-align:center}
      .swap,.replace-photo{position:absolute;left:14px;top:14px;z-index:6;border:0;border-radius:6px;background:#1f5fb8;color:#fff;font:600 15px/1.2 system-ui,sans-serif;padding:11px 15px;cursor:pointer}
    `;
    document.head.append(style);
    dialog = document.createElement("dialog");
    dialog.className = "photo-replace";
    dialog.setAttribute("aria-label", "Media Library");
    dialog.innerHTML = `<div class="pr-head"><div><h2>Media Library</h2><p>Choose a photo. It will fill the same space as the picture on the page.</p></div><button type="button" class="pr-close" aria-label="Close">✕</button></div>
      <div class="pr-tools"><input type="search" placeholder="Search photos" aria-label="Search photos"><select aria-label="Filter by folder"><option value="all">All folders</option></select></div>
      <div class="pr-grid"></div>`;
    document.body.append(dialog);
    dialog.querySelector(".pr-close").onclick = () => dialog.close();
    dialog.querySelector("input").oninput = (e) => { query = e.target.value; draw(); };
    dialog.querySelector("select").onchange = (e) => { category = e.target.value; draw(); };
    dialog.addEventListener("click", (e) => {
      const b = e.target.closest("[data-pick]");
      if (!b || !pick) return;
      const item = items.find((x) => x.id === b.dataset.pick);
      if (!item) return;
      const chosen = pick;
      pick = null;
      dialog.close();
      chosen(item);
    });
  }

  function draw() {
    const grid = dialog.querySelector(".pr-grid");
    const q = query.trim().toLowerCase();
    const shown = items.filter((item) => {
      const hay = `${item.originalFilename || ""} ${item.filename || ""} ${item.description || ""} ${item.altText || ""}`.toLowerCase();
      return (!q || hay.includes(q)) && (category === "all" || item.category === category);
    });
    grid.innerHTML = shown.length ? shown.map((item) => `<button type="button" class="pr-item" data-pick="${esc(item.id)}"><img src="/api/media-library/${esc(item.id)}/file" alt=""><span>${esc(item.originalFilename || item.filename)}</span></button>`).join("") : `<p class="pr-empty">${loading ? "Loading the Media Library…" : "No photos match that search."}</p>`;
  }

  async function open(onPick) {
    ensure();
    pick = onPick;
    query = "";
    category = "all";
    dialog.querySelector("input").value = "";
    loading = true;
    draw();
    if (!dialog.open) dialog.showModal();
    try {
      const r = await fetch("/api/media-library", { credentials: "include" });
      items = r.ok ? await r.json() : [];
      const cats = [...new Set(items.map((x) => x.category).filter(Boolean))].sort();
      dialog.querySelector("select").innerHTML = `<option value="all">All folders</option>` + cats.map((c) => `<option value="${esc(c)}">${esc(LABELS[c] || c)}</option>`).join("");
    } catch {
      items = [];
    }
    loading = false;
    draw();
    dialog.querySelector("input").focus();
  }

  function altOf(item) {
    return String(item.description || item.altText || item.originalFilename || "Photo").replace(/\s+/g, " ").trim().slice(0, 200) || "Photo";
  }

  window.PhotoReplace = { open, altOf, srcOf: (item) => `/api/media-library/${item.id}/file` };
})();
