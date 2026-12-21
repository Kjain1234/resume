/* Resume Studio: role-weighted resume generator with encrypted data.
   All resume data is encrypted with the user's passphrase (PBKDF2 + AES-GCM)
   and only decrypted in the browser. */
"use strict";

const LS_DATA = "rs.data.enc";
const LS_GH = "rs.gh.enc";
const REMOTE_FILE = "data.enc.json";
const ITER = 310000;

let DATA = null;       // decrypted resume data
let PASS = null;       // passphrase held in memory while unlocked
let saveTimer = null;

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
};

/* ---------------- Crypto ---------------- */
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function deriveKey(pass, salt, iter = ITER) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function encrypt(obj, pass) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pass, salt);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
  return { format: "resume-studio", v: 1, kdf: "PBKDF2-SHA256", iter: ITER, salt: b64(salt), iv: b64(iv), ct: b64(ct), updatedAt: new Date().toISOString() };
}
async function decrypt(env, pass) {
  const key = await deriveKey(pass, unb64(env.salt), env.iter || ITER);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(env.iv) }, key, unb64(env.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}
const isEnvelope = (o) => o && typeof o === "object" && o.ct && o.iv && o.salt;

/* ---------------- Storage ---------------- */
function localEnvelope() {
  try { const s = localStorage.getItem(LS_DATA); return s ? JSON.parse(s) : null; } catch { return null; }
}
async function remoteEnvelope() {
  try {
    const r = await fetch(REMOTE_FILE + "?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) return null;
    const j = await r.json();
    return isEnvelope(j) ? j : null;
  } catch { return null; }
}
async function pickEnvelope() {
  const [loc, rem] = [localEnvelope(), await remoteEnvelope()];
  if (loc && rem) return (rem.updatedAt || "") > (loc.updatedAt || "") ? rem : loc;
  return loc || rem;
}
async function saveNow() {
  if (!DATA || !PASS) return;
  const env = await encrypt(DATA, PASS);
  try { localStorage.setItem(LS_DATA, JSON.stringify(env)); setSaveState("Saved in this browser " + new Date().toLocaleTimeString()); }
  catch { setSaveState("Could not save in this browser. Download a backup."); }
  return env;
}
function saveSoon() { setSaveState("Saving..."); clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 600); }
function setSaveState(t) { $("#save-state").textContent = t; }
function download(name, text) {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "application/json" })), download: name });
  document.body.append(a); a.click(); a.remove();
}

/* ---------------- Lock / setup ---------------- */
async function initLock() {
  const env = await pickEnvelope();
  if (!env) {
    $("#lock-msg").textContent = "No resume data found yet. Use first-time setup below.";
    $("#setup").open = true;
  }
  $("#unlock-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#lock-error").textContent = "";
    const pass = $("#pass").value;
    const envNow = await pickEnvelope();
    if (!envNow) { $("#lock-error").textContent = "No saved data yet. Use first-time setup."; return; }
    try { const d = await decrypt(envNow, pass); unlock(d, pass); }
    catch { $("#lock-error").textContent = "Wrong passphrase."; }
  });
  $("#setup-go").addEventListener("click", async () => {
    const err = $("#setup-error"); err.textContent = "";
    const f = $("#setup-file").files[0];
    const p1 = $("#setup-pass").value, p2 = $("#setup-pass2").value;
    if (!f) { err.textContent = "Choose a file first."; return; }
    let obj; try { obj = JSON.parse(await f.text()); } catch { err.textContent = "That file is not valid JSON."; return; }
    if (isEnvelope(obj)) {
      try { const d = await decrypt(obj, p1); unlock(d, p1); await saveNow(); }
      catch { err.textContent = "Could not decrypt. Enter that backup's passphrase in the first box."; }
      return;
    }
    if (!obj.experience || !obj.profile) { err.textContent = "This does not look like resume data."; return; }
    if (p1.length < 12) { err.textContent = "Use a passphrase of at least 12 characters."; return; }
    if (p1 !== p2) { err.textContent = "Passphrases do not match."; return; }
    unlock(obj, p1); await saveNow();
  });
}
function unlock(d, pass) {
  DATA = normalize(d); PASS = pass;
  $("#lock").hidden = true; $("#app").hidden = false;
  $("#pass").value = ""; $("#setup-pass").value = ""; $("#setup-pass2").value = "";
  initApp();
}
function normalize(d) {
  d.technologies ||= []; d.experience ||= []; d.skills ||= []; d.certifications ||= []; d.education ||= []; d.presets ||= [];
  d.skillCategoryOrder ||= ["Salesforce", "Integrations", "Development", "Tools"];
  d.ui ||= {};
  if (!d.ui.weights) {
    const p = d.presets[0];
    d.ui.weights = Object.fromEntries(d.technologies.map((t) => [t.id, p?.weights?.[t.id] ?? 3]));
    d.ui.preset = p ? 0 : -1;
    d.ui.headline = p?.headline || d.profile.title;
    d.ui.summary = p?.summary || d.profile.summaryTemplate || "";
    d.ui.showTrailhead = true;
  }
  for (const t of d.technologies) if (d.ui.weights[t.id] == null) d.ui.weights[t.id] = 3;
  return d;
}

