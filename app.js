/* Resume Studio: role-weighted resume generator. Data lives in data.json and in this browser. */
"use strict";

const LS_DATA = "rs.data";
const LS_GH = "rs.gh";
const REMOTE_FILE = "data.json";

let DATA = null;       // resume data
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

/* ---------------- Storage ---------------- */
function localData() {
  try { const s = localStorage.getItem(LS_DATA); return s ? JSON.parse(s) : null; } catch { return null; }
}
async function remoteData() {
  try {
    const r = await fetch(REMOTE_FILE + "?t=" + Date.now(), { cache: "no-store" });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
function saveNow() {
  if (!DATA) return;
  DATA.updatedAt = new Date().toISOString();
  try { localStorage.setItem(LS_DATA, JSON.stringify(DATA)); setSaveState("Saved in this browser " + new Date().toLocaleTimeString()); }
  catch { setSaveState("Could not save in this browser. Use Download data file."); }
}
function saveSoon() { setSaveState("Saving..."); clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 500); }
function setSaveState(t) { $("#save-state").textContent = t; }
function download(name, text) {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "application/json" })), download: name });
  document.body.append(a); a.click(); a.remove();
}

/* ---------------- Start ---------------- */
async function start() {
  const [loc, rem] = [localData(), await remoteData()];
  let d = loc && rem ? ((rem.updatedAt || "") > (loc.updatedAt || "") ? rem : loc) : (loc || rem);
  if (!d) {
    $("#app").innerHTML = '<p style="padding:40px;font-family:system-ui">Could not find <code>data.json</code> next to this page. Upload it to the repo and refresh.</p>';
    return;
  }
  DATA = normalize(d);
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
function autoHeadline() {
  const top = DATA.technologies.filter((t) => W(t.id) > 0)
    .map((t, i) => ({ t, i, s: W(t.id) + (t.product ? 0.5 : 0) }))
    .sort((a, b) => b.s - a.s || a.i - b.i).slice(0, 2).map((x) => x.t.name);
  return [DATA.profile.title, ...top].join(" | ");
}
function fillTemplate(s) { return String(s || "").replaceAll("{years}", yearsOfExperience()).replaceAll("{top3}", top3()); }

const isCore = (id) => !!DATA.technologies.find((t) => t.id === id)?.core;
function bulletScore(b) {
  const techs = b.techs || [];
  if (!techs.length) return { rel: null, score: (b.priority || 0) + 5 };
  const focus = techs.filter((id) => !isCore(id)), core = techs.filter(isCore);
  const fMax = focus.length ? Math.max(...focus.map(W)) : null;
  const cMax = core.length ? Math.max(...core.map(W)) : 0;
  const rel = fMax ?? cMax;
  return { rel, score: (b.priority || 0) + (fMax != null ? 2 * fMax + 0.5 * cMax : 1.5 * cMax) };
}
const STATUS = new WeakMap();
function updateStatuses() {
  for (const job of DATA.experience) {
    const shown = pickBullets(job, LAST_LIMITS[job.id]);
    const slots = shown.length;
    const ranked = job.bullets.map((b, i) => ({ b, i, ...bulletScore(b) }))
      .filter((x) => !x.b.pinned && (x.rel === null || x.rel > 0))
      .sort((a, b) => b.score - a.score || a.i - b.i);
    const pinnedN = job.bullets.filter((b) => b.pinned).length;
    for (const b of job.bullets) {
      const el = STATUS.get(b); if (!el) continue;
      const sc = bulletScore(b);
      if (shown.includes(b)) { el.textContent = "\u2713 On the resume" + (b.pinned ? " (always shown)" : ""); el.className = "status small on"; continue; }
      if (sc.rel === 0) { el.textContent = "Not on the resume: every tag on this point is set to 0 on the Generate tab."; el.className = "status small off"; continue; }
      const pos = ranked.findIndex((x) => x.b === b) + 1 + pinnedN;
      el.textContent = `Not on the resume: ranked ${pos} for ${job.company}, and ${slots} fit. Raise Importance, tick Always show, or lower sliders that this point is not tagged with.`;
      el.className = "status small off";
    }
  }
}
function pickBullets(job, limit) {
  const scored = job.bullets.map((b, i) => ({ b, i, ...bulletScore(b) }))
    .filter((x) => x.b.pinned || x.rel === null || x.rel > 0);
  const pinned = scored.filter((x) => x.b.pinned);
  const rest = scored.filter((x) => !x.b.pinned).sort((a, b) => b.score - a.score || a.i - b.i);
  const max = Math.max(limit ?? job.maxBullets ?? 4, pinned.length);
  const rank = (x) => (x.b.position === "top" ? 0 : x.b.position === "bottom" ? 2 : 1);
  return [...pinned, ...rest].slice(0, max)
    .sort((a, b) => rank(a) - rank(b) || b.score - a.score || a.i - b.i).map((x) => x.b);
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

let LAST_LIMITS = {};
function buildModel(limits = {}) {
  const p = DATA.profile, ui = DATA.ui;
  return {
    name: p.name, headline: ui.headline,
    contact: [{ text: p.location }, { text: p.phone }, { text: p.email, url: "mailto:" + p.email }, ...(p.links || []).map((l) => ({ text: l.label, url: l.url }))],
    summary: fillTemplate(ui.summary).trim(),
    skills: skillLines().map((x) => ({ label: x.c, text: x.items.join(", ") })),
    jobs: DATA.experience.map((job) => ({ head: `${job.title} | ${job.company}`, meta: `${job.dates} | ${job.location}`, bullets: pickBullets(job, limits[job.id]).map((b) => b.text) })),
    certs: certLines().map((x) => ({ label: x.g, text: x.items.join(", ") })).concat(ui.showTrailhead && DATA.trailhead ? [{ label: "Trailhead", text: DATA.trailhead }] : []),
    education: DATA.education.map((e) => ({ degree: e.degree, rest: `${e.school} | ${e.dates}` })),
  };
}
function loadDocx() {
  if (window.docx) return Promise.resolve();
  return new Promise((res, rej) => { const s = document.createElement("script"); s.src = "vendor/docx.iife.js"; s.onload = res; s.onerror = () => rej(new Error("Could not load the Word library")); document.head.append(s); });
}
function resumeFileName(ext) {
  const preset = DATA.presets[DATA.ui.preset]?.name || "Custom";
  return `${DATA.profile.name} Resume - ${preset}`.replace(/[\/:*?"<>|]/g, "-").replace(/\s+/g, " ") + ext;
}
async function downloadWord() {
  const btn = $("#download-word"); const label = btn.textContent; btn.textContent = "Preparing..."; btn.disabled = true;
  try {
    await loadDocx();
    const { Document, Packer, Paragraph, TextRun, ExternalHyperlink, BorderStyle, LevelFormat, AlignmentType } = window.docx;
    const m = buildModel(LAST_LIMITS);
    const ACC = "1F4E79", MUTED = "4A4A4A", F = "Calibri";
    const run = (text, o = {}) => new TextRun({ text, font: F, ...o });
    const heading = (t) => new Paragraph({ spacing: { before: 200, after: 80 }, keepNext: true,
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: ACC, space: 1 } },
      children: [run(t.toUpperCase(), { bold: true, size: 24, color: ACC })] });
    const labelled = (l, t) => new Paragraph({ spacing: { after: 30 }, children: [run(l + ": ", { bold: true }), run(t)] });
    const contactRuns = [];
    m.contact.filter((c) => c.text).forEach((c, i) => {
      if (i) contactRuns.push(run(" | ", { color: MUTED, size: 20 }));
      const r = run(c.text, { color: MUTED, size: 20 });
      contactRuns.push(c.url ? new ExternalHyperlink({ link: c.url, children: [r] }) : r);
    });
    const kids = [
      new Paragraph({ spacing: { after: 20 }, children: [run(m.name, { bold: true, size: 48, color: ACC })] }),
      new Paragraph({ spacing: { after: 40 }, children: [run(m.headline, { bold: true, size: 24 })] }),
      new Paragraph({ spacing: { after: 40 }, children: contactRuns }),
    ];
    if (m.summary) kids.push(heading("Summary"), new Paragraph({ spacing: { after: 30 }, children: [run(m.summary)] }));
    if (m.skills.length) kids.push(heading("Skills"), ...m.skills.map((s) => labelled(s.label, s.text)));
    kids.push(heading("Experience"));
    for (const j of m.jobs) {
      kids.push(new Paragraph({ spacing: { before: 140 }, keepNext: true, children: [run(j.head, { bold: true, size: 22 })] }));
      kids.push(new Paragraph({ spacing: { after: 40 }, keepNext: true, children: [run(j.meta, { italics: true, color: MUTED, size: 20 })] }));
      for (const b of j.bullets) kids.push(new Paragraph({ numbering: { reference: "bul", level: 0 }, spacing: { after: 30 }, children: [run(b)] }));
    }
    if (m.certs.length) kids.push(heading("Certifications"), ...m.certs.map((c) => labelled(c.label, c.text)));
    if (m.education.length) kids.push(heading("Education"), ...m.education.map((e) => new Paragraph({ children: [run(e.degree, { bold: true }), run(" | " + e.rest)] })));
    const doc = new Document({
      creator: m.name, title: `${m.name} Resume`,
      styles: { default: { document: { run: { font: F, size: 21, color: "1A1A1A" }, paragraph: { spacing: { line: 252 } } } } },
      numbering: { config: [{ reference: "bul", levels: [{ level: 0, format: LevelFormat.BULLET, text: "\u2022", alignment: AlignmentType.LEFT,
        style: { paragraph: { indent: { left: 240, hanging: 180 } } } }] }] },
      sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 624, bottom: 567, left: 1077, right: 1077 } } }, children: kids }],
    });
    const blob = await Packer.toBlob(doc);
    const a = h("a", { href: URL.createObjectURL(blob), download: resumeFileName(".docx") });
    document.body.append(a); a.click(); a.remove();
  } catch (e) { alert("Could not create the Word file: " + e.message); }
  finally { btn.textContent = label; btn.disabled = false; }
}
function renderResume(limits = {}) {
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
    const bl = pickBullets(job, limits[job.id]);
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
}
function overflowPx() {
  const page = $("#resume");
  const pageH = page.getBoundingClientRect().width * (297 / 210);
  const bottomPad = parseFloat(getComputedStyle(page).paddingBottom);
  const last = [...page.children].filter((c) => !c.classList.contains("overflow-line")).pop();
  const used = last ? last.getBoundingClientRect().bottom - page.getBoundingClientRect().top + bottomPad : 0;
  return used - pageH;
}
function checkFit(trimmed = 0) {
  const page = $("#resume");
  page.querySelector(".overflow-line")?.remove();
  const fit = $("#fit");
  if (overflowPx() <= 1) {
    fit.textContent = trimmed ? `Fits on 1 page (${trimmed} less relevant bullet${trimmed > 1 ? "s" : ""} left out)` : "Fits on 1 page";
    fit.className = "badge ok";
  } else {
    fit.textContent = "Runs onto page 2: lower some weights or bullet counts"; fit.className = "badge warn";
    page.append(h("div", { class: "overflow-line" }, h("span", {}, "page 1 ends here")));
  }
}
function fitPreview() {
  const wrap = $(".preview-wrap"), sc = $(".page-scale"), page = $("#resume");
  if (!wrap || !sc) return;
  const avail = wrap.clientWidth - 48, natural = page.offsetWidth;
  const s = Math.min(1, avail / natural);
  sc.style.transform = s < 1 ? `scale(${s})` : "";
  sc.style.height = s < 1 ? page.offsetHeight * s + "px" : "";
}
function render() {
  fitPreview();
  const limits = {};
  renderResume(limits);
  let trimmed = 0;
  if (DATA.ui.autoFit !== false) {
    for (let guard = 0; guard < 30 && overflowPx() > 1; guard++) {
      // trim the job currently showing the most bullets (never below 2)
      const counts = DATA.experience.map((j) => ({ j, n: pickBullets(j, limits[j.id]).length }))
        .filter((x) => x.n > Math.max(2, x.j.bullets.filter((b) => b.pinned).length));
      if (!counts.length) break;
      counts.sort((a, b) => b.n - a.n);
      limits[counts[0].j.id] = counts[0].n - 1; trimmed++;
      renderResume(limits);
    }
  }
  LAST_LIMITS = limits;
  checkFit(trimmed);
  updateStatuses();
  fitPreview();
}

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
  DATA.ui.headlineManual = false;
  if (p.showTrailhead != null) DATA.ui.showTrailhead = p.showTrailhead;
  syncGenerateInputs(); render(); saveSoon();
}
function weightSlider(label, ids) {
  const cur = Math.max(...ids.map(W));
  const val = h("span", {}, String(cur));
  const r = h("input", { type: "range", min: 0, max: 5, step: 1, value: cur, "aria-label": label });
  r.addEventListener("input", () => {
    for (const id of ids) DATA.ui.weights[id] = Number(r.value);
    val.textContent = r.value;
    DATA.ui.preset = -1; $("#preset-select").value = -1;
    if (!DATA.ui.headlineManual) { DATA.ui.headline = autoHeadline(); $("#headline").value = DATA.ui.headline; }
    render(); saveSoon();
  });
  return h("div", { class: "weight" }, h("label", {}, label), r, val);
}
function renderWeights() {
  const box = $("#weights"); box.innerHTML = "";
  const areas = (DATA.focusAreas || []).map((a) => ({ ...a, techs: a.techs.filter((id) => DATA.technologies.some((t) => t.id === id)) })).filter((a) => a.techs.length);
  const used = new Set(areas.flatMap((a) => a.techs));
  for (const a of areas) box.append(weightSlider(a.name, a.techs));
  const others = DATA.technologies.filter((t) => !used.has(t.id));
  if (others.length) {
    const more = h("details", { class: "more" }, h("summary", { class: "small" }, "More technologies"));
    for (const t of others) more.append(weightSlider(t.name, [t.id]));
    box.append(more);
  }
}
function syncGenerateInputs() {
  renderPresets(); renderWeights();
  $("#headline").value = DATA.ui.headline || "";
  $("#summary").value = DATA.ui.summary || "";
  $("#opt-trailhead").checked = DATA.ui.showTrailhead !== false;
  $("#opt-autofit").checked = DATA.ui.autoFit !== false;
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
  DATA.ui.headlineManual = false;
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
function autoTag(text) {
  const t = String(text || "").toLowerCase();
  return DATA.technologies.filter((tech) => [tech.name, ...(tech.keywords || [])]
    .some((k) => k && kwRegex(k.toLowerCase()).test(t))).map((tech) => tech.id);
}
function renderBulkAdd() {
  const sel = $("#wp-job"); const cur = sel.value; sel.innerHTML = "";
  DATA.experience.forEach((j) => sel.append(h("option", { value: j.id }, `${j.company} (${j.title})`)));
  if (cur) sel.value = cur;
}
function bulkAdd() {
  const job = DATA.experience.find((j) => j.id === $("#wp-job").value); if (!job) return;
  const lines = $("#wp-text").value.split("\n").map((l) => l.replace(/^[\s\u2022*\-\d.)]+/, "").trim()).filter((l) => l.length > 3);
  if (!lines.length) return;
  for (const text of lines) job.bullets.push({ text, techs: autoTag(text), priority: 2 });
  $("#wp-text").value = "";
  $("#wp-msg").textContent = `Added ${lines.length} point${lines.length > 1 ? "s" : ""} to ${job.company}, tagged automatically. Check the tags below.`;
  changed(); renderExpTab();
}
function field(obj, key, label, attrs = {}) {
  const inp = h("input", { value: obj[key] ?? "", placeholder: label, title: label, ...attrs });
  inp.addEventListener("input", () => { obj[key] = attrs.type === "number" ? Number(inp.value) : inp.value; changed(); });
  return inp;
}
function renderExpTab() {
  setTimeout(updateStatuses, 0);
  renderBulkAdd();
  const list = $("#exp-list"); list.innerHTML = "";
  DATA.experience.forEach((job, ji) => {
    const bullets = h("div");
    job.bullets.forEach((b, bi) => {
      const ta = h("textarea", { rows: 3 }); ta.value = b.text;
      ta.addEventListener("input", () => { b.text = ta.value; changed(); });
      const pr = h("select", { title: "How important this point is. Higher wins when points are equally relevant." },
        ...[[0, "Lowest"], [1, "Low"], [2, "Normal"], [3, "High"], [4, "Very high"], [5, "Key"]].map(([v, t]) => h("option", { value: v }, t)));
      pr.value = String(b.priority ?? 2);
      pr.addEventListener("change", () => { b.priority = Number(pr.value); changed(); });
      const status = h("div", { class: "status small" });
      STATUS.set(b, status);
      const pin = h("input", { type: "checkbox" }); pin.checked = !!b.pinned;
      pin.addEventListener("change", () => { b.pinned = pin.checked; changed(); });
      const del = h("button", { class: "icon danger", title: "Delete bullet", onclick: () => { if (confirm("Delete this bullet?")) { job.bullets.splice(bi, 1); changed(); renderExpTab(); } } }, "\u00d7");
      const pos = h("select", { title: "Position" }, h("option", { value: "" }, "By relevance"), h("option", { value: "top" }, "Always first"), h("option", { value: "bottom" }, "Always last"));
      pos.value = b.position || ""; pos.style.width = "auto";
      pos.addEventListener("change", () => { b.position = pos.value || undefined; changed(); });
      const auto = h("button", { class: "icon", title: "Tag automatically from the text", onclick: () => { b.techs = autoTag(b.text); changed(); renderExpTab(); } }, "Auto-tag");
      bullets.append(h("div", { class: "item" }, ta,
        h("div", { class: "meta" }, h("label", {}, "Importance ", pr), h("label", { class: "check" }, pin, "Always show"), pos, auto, del),
        techChips(b.techs ||= [], changed), status));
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
function loadGhSettings() {
  try {
    const g = JSON.parse(localStorage.getItem(LS_GH) || "null"); if (!g) return;
    $("#gh-repo").value = g.repo || ""; $("#gh-token").value = g.token || ""; $("#gh-remember").checked = true;
  } catch { /* ignore */ }
}
async function saveToGitHub() {
  const msg = $("#gh-msg"); msg.textContent = "Saving...";
  const repo = $("#gh-repo").value.trim(), token = $("#gh-token").value.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) { msg.textContent = "Enter the repo as owner/repo and a token."; return; }
  try {
    if ($("#gh-remember").checked) localStorage.setItem(LS_GH, JSON.stringify({ repo, token }));
    else localStorage.removeItem(LS_GH);
    saveNow();
    const api = `https://api.github.com/repos/${repo}/contents/${REMOTE_FILE}`;
    const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" };
    let sha;
    const g = await fetch(api, { headers });
    if (g.ok) sha = (await g.json()).sha; else if (g.status !== 404) throw new Error(`GitHub said ${g.status} when reading the file`);
    const content = btoa(unescape(encodeURIComponent(JSON.stringify(DATA, null, 2))));
    const r = await fetch(api, { method: "PUT", headers, body: JSON.stringify({ message: "Update resume data", content, sha }) });
    if (!r.ok) throw new Error(`GitHub said ${r.status}: ${(await r.json()).message || ""}`);
    msg.textContent = "Saved to GitHub. Other devices get it in a minute or two.";
  } catch (e) { msg.textContent = "Could not save: " + e.message; }
}

/* ---------------- Resizable sidebar ---------------- */
function initResizer() {
  const layout = $(".layout"), bar = $("#resizer"); if (!bar) return;
  const clamp = (w) => Math.max(320, Math.min(w, window.innerWidth * 0.75));
  const set = (w) => { layout.style.setProperty("--side", clamp(w) + "px"); };
  try { const w = Number(localStorage.getItem("rs.side")); if (w) set(w); } catch {}
  let dragging = false;
  bar.addEventListener("pointerdown", (e) => { dragging = true; bar.setPointerCapture(e.pointerId); bar.classList.add("drag"); document.body.classList.add("resizing"); });
  bar.addEventListener("pointermove", (e) => { if (dragging) { set(e.clientX - layout.getBoundingClientRect().left); fitPreview(); } });
  const stop = () => {
    if (!dragging) return; dragging = false; bar.classList.remove("drag"); document.body.classList.remove("resizing");
    try { localStorage.setItem("rs.side", parseInt(getComputedStyle(layout).getPropertyValue("--side"))); } catch {}
    requestAnimationFrame(render);
  };
  bar.addEventListener("pointerup", stop); bar.addEventListener("pointercancel", stop);
  bar.addEventListener("dblclick", () => { layout.style.removeProperty("--side"); try { localStorage.removeItem("rs.side"); } catch {} requestAnimationFrame(render); });
}

/* ---------------- App init ---------------- */
function renderAllEditors() { syncGenerateInputs(); renderSkillsTab(); renderExpTab(); renderTechTab(); renderProfileTab(); render(); }
let appWired = false;
function initApp() {
  renderAllEditors(); loadGhSettings(); setSaveState("Loaded");
  if (appWired) return; appWired = true;
  initResizer();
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
  $("#headline").addEventListener("input", (e) => { DATA.ui.headline = e.target.value; DATA.ui.headlineManual = e.target.value.trim() !== ""; changed(); });
  $("#summary").addEventListener("input", (e) => { DATA.ui.summary = e.target.value; changed(); });
  $("#opt-trailhead").addEventListener("change", (e) => { DATA.ui.showTrailhead = e.target.checked; changed(); });
  $("#opt-autofit").addEventListener("change", (e) => { DATA.ui.autoFit = e.target.checked; changed(); });
  $("#jd-match").addEventListener("click", matchJD);
  $("#jd-clear").addEventListener("click", () => { $("#jd").value = ""; DATA.ui.jd = ""; $("#jd-result").innerHTML = ""; saveSoon(); });
  $("#skill-add").addEventListener("click", addSkill);
  $("#skill-name").addEventListener("keydown", (e) => { if (e.key === "Enter") addSkill(); });
  $("#wp-add").addEventListener("click", bulkAdd);
  $("#wp-retag").addEventListener("click", () => {
    let n = 0;
    for (const j of DATA.experience) for (const b of j.bullets) if (!b.techs?.length && !b.position) { const t = autoTag(b.text); if (t.length) { b.techs = t; n++; } }
    $("#wp-msg").textContent = n ? `Tagged ${n} untagged point${n > 1 ? "s" : ""}.` : "No untagged points found.";
    changed(); renderExpTab();
  });
  $("#exp-add").addEventListener("click", () => { DATA.experience.unshift({ id: "job" + Date.now(), company: "New company", title: DATA.profile.title, dates: "Month YYYY \u2013 Present", location: DATA.profile.location, maxBullets: 4, bullets: [] }); changed(); renderExpTab(); });
  $("#tech-add").addEventListener("click", addTech);
  $("#cert-add").addEventListener("click", () => { const n = $("#cert-name").value.trim(); if (!n) return; DATA.certifications.push({ name: n, group: $("#cert-group").value, techs: [] }); $("#cert-name").value = ""; changed(); renderProfileTab(); });
  $("#gh-save").addEventListener("click", saveToGitHub);
  $("#export-plain").addEventListener("click", () => download("data.json", JSON.stringify(DATA, null, 2)));
  $("#import-file").addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const d = JSON.parse(await f.text()); if (!d.experience || !d.profile) throw 0; DATA = normalize(d); saveNow(); renderAllEditors(); $("#import-msg").textContent = "Loaded."; }
    catch { $("#import-msg").textContent = "That file is not valid resume data."; }
    e.target.value = "";
  });
  $("#reset-remote").addEventListener("click", async () => {
    if (!confirm("Replace the data in this browser with the version on GitHub? Unsaved changes here will be lost.")) return;
    const d = await remoteData(); if (!d) { alert("Could not load data.json from the site."); return; }
    DATA = normalize(d); saveNow(); renderAllEditors();
  });
  $("#download").addEventListener("click", () => {
    const old = document.title;
    document.title = resumeFileName("");
    window.print();
    setTimeout(() => (document.title = old), 1000);
  });
  $("#download-word").addEventListener("click", downloadWord);
  window.addEventListener("resize", () => requestAnimationFrame(render));
  document.fonts?.ready.then(() => requestAnimationFrame(render));
}

start();
