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
let WP_FILTER = "all", WP_SEARCH = "";
const JOBCOUNT = new Map();
function updateStatuses() {
  for (const job of DATA.experience) {
    const shown = pickBullets(job, LAST_LIMITS[job.id]);
    const slots = shown.length;
    const ranked = job.bullets.map((b, i) => ({ b, i, ...bulletScore(b) }))
      .filter((x) => !x.b.pinned && (x.rel === null || x.rel > 0))
      .sort((a, b) => b.score - a.score || a.i - b.i);
    const pinnedN = job.bullets.filter((b) => b.pinned).length;
    let visible = 0;
    for (const b of job.bullets) {
      const ui = STATUS.get(b); if (!ui) continue;
      const on = shown.includes(b), sc = bulletScore(b);
      let msg;
      if (on) msg = "On the resume" + (b.pinned ? " (always shown)" : "");
      else if (sc.rel === 0) msg = "Not on the resume: all its tags are set to 0 in Focus.";
      else msg = `Not on the resume: ranked ${ranked.findIndex((x) => x.b === b) + 1 + pinnedN}, and ${slots} fit. Raise Importance, tick Always show, or lower the Focus sliders it is not tagged with.`;
      if (!ui.row) continue;
      ui.dot.className = "dot-s " + (on ? "on" : "off"); ui.dot.title = msg;
      if (ui.status) { ui.status.textContent = msg; ui.status.className = "status small " + (on ? "on" : "off"); }
      const matchF = WP_FILTER === "all" || (WP_FILTER === "on") === on;
      const matchS = !WP_SEARCH || b.text.toLowerCase().includes(WP_SEARCH);
      ui.row.hidden = !(matchF && matchS);
      if (!ui.row.hidden) visible++;
    }
    const c = JOBCOUNT.get(job);
    if (c) c.textContent = `${shown.length} of ${job.bullets.length} on resume`;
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

/* ---------------- UI helpers ---------------- */
const OPEN = new WeakSet();
const OPEN_JOBS = new Set();
const techName = (id) => DATA.technologies.find((t) => t.id === id)?.name || id;
function pills(techs) {
  const box = h("span", { class: "pills" });
  if (!techs?.length) box.append(h("span", { class: "pill muted-pill" }, "No tags"));
  for (const id of techs || []) box.append(h("span", { class: "pill" }, techName(id)));
  return box;
}
/* A compact row that expands into an editor. */
function expandRow(obj, headKids, bodyFn, extraClass = "") {
  const row = h("div", { class: "xrow " + extraClass + (OPEN.has(obj) ? " open" : "") });
  const head = h("button", { class: "xhead", type: "button", "aria-expanded": OPEN.has(obj) ? "true" : "false" }, ...headKids, h("span", { class: "chev" }, "\u203a"));
  const body = h("div", { class: "xbody" });
  const fill = () => { body.innerHTML = ""; if (OPEN.has(obj)) body.append(...[bodyFn()].flat()); };
  head.addEventListener("click", () => {
    if (OPEN.has(obj)) OPEN.delete(obj); else OPEN.add(obj);
    row.classList.toggle("open", OPEN.has(obj)); head.setAttribute("aria-expanded", OPEN.has(obj)); fill();
  });
  fill(); row.append(head, body);
  return row;
}
function lbl(text, ...kids) { return h("label", { class: "lbl" }, text, ...kids); }
function sw(checked, text, onChange) {
  const i = h("input", { type: "checkbox" }); i.checked = !!checked;
  i.addEventListener("change", () => onChange(i.checked));
  return h("label", { class: "switch" }, i, h("span"), text);
}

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
    const card = h("details", { class: "card" }, h("summary", {}, h("span", { class: "card-title" }, c), h("span", { class: "count" }, String(items.length))));
    const body = h("div", { class: "card-body flush" });
    for (const s of items) {
      body.append(expandRow(s, [h("span", { class: "xtitle" }, s.name), pills(s.techs)], () => {
        const name = h("input", { value: s.name }); name.addEventListener("input", () => { s.name = name.value; changed(); });
        const cat = h("input", { value: s.category, list: "cat-list" });
        cat.addEventListener("change", () => { s.category = cat.value.trim() || "Other"; changed(); renderSkillsTab(); });
        return [lbl("Name"), name, lbl("Category"), cat, lbl("Show when these are in focus ", h("span", { class: "muted" }, "(none = always)")),
          techChips(s.techs ||= [], changed),
          h("div", { class: "row end" }, h("button", { class: "ghost sm", onclick: () => renderSkillsTab() }, "Done"),
            h("button", { class: "ghost sm danger", onclick: () => { DATA.skills.splice(DATA.skills.indexOf(s), 1); changed(); renderSkillsTab(); } }, "Delete"))];
      }));
    }
    card.append(body); list.append(card);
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

/* ---------------- Work points tab ---------------- */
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
  OPEN_JOBS.add(job.id);
  $("#wp-text").value = "";
  $("#wp-msg").textContent = `Added ${lines.length} point${lines.length > 1 ? "s" : ""} to ${job.company}, tagged automatically.`;
  changed(); renderExpTab();
}
function field(obj, key, label, attrs = {}) {
  const inp = h("input", { value: obj[key] ?? "", placeholder: label, title: label, ...attrs });
  inp.addEventListener("input", () => { obj[key] = attrs.type === "number" ? Number(inp.value) : inp.value; changed(); });
  return inp;
}
const IMPORTANCE = [[0, "Lowest"], [1, "Low"], [2, "Normal"], [3, "High"], [4, "Very high"], [5, "Key"]];
function pointRow(job, b) {
  const dot = h("span", { class: "dot-s" });
  const ui = { dot, row: null, status: null };
  STATUS.set(b, ui);
  const row = expandRow(b, [dot, h("span", { class: "xstack" }, h("span", { class: "xtitle clamp" }, b.text || "(empty)"), pills(b.techs))], () => {
    const ta = h("textarea", { rows: 3 }); ta.value = b.text;
    ta.addEventListener("input", () => { b.text = ta.value; row.querySelector(".xtitle").textContent = ta.value; changed(); });
    const pr = h("select", {}, ...IMPORTANCE.map(([v, t]) => h("option", { value: v }, t)));
    pr.value = String(b.priority ?? 2);
    pr.addEventListener("change", () => { b.priority = Number(pr.value); changed(); });
    const pos = h("select", {}, h("option", { value: "" }, "By relevance"), h("option", { value: "top" }, "Always first"), h("option", { value: "bottom" }, "Always last"));
    pos.value = b.position || "";
    pos.addEventListener("change", () => { b.position = pos.value || undefined; changed(); });
    const status = h("div", { class: "status small" });
    ui.status = status;
    const tagBox = h("div");
    const redrawPills = () => row.querySelector(".pills").replaceWith(pills(b.techs));
    tagBox.append(techChips(b.techs ||= [], () => { redrawPills(); changed(); }));
    setTimeout(updateStatuses, 0);
    return [status, ta,
      h("div", { class: "grid2" }, h("div", {}, lbl("Importance"), pr), h("div", {}, lbl("Position"), pos)),
      sw(b.pinned, "Always show on every resume", (v) => { b.pinned = v; changed(); }),
      lbl("Cloud and technology tags"), tagBox,
      h("div", { class: "row end" },
        h("button", { class: "ghost sm", onclick: () => { b.techs = autoTag(b.text); changed(); renderExpTab(); } }, "Auto-tag from text"),
        h("button", { class: "ghost sm danger", onclick: () => { if (confirm("Delete this point?")) { job.bullets.splice(job.bullets.indexOf(b), 1); changed(); renderExpTab(); } } }, "Delete"))];
  }, "pt");
  ui.row = row;
  return row;
}
function renderExpTab() {
  renderBulkAdd();
  const list = $("#exp-list"); list.innerHTML = "";
  if (!OPEN_JOBS.size && DATA.experience[0]) OPEN_JOBS.add(DATA.experience[0].id);
  DATA.experience.forEach((job, ji) => {
    const count = h("span", { class: "count" }); JOBCOUNT.set(job, count);
    const card = h("details", { class: "card job" }, h("summary", {},
      h("span", { class: "job-h" }, h("span", { class: "card-title" }, job.company || "New job"), h("span", { class: "muted small" }, job.title)), count));
    if (OPEN_JOBS.has(job.id)) card.open = true;
    card.addEventListener("toggle", () => { if (card.open) OPEN_JOBS.add(job.id); else OPEN_JOBS.delete(job.id); });
    const body = h("div", { class: "card-body flush" });
    body.append(expandRow(job, [h("span", { class: "xtitle muted" }, "Job details")], () => [
      h("div", { class: "grid2" }, h("div", {}, lbl("Title"), field(job, "title", "Title")), h("div", {}, lbl("Company"), field(job, "company", "Company")),
        h("div", {}, lbl("Dates"), field(job, "dates", "Dates")), h("div", {}, lbl("Location"), field(job, "location", "Location"))),
      lbl("Points to show on the resume"), field(job, "maxBullets", "Max points", { type: "number", min: 1, max: 10, class: "narrow" }),
      h("div", { class: "row end" }, h("button", { class: "ghost sm danger", onclick: () => { if (confirm(`Delete ${job.company} and all its points?`)) { DATA.experience.splice(ji, 1); changed(); renderExpTab(); } } }, "Delete job"))
    ], "details-row"));
    for (const b of job.bullets) body.append(pointRow(job, b));
    body.append(h("button", { class: "add-link", onclick: () => { const nb = { text: "", techs: [], priority: 2 }; job.bullets.push(nb); OPEN.add(nb); changed(); renderExpTab(); } }, "+ Add a point"));
    card.append(body); list.append(card);
  });
  setTimeout(updateStatuses, 0);
}

/* ---------------- Technologies tab ---------------- */
function renderTechTab() {
  const list = $("#tech-list"); list.innerHTML = "";
  const card = h("section", { class: "card flushcard" });
  DATA.technologies.forEach((t, i) => {
    card.append(expandRow(t, [h("span", { class: "xtitle" }, t.name), h("span", { class: "muted small" }, `${(t.keywords || []).length} keywords`)], () => {
      const kw = h("textarea", { rows: 3 }); kw.value = (t.keywords || []).join(", ");
      kw.addEventListener("input", () => { t.keywords = kw.value.split(",").map((s) => s.trim()).filter(Boolean); saveSoon(); });
      return [lbl("Name"), field(t, "name", "Name"), lbl("Keywords ", h("span", { class: "muted" }, "(comma separated, used for auto-tagging and job matching)")), kw,
        sw(t.product, "Product or cloud (can appear in the summary)", (v) => { t.product = v; changed(); }),
        h("div", { class: "row end" }, h("button", { class: "ghost sm danger", onclick: () => {
          if (!confirm(`Delete ${t.name}? It will be removed from all tags and presets.`)) return;
          DATA.technologies.splice(i, 1);
          for (const x of [...DATA.skills, ...DATA.certifications, ...DATA.experience.flatMap((e) => e.bullets)]) x.techs = (x.techs || []).filter((id) => id !== t.id);
          for (const p of DATA.presets) delete p.weights?.[t.id];
          for (const a of DATA.focusAreas || []) a.techs = a.techs.filter((id) => id !== t.id);
          delete DATA.ui.weights[t.id]; changed(); renderAllEditors();
        } }, "Delete"))];
    }));
  });
  list.append(card);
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
  const pairs = [["name", "Name"], ["title", "Current title"], ["location", "Location"], ["phone", "Phone"], ["email", "Email"], ["careerStart", "Career start (YYYY-MM)"]];
  box.append(h("div", { class: "grid2" }, ...pairs.map(([k, l]) => h("div", {}, lbl(l), field(p, k, l)))));
  const links = h("textarea", { rows: 3 });
  links.value = (p.links || []).map((l) => `${l.label} | ${l.url}`).join("\n");
  links.addEventListener("input", () => { p.links = links.value.split("\n").map((l) => l.split("|").map((s) => s.trim())).filter((x) => x[0]).map(([label, url]) => ({ label, url: url || label })); changed(); });
  const tmpl = h("textarea", { rows: 3 }); tmpl.value = p.summaryTemplate || "";
  tmpl.addEventListener("input", () => { p.summaryTemplate = tmpl.value; saveSoon(); });
  box.append(lbl("Links ", h("span", { class: "muted" }, "(one per line: label | url)")), links,
    lbl("Default summary ", h("span", { class: "muted" }, "(used for custom and job-matched resumes)")), tmpl,
    lbl("Trailhead line"), field(DATA, "trailhead", "Trailhead"));

  const cl = $("#cert-list"); cl.innerHTML = "";
  DATA.certifications.forEach((c, i) => {
    cl.append(expandRow(c, [h("span", { class: "xtitle" }, c.name), h("span", { class: "pill muted-pill" }, c.group)], () => [
      lbl("Name"), field(c, "name", "Certification"), lbl("Group"), field(c, "group", "Group"),
      lbl("Move up when these are in focus"), techChips(c.techs ||= [], changed),
      h("div", { class: "row end" }, h("button", { class: "ghost sm danger", onclick: () => { DATA.certifications.splice(i, 1); changed(); renderProfileTab(); } }, "Delete"))]));
  });
  const el = $("#edu-list"); el.innerHTML = "";
  DATA.education.forEach((e) => el.append(h("div", { class: "grid1" }, lbl("Degree"), field(e, "degree", "Degree"), lbl("School"), field(e, "school", "School"), lbl("Dates"), field(e, "dates", "Dates"))));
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
  $("#wp-search").addEventListener("input", (e) => { WP_SEARCH = e.target.value.trim().toLowerCase(); updateStatuses(); });
  $$("#wp-filter button").forEach((b) => b.addEventListener("click", () => {
    WP_FILTER = b.dataset.f; $$("#wp-filter button").forEach((x) => x.classList.toggle("on", x === b)); updateStatuses();
  }));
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