/* ---------------- Generation ---------------- */
const W = (id) => DATA.ui.weights[id] ?? 3;
function relevance(techs) {
  if (!techs || !techs.length) return null;
  return Math.max(...techs.map(W));
}
function yearsOfExperience() {
  const [y, m] = (DATA.profile.careerStart || "2020-01").split("-").map(Number);
  const now = new Date();
  const months = (now.getFullYear() - y) * 12 + (now.getMonth() + 1 - m) + 1;
  return Math.max(1, Math.floor(months / 12));
}
const joinList = (a) => (a.length <= 1 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);
function top3() {
  const prods = DATA.technologies.filter((t) => t.product && W(t.id) > 0)
    .sort((a, b) => W(b.id) - W(a.id) || DATA.technologies.indexOf(a) - DATA.technologies.indexOf(b));
  return joinList(prods.slice(0, 3).map((t) => t.summaryName || t.name));
}
function fillTemplate(s) { return String(s || "").replaceAll("{years}", yearsOfExperience()).replaceAll("{top3}", top3()); }

function pickBullets(job) {
  const scored = job.bullets.map((b, i) => {
    const rel = relevance(b.techs);
    return { b, i, rel, score: (b.priority || 0) + 2 * (rel ?? 2.5) };
  }).filter((x) => x.b.pinned || x.rel === null || x.rel > 0);
  const pinned = scored.filter((x) => x.b.pinned);
  const rest = scored.filter((x) => !x.b.pinned).sort((a, b) => b.score - a.score || a.i - b.i);
  const max = Math.max(job.maxBullets || 4, pinned.length);
  return [...pinned, ...rest].slice(0, max).sort((a, b) => a.i - b.i).map((x) => x.b);
}
function skillLines() {
  const cats = [...DATA.skillCategoryOrder];
  for (const s of DATA.skills) if (!cats.includes(s.category)) cats.push(s.category);
  return cats.map((c) => {
    const items = DATA.skills.map((s, i) => ({ s, i, rel: relevance(s.techs) }))
      .filter((x) => x.s.category === c && x.rel !== 0)
      .sort((a, b) => (b.rel ?? 6) - (a.rel ?? 6) || a.i - b.i)
      .map((x) => x.s.name);
    return { c, items };
  }).filter((x) => x.items.length);
}
function certLines() {
  const groups = [];
  for (const c of DATA.certifications) if (!groups.includes(c.group)) groups.push(c.group);
  return groups.map((g) => ({
    g, items: DATA.certifications.map((c, i) => ({ c, i, rel: relevance(c.techs) }))
      .filter((x) => x.c.group === g)
      .sort((a, b) => (b.rel ?? 2.5) - (a.rel ?? 2.5) || a.i - b.i).map((x) => x.c.name),
  }));
}

