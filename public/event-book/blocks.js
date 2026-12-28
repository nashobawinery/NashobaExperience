// Shared by the flip book (index.html) and the web page (page.html).
// Content arrives as data. Everything is escaped here, so nothing typed or written by AI can run as code.
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const rich=s=>esc(s).replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').replace(/\n/g,'<br>');
const url=n=>/^\/api\/media-library\/[\w-]+\/file$/.test(n)?n:`/event-book/img/${encodeURIComponent(n)}.jpg`;
const img=(p,c='')=>`<img src="${url(p.image)}" alt="${esc(p.alt)}" class="${c}" draggable="false">`;
const small=b=>b.small?' class="s"':'';
const B={
 script:b=>`<p class="script">${esc(b.text)}</p>`,
 heading:b=>`<h2${b.foil?' class="foil"':''}>${esc(b.text)}</h2>`,
 subheading:b=>`<h3>${esc(b.text)}</h3>`,
 text:b=>`<p${small(b)}>${rich(b.text)}</p>`,
 section:b=>`<div><h3>${esc(b.heading)}</h3><p${small(b)}>${rich(b.text)}</p></div>`,
 stats:b=>{const i=b.items.map(x=>`<div><p class="big">${esc(x.value)}</p><p${b.sideBySide?' class="s"':''}>${esc(x.label)}</p></div>`).join('');return b.sideBySide?`<div class="two">${i}</div>`:i},
 table:b=>`<table><tr>${b.head.map(x=>`<th scope="col">${esc(x)}</th>`).join('')}</tr>${b.rows.map(r=>`<tr>${r.map(x=>`<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</table>`,
 list:b=>`<ul>${b.items.map(x=>`<li>${rich(x)}</li>`).join('')}</ul>`,
 photos:b=>b.photos.length===1?img(b.photos[0],'wide'):`<div class="${b.photos.length===2?'pair':'strip'}">${b.photos.map(p=>img(p)).join('')}</div>`,
 columns:b=>`<div class="two">${b.items.map(x=>`<div><h3>${esc(x.heading)}</h3><p class="s">${rich(x.text)}</p></div>`).join('')}</div>`,
 quote:b=>`<p class="q">“${esc(b.text)}”</p><p>${esc(b.by)}</p>`,
 contact:b=>`<p><a href="mailto:${esc(b.email)}"><b>${esc(b.email)}</b></a></p><p>${rich(b.address)}</p>`,
 note:b=>`<p class="n">${rich(b.text)}</p>`};