function renderResume() {
  const p = DATA.profile, ui = DATA.ui;
  const contact = [p.location, p.phone, `<a href="mailto:${esc(p.email)}">${esc(p.email)}</a>`]
    .concat((p.links || []).map((l) => `<a href="${esc(l.url)}">${esc(l.label)}</a>`));
  let html = `<h1 class="r-name">${esc(p.name)}</h1>
  <p class="r-headline">${esc(ui.headline)}</p>
  <p class="r-contact">${contact.map((c, i) => (i < 2 ? esc(c) : c)).join(" | ")}</p>`;
  const summary = fillTemplate(ui.summary);
  if (summary.trim()) html += `<h2 class="r-h">Summary</h2><p class="r-p">${esc(summary)}</p>`;
  const sk = skillLines();
  if (sk.length) html += `<h2 class="r-h">Skills</h2>` + sk.map((x) => `<p class="r-p"><b>${esc(x.c)}:</b> ${esc(x.items.join(", "))}</p>`).join("");
  html += `<h2 class="r-h">Experience</h2>`;
  for (const job of DATA.experience) {
    const bl = pickBullets(job);
    html += `<p class="r-role">${esc(job.title)} | ${esc(job.company)}</p><p class="r-meta">${esc(job.dates)} | ${esc(job.location)}</p>`;
    if (bl.length) html += `<ul class="r-ul">${bl.map((b) => `<li><span class="dot">\u2022</span>${esc(b.text)}</li>`).join("")}</ul>`;
  }
  const cl = certLines();
  if (cl.length || (ui.showTrailhead && DATA.trailhead)) {
    html += `<h2 class="r-h">Certifications</h2>` + cl.map((x) => `<p class="r-p"><b>${esc(x.g)}:</b> ${esc(x.items.join(", "))}</p>`).join("");
    if (ui.showTrailhead && DATA.trailhead) html += `<p class="r-p"><b>Trailhead:</b> ${esc(DATA.trailhead)}</p>`;
  }
  if (DATA.education.length) html += `<h2 class="r-h">Education</h2>` + DATA.education.map((e) => `<p class="r-p"><b>${esc(e.degree)}</b> | ${esc(e.school)} | ${esc(e.dates)}</p>`).join("");
  const page = $("#resume");
  page.innerHTML = html;
  requestAnimationFrame(checkFit);
}
function checkFit() {
  const page = $("#resume");
  page.querySelector(".overflow-line")?.remove();
  const pageH = page.getBoundingClientRect().width * (297 / 210);
  const bottomPad = parseFloat(getComputedStyle(page).paddingBottom);
  const last = page.lastElementChild;
  const used = last ? last.getBoundingClientRect().bottom - page.getBoundingClientRect().top + bottomPad : 0;
  const fit = $("#fit");
  if (used <= pageH + 1) { fit.textContent = "Fits on 1 page"; fit.className = "badge ok"; }
  else {
    fit.textContent = "Runs onto page 2: lower some weights or bullet counts"; fit.className = "badge warn";
    page.append(h("div", { class: "overflow-line" }, h("span", {}, "page 1 ends here")));
  }
}
function render() { renderResume(); }

/* ---------------- Generate tab ---------------- */
function renderPresets() {
  const sel = $("#preset-select"); sel.innerHTML = "";
  DATA.presets.forEach((p, i) => sel.append(h("option", { value: i }, p.name)));
  sel.append(h("option", { value: -1 }, "Custom"));
  sel.value = DATA.ui.preset ?? -1;
}
function applyPreset(i) {
  const p = DATA.presets[i]; if (!p) return;
  DATA.ui.preset = i;
  for (const t of DATA.technologies) DATA.ui.weights[t.id] = p.weights?.[t.id] ?? 3;
  DATA.ui.headline = p.headline || DATA.profile.title;
  DATA.ui.summary = p.summary || DATA.profile.summaryTemplate || "";
  if (p.showTrailhead != null) DATA.ui.showTrailhead = p.showTrailhead;
  syncGenerateInputs(); render(); saveSoon();
}
function renderWeights() {
  const box = $("#weights"); box.innerHTML = "";
  for (const t of DATA.technologies) {
    const val = h("span", {}, String(W(t.id)));
    const r = h("input", { type: "range", min: 0, max: 5, step: 1, value: W(t.id), "aria-label": t.name });
    r.addEventListener("input", () => {
      DATA.ui.weights[t.id] = Number(r.value); val.textContent = r.value;
      DATA.ui.preset = -1; $("#preset-select").value = -1; render(); saveSoon();
    });
    box.append(h("div", { class: "weight" }, h("label", {}, t.name), r, val));
  }
}
function syncGenerateInputs() {
  renderPresets(); renderWeights();
  $("#headline").value = DATA.ui.headline || "";
  $("#summary").value = DATA.ui.summary || "";
  $("#opt-trailhead").checked = DATA.ui.showTrailhead !== false;
  $("#jd").value = DATA.ui.jd || "";
}
const KNOWN_TERMS = ["agentforce", "data cloud", "data 360", "marketing cloud", "field service", "omni-channel", "omnichannel", "einstein", "tableau",
  "heroku", "mulesoft", "pardot", "account engagement", "commerce cloud", "b2b commerce", "health cloud", "financial services cloud", "npsp",
  "cpq", "revenue cloud", "salesforce billing", "lwc", "aura", "visualforce", "apex", "soql", "rest", "soap", "graphql", "git", "jenkins",
  "copado", "gearset", "autorabit", "flosum", "azure devops", "jira", "agile", "scrum", "shield", "platform events", "change data capture",
  "experience cloud", "service cloud", "sales cloud", "javascript", "typescript", "react", "node.js", "sql", "data loader", "informatica",
  "boomi", "einstein bots", "prompt builder", "slack", "omnistudio", "vlocity", "industries", "sales engagement", "knowledge", "entitlements",
  "cti", "lightning", "sfdx", "ci/cd", "devops", "integration", "netsuite", "sap", "docusign", "conga", "pandadoc", "aws", "azure", "python", "java"];
function kwRegex(k) { return new RegExp("(^|[^a-z0-9])" + k.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&") + "(?=$|[^a-z0-9])", "gi"); }
function matchJD() {
  const text = ($("#jd").value || "").toLowerCase();
  DATA.ui.jd = $("#jd").value;
  if (!text.trim()) return;
  const hits = DATA.technologies.map((t) => {
    const found = []; let n = 0;
    for (const k of t.keywords || []) { const m = text.match(kwRegex(k.toLowerCase())); if (m) { n += m.length; found.push(k); } }
    return { t, n, found };
  });
  const maxN = Math.max(1, ...hits.map((x) => x.n));
  for (const x of hits) DATA.ui.weights[x.t.id] = x.n === 0 ? 1 : Math.min(5, 2 + Math.round((3 * x.n) / maxN));
  // headline from top matched products/techs
  const ranked = hits.filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  const top = ranked.slice(0, 2).map((x) => x.t.name);
  DATA.ui.headline = [DATA.profile.title, ...top].join(" | ");
  DATA.ui.summary = DATA.profile.summaryTemplate || DATA.ui.summary;
  DATA.ui.preset = -1;
  // terms in posting that the resume does not mention
  const resumeText = [DATA.skills.map((s) => s.name), DATA.experience.flatMap((e) => e.bullets.map((b) => b.text)),
    DATA.certifications.map((c) => c.name), DATA.technologies.map((t) => t.name)].flat().join(" ").toLowerCase();
  const missing = KNOWN_TERMS.filter((k) => kwRegex(k).test(text) && !kwRegex(k).test(resumeText));
  const res = $("#jd-result"); res.innerHTML = "";
  res.append(h("p", {}, h("b", {}, "Matched: "), ranked.length ? ranked.map((x) => `${x.t.name} (${x.found.join(", ")})`).join("; ") : "nothing yet"));
  if (missing.length) res.append(h("p", { class: "missing" }, h("b", {}, "In the posting but not on your resume: "), missing.join(", "),
    h("br"), h("span", { class: "muted" }, "Add only the ones you have really used, in the Skills tab.")));
  syncGenerateInputs(); render(); saveSoon();
}

/* ---------------- Chips helper ---------------- */
function techChips(selected, onChange) {
  const box = h("div", { class: "chips" });
  for (const t of DATA.technologies) {
    const c = h("span", { class: "chip" + (selected.includes(t.id) ? " on" : ""), role: "button", tabindex: 0 }, t.name);
    const toggle = () => {
      const i = selected.indexOf(t.id); if (i >= 0) selected.splice(i, 1); else selected.push(t.id);
      c.classList.toggle("on"); onChange();
    };
    c.addEventListener("click", toggle);
    c.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
    box.append(c);
  }
  return box;
}
const changed = () => { render(); saveSoon(); };

/* ---------------- Skills tab ---------------- */
let newSkillTechs = [];
function renderSkillsTab() {
  const cats = [...new Set([...DATA.skillCategoryOrder, ...DATA.skills.map((s) => s.category)])];
  $("#cat-list").innerHTML = cats.map((c) => `<option value="${esc(c)}">`).join("");
  const nt = $("#skill-techs"); nt.replaceWith(Object.assign(techChips(newSkillTechs, () => {}), { id: "skill-techs" }));
  const list = $("#skill-list"); list.innerHTML = "";
  for (const c of cats) {
    const items = DATA.skills.filter((s) => s.category === c);
    if (!items.length) continue;
    list.append(h("h2", {}, c));
    for (const s of items) {
      const name = h("input", { value: s.name }); name.addEventListener("input", () => { s.name = name.value; changed(); });
      const cat = h("input", { value: s.category, list: "cat-list", class: "small" });
      cat.addEventListener("change", () => { s.category = cat.value.trim() || "Other"; changed(); renderSkillsTab(); });
      const del = h("button", { class: "icon danger", title: "Delete skill", onclick: () => { DATA.skills.splice(DATA.skills.indexOf(s), 1); changed(); renderSkillsTab(); } }, "\u00d7");
      list.append(h("div", { class: "item" }, h("div", { class: "item-head" }, name, del), cat,
        h("div", { class: "kw" }, "Shows when these are weighted (none = always):"), techChips(s.techs ||= [], changed)));
    }
  }
}
function addSkill() {
  const name = $("#skill-name").value.trim(); if (!name) return;
  const category = $("#skill-cat").value.trim() || "Salesforce";
  DATA.skills.push({ name, category, techs: [...newSkillTechs] });
  if (!DATA.skillCategoryOrder.includes(category)) DATA.skillCategoryOrder.push(category);
  $("#skill-name").value = ""; newSkillTechs = [];
  changed(); renderSkillsTab();
}

/* ---------------- Experience tab ---------------- */
function field(obj, key, label, attrs = {}) {
  const inp = h("input", { value: obj[key] ?? "", placeholder: label, title: label, ...attrs });
  inp.addEventListener("input", () => { obj[key] = attrs.type === "number" ? Number(inp.value) : inp.value; changed(); });
  return inp;
}
function renderExpTab() {
  const list = $("#exp-list"); list.innerHTML = "";
  DATA.experience.forEach((job, ji) => {
    const bullets = h("div");
    job.bullets.forEach((b, bi) => {
      const ta = h("textarea", { rows: 2 }); ta.value = b.text;
      ta.addEventListener("input", () => { b.text = ta.value; changed(); });
      const pr = h("input", { type: "number", min: 0, max: 5, value: b.priority ?? 2 });
      pr.addEventListener("input", () => { b.priority = Number(pr.value); changed(); });
      const pin = h("input", { type: "checkbox" }); pin.checked = !!b.pinned;
      pin.addEventListener("change", () => { b.pinned = pin.checked; changed(); });
      const up = h("button", { class: "icon", title: "Move up", onclick: () => { if (bi > 0) { [job.bullets[bi - 1], job.bullets[bi]] = [job.bullets[bi], job.bullets[bi - 1]]; changed(); renderExpTab(); } } }, "\u2191");
      const del = h("button", { class: "icon danger", title: "Delete bullet", onclick: () => { if (confirm("Delete this bullet?")) { job.bullets.splice(bi, 1); changed(); renderExpTab(); } } }, "\u00d7");
      bullets.append(h("div", { class: "item" }, ta,
        h("div", { class: "meta" }, h("label", {}, "Priority ", pr), h("label", { class: "check" }, pin, "Always show"), up, del),
        techChips(b.techs ||= [], changed)));
    });
    const addB = h("button", { class: "ghost", onclick: () => { job.bullets.push({ text: "New achievement", techs: [], priority: 2 }); changed(); renderExpTab(); } }, "Add bullet");
    const delJob = h("button", { class: "icon danger", title: "Delete job", onclick: () => { if (confirm(`Delete ${job.company}?`)) { DATA.experience.splice(ji, 1); changed(); renderExpTab(); } } }, "Delete job");
    list.append(h("div", { class: "job" },
      h("div", { class: "item-head" }, h("b", {}, job.company || "New job"), delJob),
      h("div", { class: "job-grid" }, field(job, "title", "Title"), field(job, "company", "Company"), field(job, "dates", "Dates"), field(job, "location", "Location")),
      h("label", { class: "small" }, "Bullets to show ", field(job, "maxBullets", "Max bullets", { type: "number", min: 1, max: 10, style: "width:60px" })),
      bullets, addB));
  });
}

/* ---------------- Technologies tab ---------------- */
function renderTechTab() {
  const list = $("#tech-list"); list.innerHTML = "";
  DATA.technologies.forEach((t, i) => {
    const kw = h("input", { value: (t.keywords || []).join(", "), title: "Keywords" });
    kw.addEventListener("input", () => { t.keywords = kw.value.split(",").map((s) => s.trim()).filter(Boolean); saveSoon(); });
    const prod = h("input", { type: "checkbox" }); prod.checked = !!t.product;
    prod.addEventListener("change", () => { t.product = prod.checked; changed(); });
    const del = h("button", { class: "icon danger", title: "Delete technology", onclick: () => {
      if (!confirm(`Delete ${t.name}? It will be removed from all tags and presets.`)) return;
      DATA.technologies.splice(i, 1);
      for (const x of [...DATA.skills, ...DATA.certifications, ...DATA.experience.flatMap((e) => e.bullets)]) x.techs = (x.techs || []).filter((id) => id !== t.id);
      for (const p of DATA.presets) delete p.weights?.[t.id];
      delete DATA.ui.weights[t.id]; changed(); renderAllEditors();
    } }, "\u00d7");
    list.append(h("div", { class: "item" }, h("div", { class: "item-head" }, field(t, "name", "Name"), del), kw,
      h("label", { class: "check" }, prod, "Product or cloud (can appear in the summary)")));
  });
}
function addTech() {
  const name = $("#tech-name").value.trim(); if (!name) return;
  let id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "tech";
  while (DATA.technologies.some((t) => t.id === id)) id += "-2";
  const keywords = $("#tech-kw").value.split(",").map((s) => s.trim()).filter(Boolean);
  DATA.technologies.push({ id, name, keywords: keywords.length ? keywords : [name.toLowerCase()] });
  DATA.ui.weights[id] = 3;
  $("#tech-name").value = ""; $("#tech-kw").value = "";
  changed(); renderAllEditors();
}

/* ---------------- Profile tab ---------------- */
function renderProfileTab() {
  const p = DATA.profile, box = $("#profile-form"); box.innerHTML = "";
  box.append(h("h2", {}, "Contact"));
  for (const [k, label] of [["name", "Name"], ["title", "Current title"], ["location", "Location"], ["phone", "Phone"], ["email", "Email"], ["careerStart", "Career start (YYYY-MM)"]])
    box.append(h("label", { class: "small" }, label), field(p, k, label));
  const links = h("textarea", { rows: 3, title: "One per line: label | url" });
  links.value = (p.links || []).map((l) => `${l.label} | ${l.url}`).join("\n");
  links.addEventListener("input", () => { p.links = links.value.split("\n").map((l) => l.split("|").map((s) => s.trim())).filter((x) => x[0]).map(([label, url]) => ({ label, url: url || label })); changed(); });
  box.append(h("label", { class: "small" }, "Links (one per line: label | url)"), links);
  const tmpl = h("textarea", { rows: 3 }); tmpl.value = p.summaryTemplate || "";
  tmpl.addEventListener("input", () => { p.summaryTemplate = tmpl.value; saveSoon(); });
  box.append(h("label", { class: "small" }, "Default summary for custom and job-matched resumes"), tmpl);
  box.append(h("label", { class: "small" }, "Trailhead line"), field(DATA, "trailhead", "Trailhead"));

  const cl = $("#cert-list"); cl.innerHTML = "";
  DATA.certifications.forEach((c, i) => {
    const del = h("button", { class: "icon danger", title: "Delete certification", onclick: () => { DATA.certifications.splice(i, 1); changed(); renderProfileTab(); } }, "\u00d7");
    cl.append(h("div", { class: "item" }, h("div", { class: "item-head" }, field(c, "name", "Certification"), del), h("span", { class: "kw" }, c.group), techChips(c.techs ||= [], changed)));
  });
  const el = $("#edu-list"); el.innerHTML = "";
  DATA.education.forEach((e) => el.append(h("div", { class: "item" }, field(e, "degree", "Degree"), field(e, "school", "School"), field(e, "dates", "Dates"))));
}

/* ---------------- Save and sync tab ---------------- */
async function loadGhSettings() {
  try {
    const s = localStorage.getItem(LS_GH); if (!s) return;
    const g = await decrypt(JSON.parse(s), PASS);
    $("#gh-repo").value = g.repo || ""; $("#gh-token").value = g.token || ""; $("#gh-remember").checked = true;
  } catch { /* ignore */ }
}
async function saveToGitHub() {
  const msg = $("#gh-msg"); msg.textContent = "Saving...";
  const repo = $("#gh-repo").value.trim(), token = $("#gh-token").value.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) { msg.textContent = "Enter the repo as owner/repo and a token."; return; }
  try {
    if ($("#gh-remember").checked) localStorage.setItem(LS_GH, JSON.stringify(await encrypt({ repo, token }, PASS)));
    else localStorage.removeItem(LS_GH);
    const env = await saveNow();
    const api = `https://api.github.com/repos/${repo}/contents/${REMOTE_FILE}`;
    const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" };
    let sha;
    const g = await fetch(api, { headers });
    if (g.ok) sha = (await g.json()).sha; else if (g.status !== 404) throw new Error(`GitHub said ${g.status} when reading the file`);
    const r = await fetch(api, { method: "PUT", headers, body: JSON.stringify({ message: "Update encrypted resume data", content: btoa(JSON.stringify(env, null, 2)), sha }) });
    if (!r.ok) throw new Error(`GitHub said ${r.status}: ${(await r.json()).message || ""}`);
    msg.textContent = "Saved to GitHub. The site picks it up within a minute or two.";
  } catch (e) { msg.textContent = "Could not save: " + e.message; }
}

/* ---------------- App init ---------------- */
function renderAllEditors() { syncGenerateInputs(); renderSkillsTab(); renderExpTab(); renderTechTab(); renderProfileTab(); render(); }
let appWired = false;
function initApp() {
  renderAllEditors(); loadGhSettings(); setSaveState("Saved in this browser");
  if (appWired) return; appWired = true;
  $$(".tab").forEach((b) => b.addEventListener("click", () => {
    $$(".tab").forEach((x) => x.classList.toggle("active", x === b));
    $$(".tabpane").forEach((p) => (p.hidden = p.id !== "tab-" + b.dataset.tab));
  }));
  $("#preset-select").addEventListener("change", (e) => { const i = Number(e.target.value); if (i >= 0) applyPreset(i); else { DATA.ui.preset = -1; saveSoon(); } });
  $("#preset-save").addEventListener("click", () => {
    const name = prompt("Name for this preset (e.g. Service Cloud Lead):"); if (!name) return;
    DATA.presets.push({ name, headline: DATA.ui.headline, summary: DATA.ui.summary, weights: { ...DATA.ui.weights }, showTrailhead: DATA.ui.showTrailhead });
    DATA.ui.preset = DATA.presets.length - 1; renderPresets(); saveSoon();
  });
  $("#preset-delete").addEventListener("click", () => {
    const i = Number($("#preset-select").value); if (i < 0) return;
    if (!confirm(`Delete preset "${DATA.presets[i].name}"?`)) return;
    DATA.presets.splice(i, 1); DATA.ui.preset = -1; renderPresets(); saveSoon();
  });
  $("#headline").addEventListener("input", (e) => { DATA.ui.headline = e.target.value; changed(); });
  $("#summary").addEventListener("input", (e) => { DATA.ui.summary = e.target.value; changed(); });
  $("#opt-trailhead").addEventListener("change", (e) => { DATA.ui.showTrailhead = e.target.checked; changed(); });
  $("#jd-match").addEventListener("click", matchJD);
  $("#jd-clear").addEventListener("click", () => { $("#jd").value = ""; DATA.ui.jd = ""; $("#jd-result").innerHTML = ""; saveSoon(); });
  $("#skill-add").addEventListener("click", addSkill);
  $("#skill-name").addEventListener("keydown", (e) => { if (e.key === "Enter") addSkill(); });
  $("#exp-add").addEventListener("click", () => { DATA.experience.unshift({ id: "job" + Date.now(), company: "New company", title: DATA.profile.title, dates: "Month YYYY \u2013 Present", location: DATA.profile.location, maxBullets: 4, bullets: [] }); changed(); renderExpTab(); });
  $("#tech-add").addEventListener("click", addTech);
  $("#cert-add").addEventListener("click", () => { const n = $("#cert-name").value.trim(); if (!n) return; DATA.certifications.push({ name: n, group: $("#cert-group").value, techs: [] }); $("#cert-name").value = ""; changed(); renderProfileTab(); });
  $("#gh-save").addEventListener("click", saveToGitHub);
  $("#export-enc").addEventListener("click", async () => download(REMOTE_FILE, JSON.stringify(await saveNow(), null, 2)));
  $("#export-plain").addEventListener("click", () => { if (confirm("This file is NOT encrypted and contains your contact details. Keep it private. Continue?")) download("resume-data.json", JSON.stringify(DATA, null, 2)); });
  $("#change-pass").addEventListener("click", async () => {
    const np = $("#newpass").value; const m = $("#pass-msg");
    if (np.length < 12) { m.textContent = "Use at least 12 characters."; return; }
    PASS = np; await saveNow(); $("#newpass").value = "";
    m.textContent = "Passphrase changed here. Save to GitHub again so the online copy uses it too.";
  });
  $("#lock-btn").addEventListener("click", async () => { await saveNow(); DATA = null; PASS = null; location.reload(); });
  $("#download").addEventListener("click", () => {
    const preset = DATA.presets[DATA.ui.preset]?.name || "Custom";
    const old = document.title;
    document.title = `${DATA.profile.name} Resume - ${preset}`.replace(/[\/:*?"<>|]/g, "-");
    window.print();
    setTimeout(() => (document.title = old), 1000);
  });
  window.addEventListener("resize", () => requestAnimationFrame(checkFit));
  document.fonts?.ready.then(() => requestAnimationFrame(checkFit));
}

initLock();
