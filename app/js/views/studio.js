// The studio: paged preview of both documents, inline editing, review, AI refinements, design and export.
import { state, getApp, saveApp, moveTo, TRASH_DAYS, STATUSES, statusOf, memoryForAi, activeSample } from '../store.js';
import { h, ic, mount, clear, toast, menu, confirmDialog, segmented, switchEl, field, busy, pressable, afterPress, keepFocus } from '../ui.js';
import { renderDoc, markFlags, LAYOUT_SCALE } from '../docs/render.js';
import { assess, sourcesFor, sanitize, textFields } from '../humanizer.js';
import { FACT_KINDS } from '../facts.js';
import { hashText } from '../ai/context.js';
import { country, family, COUNTRIES, PHOTO_TEXT, paper } from '../countries.js';
import { LANGS, docNames, langName } from '../doclang.js';
import { PALETTES, FONTS, DENSITY } from '../palettes.js';
import { exportDocs } from '../docs/export.js';
import { runGeneration, commitMemory } from './generate.js';
import { trashApp } from './applications.js';
import { setInterview, tellFollowUp } from './dates.js';
import { messagesPart } from './messages.js';
import { JOB_TYPES, jobTypeLabel, jobTypeOf } from '../tracker.js';
import { humanize, factCheck, refine, prepareInterview, interviewText, INTERVIEW_CATEGORIES } from '../ai/pipeline.js';
import { readiness, FIX_IN_SETTINGS } from '../ai/client.js';
import { deepGet, deepSet, debounce, shortDate, isoDate, clone } from '../util.js';
import { fs } from '../host.js';
import { tr, locale } from '../i18n.js';

const MM = 96 / 25.4;
/** A date typed on the keyboard passes through the years 0002, 0020 and 0202 on its way to 2027. */
const whole = (input) => !input.value || input.value >= '1900';
const SS = devicePixelRatio >= 1.5 ? 1 : 2;      // supersampling of the preview on low-density screens

export async function mount$(root, params, shell) {
  const app = await getApp(params.id);
  if (!app) { toast(tr('This application could not be opened: its file is missing or damaged.'), { type: 'bad' }); shell.navigate('applications'); return null; }
  if (!app.cv || !app.letter) { shell.navigate('compose', { id: app.id }); return null; }
  app.design = Object.assign({ palette: 'navy', font: 'calibri', density: 'normal', photo: false, signature: true }, app.design || {});

  // target: the document that "Refine" changes while both are on screen; instruction: what was typed there so far;
  // working: the AbortController of the AI work that is running
  const ui = { mode: 'cv', target: 'cv', zoom: 'fit', tab: params.tab || 'review', part: params.part || 'prepare', message: { kind: params.kind || '' }, quality: null, layout: {}, instruction: '', working: null };
  let left = false;
  let deleted = false;
  const save = () => (deleted ? Promise.resolve() : saveApp(app).catch((e) => { toast(e.message, { type: 'bad' }); }));
  const persist = debounce(save, 450);

  // ------------------------------------------------------------------ frame
  const bar = h('div.studio-bar');
  const deskInner = h('div.desk-inner');
  const desk = h('div.desk', deskInner);
  const tabsEl = h('div.tabs');
  const workEl = h('div.workbar.hidden', { role: 'status' });
  const body = h('div.insp-body');
  const inspector = h('div.inspector', tabsEl, workEl, body);
  const frame = h('div.studio', desk, inspector);
  mount(root, bar, frame);

  // ------------------------------------------------------------------ work for the AI
  const free = () => {
    if (ui.working) toast(tr('The AI is still busy with the last request. Wait for it or cancel it first.'), { type: 'info' });
    return !ui.working;
  };

  /**
   * One thing at a time, because every answer changes the same documents. Progress and Cancel show on every tab, and
   * leaving the screen cancels: the application may be changed elsewhere from then on.
   */
  async function work(label, fn) {
    if (!free()) return;
    const ctrl = new AbortController();
    ui.working = ctrl;
    try {
      const ready = await readiness();
      if (!ready.ok) { toast(ready.reason, { type: 'bad', action: { label: tr('Settings'), fn: () => shell.navigate('settings', { tab: 'ai' }) } }); return; }
      if (left) return;
      const status = h('span.grow.ellipsis', label);
      mount(workEl, h('span.spinner'), status, h('button.btn.btn-sm', { onclick: () => ctrl.abort() }, tr('Cancel')));
      workEl.classList.remove('hidden');
      renderInspector();
      await fn({
        signal: ctrl.signal,
        onStatus: (m) => { status.textContent = m === 'thinking' ? tr('The model is thinking') : m; },
        beforeChange: () => { if (editing) write(editing); },       // a line that is being typed right now counts as changed by hand
        onDelta: (t) => { status.textContent = `${label} · ` + tr`${Math.round(t.length / 6)} words`; },
      });
    } catch (e) {
      if (!left && !(e && e.name === 'AbortError')) toast((e && e.message) || String(e), { type: 'bad', action: FIX_IN_SETTINGS.test(e && e.kind) ? { label: tr('Settings'), fn: () => shell.navigate('settings', { tab: 'ai' }) } : null });
    } finally {
      ui.working = null;
      workEl.classList.add('hidden');
      if (!left) renderInspector();
    }
  }

  // ------------------------------------------------------------------ preview
  const sheetW = () => paper(app.country).w * MM;

  function applyZoom() {
    let z = ui.zoom;
    if (z === 'fit') {
      const avail = desk.clientWidth - 40;
      z = ui.mode === 'both' ? (avail - 22) / 2 / sheetW() : avail / sheetW();
      z = Math.min(1.12, Math.max(0.3, z));
    }
    // Pure visual scaling: the page keeps its real layout, so line breaks are identical to the PDF.
    // The page is drawn at twice the preview size and averaged down by the compositor (the "ss" layer),
    // which gives evenly spaced, smooth text on ordinary 100% displays.
    const pg = paper(app.country);
    const w0 = Math.round(pg.w * MM * z);
    const h0 = Math.round(pg.h * MM * z);
    for (const w of deskInner.querySelectorAll('.sheet-wrap')) {
      const ss = w.firstElementChild;
      const s = ss.firstElementChild;
      w.style.width = w0 + 'px';
      w.style.height = h0 + 'px';
      ss.style.width = (w0 * SS) + 'px';
      ss.style.height = (h0 * SS) + 'px';
      ss.style.transform = `scale(${1 / SS})`;
      s.style.transformOrigin = '0 0';
      s.style.transform = `scale(${(w0 * SS) / (pg.w * MM * LAYOUT_SCALE)})`;
    }
    for (const c of deskInner.querySelectorAll('.doc-col .cap')) c.style.width = Math.round(sheetW() * z) + 'px';
    ui.z = z;
  }

  function refresh({ keepScroll = true, inspectorToo = true } = {}) {
    const open = editing && editing === document.activeElement ? { path: editing.dataset.edit, orig: editing.dataset.orig, text: editing.textContent, caret: caretIn(editing) } : null;
    editing = null;
    const top = desk.scrollTop;
    const cv = renderDoc(app, 'cv', { editable: true });
    const letter = renderDoc(app, 'letter', { editable: true });
    ui.layout = { cvPages: cv.count, letterPages: letter.count, cvFitted: cv.fitted, letterFitted: letter.fitted };
    ui.quality = assess(app, sourcesFor(app, memoryForAi(), state.sample, state.apps.filter((a) => a.id !== app.id).map((a) => a.company)), ui.layout);
    for (const p of [...cv.pages, ...letter.pages]) markFlags(p, ui.quality.flags);
    const names = docNames(app);
    const col = (label, res) => h('div.doc-col',
      h('div.cap', h('span.eyebrow', label), h('span.tiny.muted', (res.count > 1 ? tr`${res.count} pages` : tr`${res.count} page`) + (res.fitted ? tr(' · fitted') : ''))),
      res.pages.map((p) => h('div.sheet-wrap', h('div.ss', p))));
    drawing = true;                      // taking away a line that is being edited is not the same as leaving it
    clear(deskInner);
    drawing = false;
    if (ui.mode !== 'letter') deskInner.appendChild(col(names.cv, cv));
    if (ui.mode !== 'cv') deskInner.appendChild(col(names.letter, letter));
    applyZoom();
    if (keepScroll) desk.scrollTop = top;
    if (open) goOn(open);
    if (inspectorToo) renderInspector();
  }

  // inline editing: click any text on the page
  let editing = null;
  let drawing = false;

  /** Where the cursor stands in a line: [from, to] in characters. */
  function caretIn(el) {
    const s = getSelection();
    if (!s.rangeCount || !el.contains(s.anchorNode) || !el.contains(s.focusNode)) return null;
    const at = (node, offset) => { const r = document.createRange(); r.setStart(el, 0); r.setEnd(node, offset); return r.toString().length; };
    return [at(s.anchorNode, s.anchorOffset), at(s.focusNode, s.focusOffset)];
  }

  function startEdit(el) {
    el.contentEditable = 'plaintext-only';
    el.dataset.orig = el.textContent;
    editing = el;
  }

  /** The page was drawn again while a line was being edited: the same line is open again, as far as it was typed. */
  function goOn({ path, orig, text, caret }) {
    const el = deskInner.querySelector(`[data-edit="${path}"]`);
    if (!el || el.textContent !== orig) return;                  // it is gone, or says something else now
    startEdit(el);
    if (text !== orig) el.textContent = text;
    el.focus({ preventScroll: true });
    if (!caret) return;
    const spot = (n) => {
      const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node = null;
      while (nodes.nextNode()) { node = nodes.currentNode; if (n <= node.length) return [node, n]; n -= node.length; }
      return node ? [node, node.length] : [el, 0];
    };
    getSelection().setBaseAndExtent(...spot(caret[0]), ...spot(caret[1]));
  }

  deskInner.addEventListener('mousedown', (e) => {
    const el = e.target.closest('[data-edit]');
    if (!el || el === editing) return;
    startEdit(el);
  });
  deskInner.addEventListener('keydown', (e) => {
    const el = e.target.closest('[data-edit]');
    if (!el) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      const path = el.dataset.edit;
      if (!e.shiftKey && /\.(bullets|details|paragraphs)\.\d+$/.test(path) && el.textContent.trim()) {
        commit(el, { insertAfter: true });
      } else el.blur();
    } else if (e.key === 'Escape') {
      el.textContent = el.dataset.orig || '';
      el.blur();
    }
  });
  deskInner.addEventListener('focusout', (e) => {
    const el = e.target.closest('[data-edit]');
    if (el && el.isContentEditable && !drawing) commit(el, {});
  });
  deskInner.addEventListener('paste', (e) => {
    const el = e.target.closest('[data-edit]');
    if (!el) return;
    e.preventDefault();
    const t = (e.clipboardData.getData('text/plain') || '').replace(/\s+/g, ' ');
    document.execCommand('insertText', false, t);
  });

  /** Puts what a line says now into the documents: true when that changed them. An empty line stays until it is left. */
  function write(el, { leaving = false, insertAfter = false } = {}) {
    const path = el.dataset.edit;
    const text = sanitize(el.textContent.replace(/\s+/g, ' '), { country: app.country, lang: app.language });
    const isItem = /\.(bullets|details|paragraphs|recipient)\.\d+$/.test(path);
    const cut = path.lastIndexOf('.');
    if (!text && isItem && !leaving) return false;
    if (text === (el.dataset.orig || '') && !insertAfter && !(!text && isItem)) return false;
    if (path.endsWith('.period')) {
      const entry = deepGet(app, path.slice(0, -7));
      if (entry) { entry.period = text; entry.start = ''; entry.end = ''; }
    } else if (isItem) {
      const list = deepGet(app, path.slice(0, cut));
      const i = +path.slice(cut + 1);
      if (Array.isArray(list)) {
        if (!text) {
          list.splice(i, 1);
          // the lines below move up, and a click may have opened one of them already
          const next = editing && editing !== el ? editing.dataset.edit : '';
          const n = next.slice(0, cut) === path.slice(0, cut) ? /^\.(\d+)$/.exec(next.slice(cut)) : null;
          if (n && +n[1] > i) editing.dataset.edit = `${path.slice(0, cut)}.${n[1] - 1}`;
        } else {
          list[i] = text;
          if (insertAfter) list.splice(i + 1, 0, '');
        }
      }
    } else {
      deepSet(app, path, text);
    }
    el.dataset.orig = text;
    persist();
    return true;
  }

  const redraw = () => { if (!left) refresh(); };

  function commit(el, { insertAfter = false } = {}) {
    if (!el.isConnected) return;
    el.contentEditable = 'false';
    if (editing === el) editing = null;                // the click that ends this edit may have opened another line
    if (!write(el, { leaving: true, insertAfter })) return;
    if (!insertAfter) { afterPress(redraw); return; }
    refresh();
    const path = el.dataset.edit;
    const cut = path.lastIndexOf('.');
    const n = deskInner.querySelector(`[data-edit="${path.slice(0, cut)}.${+path.slice(cut + 1) + 1}"]`);
    if (n) { startEdit(n); n.focus(); }
  }

  function reveal(flag) {
    let el = flag.path ? deskInner.querySelector(`[data-edit="${flag.path}"]`) : null;
    if (!el && flag.altPath) el = deskInner.querySelector(`[data-edit="${flag.altPath}"]`);
    if (!el) {
      const want = flag.path && flag.path.startsWith('letter') ? 'letter' : 'cv';
      if (ui.mode !== want && ui.mode !== 'both') { ui.mode = ui.target = want; renderBar(); refresh({ keepScroll: false }); return reveal(flag); }
      // some passages, such as the languages, stand together in one line of their own
      el = [...deskInner.querySelectorAll('.sheet-wrap *')].filter((x) => flag.match && x.textContent.includes(flag.match)).pop();
      if (!el) return;
    }
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.remove('pulse');
    void el.offsetWidth;
    el.classList.add('pulse');
  }

  // ------------------------------------------------------------------ top bar
  function renderBar() {
    const ct = country(app.country);
    const st = statusOf(app.status);
    const statusBtn = h('button.status-pill', { title: tr('Change status') }, h('span.dot' + (st.dot ? '.' + st.dot : '')), st.label, ic('chevronDown', 12));
    statusBtn.addEventListener('click', () => menu(statusBtn, STATUSES.map((s) => ({
      label: s.label, icon: s.id === app.status ? 'check' : 'dots', onclick: () => setStatus(s.id),
    }))));

    const dl = h('button.btn.btn-accent', ic('download', 16), tr('Download'), ic('chevronDown', 14));
    dl.addEventListener('click', () => menu(dl, [
      { heading: 'PDF' },
      { label: tr('CV and cover letter (2 files)'), icon: 'download', hint: 'PDF', onclick: () => doExport('both', 'pdf') },
      { label: tr('CV only'), icon: 'fileText', hint: 'PDF', onclick: () => doExport('cv', 'pdf') },
      { label: tr('Cover letter only'), icon: 'mail', hint: 'PDF', onclick: () => doExport('letter', 'pdf') },
      { label: tr('One combined file (letter + CV)'), icon: 'layers', hint: 'PDF', onclick: () => doExport('combined', 'pdf') },
      { separator: true },
      { heading: 'Word' },
      { label: tr('CV and cover letter (2 files)'), icon: 'download', hint: 'DOCX', onclick: () => doExport('both', 'docx') },
      { label: tr('CV only'), icon: 'fileText', hint: 'DOCX', onclick: () => doExport('cv', 'docx') },
      { label: tr('Cover letter only'), icon: 'mail', hint: 'DOCX', onclick: () => doExport('letter', 'docx') },
    ], { align: 'right', width: 300 }));

    const more = h('button.btn.btn-icon.btn-ghost', { title: tr('More') }, ic('more', 18));
    more.addEventListener('click', () => menu(more, [
      { label: tr('Write both documents again'), icon: 'refresh', onclick: regenerate },
      { label: tr('Change answers and design'), icon: 'edit', onclick: () => shell.navigate('compose', { id: app.id }) },
      { separator: true },
      { label: tr('Delete this application'), icon: 'trash', danger: true, onclick: del },
    ], { align: 'right' }));

    mount(bar,
      h('button.btn.btn-icon.btn-ghost', { title: tr('All applications'), onclick: () => shell.navigate('applications') }, ic('arrowLeft', 18)),
      h('div.ttl.grow',
        h('div.a', app.title || tr('Application')),
        h('div.b', h('span.ellipsis', app.company || ''), h('span.code-badge', ct.code === 'XX' ? 'INT' : ct.code), h('span', app.language === 'other' ? app.languageName : tr(langName(app.language))))),
      statusBtn,
      segmented([{ value: 'cv', label: tr('CV') }, { value: 'letter', label: tr('Letter') }, { value: 'both', label: tr('Both'), icon: 'columns' }], ui.mode, (v) => { ui.mode = v; if (v !== 'both') ui.target = v; refresh({ keepScroll: false }); }),
      h('div.seg',
        h('button', { title: tr('Zoom out'), onclick: () => { ui.zoom = Math.max(0.3, (ui.z || 1) - 0.1); applyZoom(); } }, ic('zoomOut', 14)),
        h('button' + (ui.zoom === 'fit' ? '.on' : ''), { title: tr('Fit width'), onclick: () => { ui.zoom = 'fit'; applyZoom(); renderBar(); } }, tr('Fit')),
        h('button', { title: tr('Zoom in'), onclick: () => { ui.zoom = Math.min(1.6, (ui.z || 1) + 0.1); applyZoom(); } }, ic('zoomIn', 14))),
      dl, more);
  }

  function setStatus(id) {
    moveTo(app, id);
    save();
    renderBar();
    renderInspector();
    if (id === 'applied') tellFollowUp(app, () => { ui.tab = 'job'; renderInspector(); });
    if (id === 'interview' && !app.interview) {
      toast(tr('An interview coming up? JobMech can prepare you for it.'), { type: 'info', ms: 9000, action: { label: tr('Prepare'), fn: () => { ui.tab = 'interview'; ui.part = 'prepare'; renderInspector(); } } });
    }
  }

  async function doExport(kind, format) {
    if (editing) editing.blur();
    try {
      const r = await exportDocs(app, { kind, format });
      if (!r) return;
      const first = r.files[0];
      toast(r.files.length > 1 ? tr`Saved ${r.files.length} files to ${r.dirName}` : tr`Saved ${first.name}`, {
        action: { label: tr('Show in folder'), fn: () => fs.reveal(first.path).catch(() => {}) }, ms: 7000,
      });
      renderInspector();
    } catch (e) {
      toast(e.message || String(e), { type: 'bad' });
    }
  }

  async function regenerate() {
    if (!free()) return;
    const ready = await readiness();
    if (!ready.ok) { toast(ready.reason + tr(' Open Settings.'), { type: 'bad', action: { label: tr('Settings'), fn: () => shell.navigate('settings', { tab: 'ai' }) } }); return; }
    const ok = await confirmDialog(tr('Write both documents again?'), tr('The AI will write a new CV and cover letter from your memory and answers. Your manual edits to the current version will be replaced. The current version stays in History.'), { ok: tr('Write again') });
    if (!ok) return;
    if (await runGeneration(app)) { toast(tr('Both documents were rewritten.')); refresh({ keepScroll: false }); renderBar(); }
  }

  async function del() {
    const ok = await confirmDialog(tr('Delete this application?'), tr`"${app.title}" and its documents go to the trash and can be brought back for ${TRASH_DAYS} days. Files you already saved elsewhere stay where they are.`, { ok: tr('Delete'), danger: true });
    if (!ok) return;
    deleted = true;                                  // nothing that still waits to be saved may bring it back
    persist.cancel();
    if (ui.working) ui.working.abort();
    try { await trashApp(app.id, app.title, () => { shell.navigate('studio', { id: app.id }); }); } catch (e) { deleted = false; toast(e.message, { type: 'bad' }); return; }
    shell.navigate('applications');
  }

  // ------------------------------------------------------------------ inspector
  let shown = '';
  function renderInspector() {
    const now = ui.tab + (ui.tab === 'interview' ? ui.part : '');
    const top = now === shown ? body.scrollTop : 0;
    shown = now;
    keepFocus(body, drawInspector);
    body.scrollTop = top;
  }

  function drawInspector() {
    const q = ui.quality || { checks: [], flags: [], coverage: [], stats: {} };
    const todo = q.flags.length;
    const tab = (id, label, n) => h('button' + (ui.tab === id ? '.on' : ''), { onclick: () => { ui.tab = id; renderInspector(); } }, label, n ? h('span.n.warn', String(n)) : null);
    mount(tabsEl, tab('review', tr('Review'), todo), tab('refine', tr('Refine')), tab('design', tr('Design')), tab('job', tr('Job')), tab('interview', tr('Interview')));
    clear(body);
    if (ui.tab === 'review') reviewTab(q);
    else if (ui.tab === 'refine') refineTab();
    else if (ui.tab === 'design') designTab();
    else if (ui.tab === 'interview') talkTab();
    else jobTab();
  }

  // Everything between the application and the decision: getting ready for the interview, and the messages around it.
  function talkTab() {
    body.appendChild(h('div', segmented([{ value: 'prepare', label: tr('Preparation') }, { value: 'messages', label: tr('Messages') }], ui.part, (v) => { ui.part = v; renderInspector(); })));
    if (ui.part === 'messages') messagesPart(body, app, ui, { work, save, persist, left: () => left, renderInspector });
    else interviewTab();
  }

  // Once there is an interview: the questions to expect, each with the candidate's own material to answer it.
  function interviewTab() {
    const prep = app.interview;
    const chosen = ui.prepLanguage || (prep ? prep.language : app.language);
    const langSel = h('select.select.select-sm', [...LANGS.map((l) => h('option', { value: l.code, selected: l.code === chosen }, tr(l.name))),
      app.language === 'other' ? h('option', { value: 'other', selected: chosen === 'other' }, app.languageName || tr('Other')) : null]);
    langSel.addEventListener('change', () => { ui.prepLanguage = langSel.value; });
    const go = h('button.btn' + (prep ? '' : '.btn-primary'), { disabled: !!ui.working }, ic(prep ? 'refresh' : 'sparkles', 15), prep ? tr('Prepare again') : tr('Prepare me for the interview'));
    go.addEventListener('click', () => work(tr('Preparing the interview'), async (hooks) => {
      await prepareInterview(app, langSel.value, hooks);
      if (left) return;                                 // an answer in the very moment the screen was left
      await saveApp(app);
      toast(tr('Your interview preparation is ready.'));
    }));

    if (!prep) {
      body.appendChild(h('div.col.gap-12',
        h('div.h3', tr('Invited to an interview?')),
        h('div.small.soft', { style: { lineHeight: '1.5' } }, tr('JobMech predicts the questions this employer is likely to ask and shows which of your real experiences answer each one. Where your material has no answer yet, it says so, so you can think it through beforehand. Nothing is invented.')),
        field(tr('Language of the preparation'), langSel, tr('Usually the language the interview will be held in.')),
        h('div.row', go)));
      return;
    }

    const notes = (items) => h('ul.prep-list', items.map((t) => h('li', t)));
    const copy = h('button.btn.btn-sm', ic('fileText', 14), tr('Copy all'));
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(interviewText(app)); toast(tr('Copied. Paste it into your notes or a document.')); }
      catch { toast(tr('Copying was not possible. Select the text here instead.'), { type: 'bad' }); }
    });
    body.appendChild(h('div.row.between', h('span.tiny.muted', tr`Prepared ${shortDate(prep.generatedAt)} · ${prep.language === 'other' ? (app.languageName || tr('Other')) : tr(langName(prep.language))}`), copy));
    if (prep.pitch.length) body.appendChild(h('div', h('div.eyebrow.mb-8', tr('Tell me about yourself')), h('div.prep-q', notes(prep.pitch))));
    body.appendChild(h('div', h('div.row.between.mb-8', h('span.eyebrow', tr('Likely questions')), h('span.tiny.muted', tr`${prep.questions.length} questions`)),
      h('div.col.gap-8', prep.questions.map((q, i) => h('div.prep-q' + (q.category === 'gap' ? '.gap' : ''),
        h('div.row.between', h('span.num', 'Q' + (i + 1)), h('span.chip' + (q.category === 'gap' ? '.chip-warn' : ''), INTERVIEW_CATEGORIES[q.category] || tr('Question'))),
        h('div.t.selectable', q.question),
        q.why ? h('div.w', q.why) : null,
        q.points.length ? notes(q.points) : null)))));
    if (prep.ask.length) body.appendChild(h('div', h('div.eyebrow.mb-8', tr('Questions you can ask')), h('div.prep-q', notes(prep.ask))));
    if (prep.watch.length) body.appendChild(h('div', h('div.eyebrow.mb-8', tr('Keep in mind')), h('div.prep-q', notes(prep.watch))));
    body.appendChild(h('div.col.gap-8',
      h('div.tiny.muted', tr('The notes come from your own material. They are prompts to speak from, not answers to learn by heart.')),
      h('div.row', h('div', { style: { width: '150px' } }, langSel), go)));
  }

  function reviewTab(q) {
    if (app.legacy) {
      body.appendChild(h('div.notice.info', ic('info', 16), h('div', h('b', tr('Made with JobMech 1. ')), tr('It is shown in the new layout, but the text is the old one. Write it again to get the new country-specific writing and fact check.'),
        h('div.mt-8', h('button.btn.btn-sm.btn-primary', { onclick: regenerate }, ic('refresh', 14), tr('Write again'))))));
    }
    const icon = { ok: 'check', warn: 'alert', bad: 'x' };
    body.appendChild(h('div.col.gap-12', q.checks.map((c) => h('div.qrow.' + c.level, h('div.st', ic(icon[c.level], 11)), h('div', h('div', { style: { fontWeight: 600 } }, c.title), h('div.d', c.detail))))));

    if (q.flags.length) {
      const facts = (f) => FACT_KINDS.test(f.kind);
      const flags = [...q.flags.filter(facts), ...q.flags.filter((f) => !facts(f))];
      const right = (f) => {
        const b = h('button.linklike', tr('This is true'));
        b.addEventListener('click', async (e) => {
          e.stopPropagation();
          app.accepted = [...new Set([...(app.accepted || []), f.key])];
          await saveApp(app);
          if (!left) refresh();
        });
        return b;
      };
      body.appendChild(h('div', h('div.eyebrow.mb-8', tr('Check these before sending')),
        h('div.col', flags.slice(0, 14).map((f) => pressable(h('div.issue', { onclick: () => reveal(f) }, h('div.w', f.message),
          f.why ? h('div.x', f.why) : null, f.line ? h('div.x', tr`Your material says: "${f.line}"`) : null,
          h('div.x.row.between', h('span', f.path && f.path.startsWith('letter') ? tr('In the cover letter. Click to show.') : tr('In the CV. Click to show.')), facts(f) ? h('span.row.gap-8', f.cut ? h('button.linklike', { onclick: (e) => { e.stopPropagation(); takeOut(f); } }, tr('Take it out')) : null, right(f)) : null)))),
        flags.length > 14 ? h('div.tiny.muted.mt-8', tr`${flags.length - 14} more appear once these are settled.`) : null)));
    }

    const fixed = (app.checked && app.checked.fixed) || [];
    if (fixed.length) {
      body.appendChild(h('div', h('div.eyebrow.mb-8', tr('What the fact check corrected')),
        h('div.col.gap-8', fixed.map((f) => h('div.fixed',
          h('div.was', f.before), h('div.now', f.after || tr('(removed)')), f.why ? h('div.x', f.why) : null,
          h('button.linklike', { onclick: () => putBack(f) }, tr('It was right, put it back')))))));
    }

    if ((app.editNotes || []).length) {
      body.appendChild(h('div', h('div.eyebrow.mb-8', tr('What the editor changed')),
        h('div.col.gap-4', app.editNotes.map((n) => h('div.small.soft', { style: { lineHeight: '1.45' } }, '· ' + n)))));
    }

    if (q.coverage.length) {
      body.appendChild(h('div', h('div.row.between.mb-8', h('span.eyebrow', tr('Posting keywords')), h('span.tiny.muted', tr`${q.stats.keywordHits} of ${q.stats.keywordTotal} used`)),
        h('div.kw', q.coverage.map((c) => h('span.' + (c.hit ? 'hit' : 'miss'), { title: c.hit ? tr('Appears in your documents') : tr('Not used. Only add it if it is true for you.') }, c.k))),
        h('div.tiny.muted.mt-8', tr('Dashed keywords are not in your documents. That is fine when you do not have that skill.'))));
    }

    const hum = h('button.btn.btn-sm', { disabled: !!ui.working }, ic('wand', 14), tr('Humanize again'));
    hum.addEventListener('click', () => work(tr('Editing'), async (hooks) => {
      const before = { cv: clone(app.cv), letter: clone(app.letter) };
      const n = await humanize(app, hooks);
      if (left) return;
      if (n) remember(tr('Before humanizing'), before);
      await saveApp(app);
      toast(n ? (n > 1 ? tr`The editor changed ${n} passages.` : tr`The editor changed ${n} passage.`) : tr('The editor found nothing to change.'));
      if (!left) refresh();
    }));

    const { state: how } = q.facts;
    const chk = h('button.btn.btn-sm' + (how === 'done' ? '' : '.btn-primary'), { disabled: !!ui.working }, ic('check', 14), how === 'none' ? tr('Check the facts') : tr('Check the facts again'));
    chk.addEventListener('click', () => work(tr('Checking the facts'), async (hooks) => {
      const before = { cv: clone(app.cv), letter: clone(app.letter) };
      const old = ((app.checked && app.checked.fixed) || []).length;
      const c = await factCheck(app, hooks);
      if (left || !c) return;
      const n = Math.max(0, c.fixed.length - old);
      if (n) remember(tr('Before the fact check'), before);
      await saveApp(app);
      toast(n > 1 ? tr`${n} sentences went too far and were corrected.` : n ? tr`${n} sentence went too far and was corrected.` : c.problems.length ? tr('Some passages need your decision. They are listed in the Review tab.') : tr('Nothing goes beyond what you told JobMech.'));
      if (!left) refresh();
    }));

    const mem = h('div.card.card-pad');
    const pend = app.pending || {};
    const hasNew = (pend.facts || []).length || (pend.gaps || []).length || (app.answers || []).some((a) => a.state !== 'skipped' && (a.a || a.state === 'none'));
    if (app.memorySaved) mount(mem, h('div.row', h('span.dot.ok'), h('span.small', tr('Your answers for this job are saved in memory.'))));
    else if (hasNew) {
      const b = h('button.btn.btn-sm', ic('save', 14), tr('Save to memory'));
      b.addEventListener('click', async () => {
        busy(b, true);
        let r = null;
        try { r = await commitMemory(app); } catch (e) { toast(tr('Could not save to memory: ') + e.message, { type: 'bad' }); busy(b, false); return; }
        toast(tr`Saved to memory: ${[r.facts === 1 ? tr`${r.facts} fact` : tr`${r.facts} facts`, !r.gaps ? '' : r.gaps === 1 ? tr`${r.gaps} gap` : tr`${r.gaps} gaps`].filter(Boolean).join(', ')}.`);
        renderInspector();
      });
      mount(mem, h('div.small.soft.mb-8', tr('What you answered for this job is not in memory yet.')), b);
    } else mount(mem, h('div.small.muted', tr('Nothing new to save to memory for this job.')));

    const toStyle = (label) => h('button.linklike', { onclick: () => shell.navigate('memory', { tab: 'style' }) }, label);
    body.appendChild(h('div.col.gap-4', h('div.row.wrap', chk, hum),
      h('div.tiny.muted', activeSample() ? [tr('Follows '), toStyle(tr('your writing sample')), '.'] : [tr('Want it to sound more like you? '), toStyle(tr('Add a text you wrote')), '.'])));
    body.appendChild(mem);
    const by = app.writtenBy || {};
    const names = [...new Set(Object.values(by))].filter((x) => x && x !== 'mock-writer');
    if (names.length === 1) body.appendChild(h('div.tiny.muted', tr`Written by ${names[0]}.`));
    else if (names.length) body.appendChild(h('div.tiny.muted', [['cv', tr('CV')], ['letter', tr('Cover letter')], ['edit', tr('Editing')], ['check', tr('Fact check')]].filter(([k]) => by[k]).map(([k, label]) => `${label}: ${by[k]}`).join(' · ')));
  }

  const remember = (label, docs) => { app.history = [{ at: new Date().toISOString(), label, ...docs }, ...(app.history || [])].slice(0, 8); };

  // The user knows better than the check: the sentence returns, and it is not questioned again.
  async function putBack(f) {
    if (!free()) return;
    if (!f.after) {                                            // a whole list entry was taken out
      const i = f.path.lastIndexOf('.');
      const list = deepGet(app, f.path.slice(0, i));
      if (!Array.isArray(list)) { toast(tr('This passage has changed since. Nothing was put back.')); return; }
      list.splice(+f.path.slice(i + 1), 0, f.before);
      settled(f, f.before);
      return;
    }
    const at = Object.entries(textFields(app)).find(([path, text]) => path === f.path && text.includes(f.after)) || Object.entries(textFields(app)).find(([, text]) => text.includes(f.after));
    if (!at) { toast(tr('This passage has changed since. Nothing was put back.')); return; }
    const text = at[1].replace(f.after, () => f.before);
    deepSet(app, at[0], text);
    settled(f, text);
  }

  async function settled(f, text) {
    app.checked.fixed = app.checked.fixed.filter((x) => x !== f);
    app.checked.seen = [...app.checked.seen, hashText(text)];
    await saveApp(app);
    if (!left) refresh();
  }

  /** Takes out a sentence that the check found nothing true in. */
  async function takeOut(f) {
    if (!free()) return;
    const before = clone({ cv: app.cv, letter: app.letter });
    const text = String(deepGet(app, f.path) || '').replace(f.cut, '').replace(/ {2,}/g, ' ').trim();
    const i = f.path.lastIndexOf('.');
    const list = deepGet(app, f.path.slice(0, i));
    if (!text && Array.isArray(list)) list.splice(+f.path.slice(i + 1), 1);
    else deepSet(app, f.path, text);
    remember(tr('Before the fact check'), before);
    if (text) app.checked.seen = [...app.checked.seen, hashText(text)];
    await saveApp(app);
    if (!left) refresh();
  }

  function refineTab() {
    const target = ui.mode === 'both' ? ui.target : ui.mode;
    const ta = h('textarea.textarea', { rows: 4, placeholder: tr('Tell the AI what to change. For example: shorten the letter to three paragraphs, or put the Power BI work first.') });
    ta.value = ui.instruction;
    ta.addEventListener('input', () => { ui.instruction = ta.value; });
    const go = h('button.btn.btn-primary', { disabled: !!ui.working }, ic('sparkles', 15), tr('Apply change'));
    const run = (text) => {
      const instruction = (text || ta.value).trim();
      if (!instruction) { ta.focus(); return; }
      work(tr('Rewriting'), async (hooks) => {
        const { note, warning } = await refine(app, target, instruction, hooks);
        if (left) return;
        await saveApp(app);
        toast(note || tr('Change applied.'));
        if (warning) toast(warning, { type: 'bad' });
        if (!text) ui.instruction = '';
        if (left) return;
        if (ui.mode !== 'both') ui.mode = target;
        renderBar();
        refresh();
      });
    };
    go.addEventListener('click', () => run());
    const quick = target === 'letter'
      ? [tr('Make it shorter'), tr('More formal'), tr('More direct'), tr('Stronger opening'), tr('Mention my availability')]
      : [tr('Tighten the bullets'), tr('Shorten to one page'), tr('Put the most relevant job first'), tr('Make the profile more concrete')];
    const seg = segmented([{ value: 'cv', label: tr('CV') }, { value: 'letter', label: tr('Cover letter') }], target, (v) => { ui.target = v; if (ui.mode !== 'both') ui.mode = v; renderBar(); refresh({ keepScroll: false }); });
    body.appendChild(h('div.col.gap-12',
      h('div.row.between', h('span.eyebrow', tr('Change with AI')), seg),
      ta,
      h('div.quick', quick.map((qk) => h('button', { disabled: !!ui.working, onclick: () => run(qk) }, qk))),
      h('div.row', go),
      h('div.tiny.muted', tr('The AI keeps to your material: it will not add experience you do not have. You can also click any text on the page and type.'))));

    const hist = app.history || [];
    if (hist.length) {
      body.appendChild(h('div', h('div.eyebrow.mb-8', tr('History')),
        h('div.col', hist.map((v, i) => pressable(h('div.issue', {
          onclick: async () => {
            if (!free()) return;
            const ok = await confirmDialog(tr('Restore this version?'), tr`Both documents go back to the state "${v.label}" (${shortDate(v.at)}). The current version is kept in History.`, { ok: tr('Restore') });
            if (!ok) return;
            const cur = { at: new Date().toISOString(), label: tr('Before restoring'), cv: clone(app.cv), letter: clone(app.letter) };
            if (v.cv) app.cv = clone(v.cv);
            if (v.letter) app.letter = clone(v.letter);
            app.history.splice(i, 1);
            app.history.unshift(cur);
            await save();
            refresh();
            toast(tr('Version restored.'));
          },
        }, h('div.w', v.label), h('div.x', new Date(v.at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }))))))));
    }
  }

  function designTab() {
    const ct = country(app.country);
    const d = app.design;
    const set = (k, v) => { d[k] = v; save(); refresh(); };

    const pal = h('div.swatches', PALETTES.map((p) => h('button.swatch' + (d.palette === p.id ? '.on' : ''), { onclick: () => set('palette', p.id), title: p.name },
      h('div.bars', h('i', { style: { background: p.primary } }), h('i', { style: { background: p.secondary } }), h('i', { style: { background: p.tint } })),
      h('div.nm', p.name))));
    const fnt = h('div.fontpick', FONTS.map((f) => h('button.fontopt' + (d.font === f.id ? '.on' : ''), { onclick: () => set('font', f.id) },
      h('div.s', { style: { fontFamily: f.headCss || f.css } }, 'Ag ', h('span', { style: { fontFamily: f.css, fontSize: '13px' } }, f.name)),
      h('div.n', f.note))));

    const photoNote = !state.photo ? tr('Add a portrait in Memory to use it here.') : tr(PHOTO_TEXT[ct.photo]) + (ct.photo === 'omit' && d.photo ? tr('. Recruiters there may discard CVs with photos.') : '.');
    const photoSw = switchEl(d.photo && !!state.photo, (v) => set('photo', v), tr('Photo on the CV'));
    if (!state.photo) photoSw.querySelector('input').disabled = true;

    const countrySel = h('select.select', COUNTRIES.map((x) => h('option', { value: x.code, selected: x.code === app.country }, tr(x.name))));
    countrySel.addEventListener('change', () => {
      app.country = countrySel.value;
      const nc = country(app.country);
      d.photo = !!state.photo && nc.photo === 'expected';
      save(); renderBar(); refresh({ keepScroll: false });
    });
    const langSel = h('select.select', [...LANGS.map((l) => h('option', { value: l.code, selected: l.code === app.language }, tr(l.name))),
      app.language === 'other' ? h('option', { value: 'other', selected: true }, app.languageName || tr('Other')) : null]);
    langSel.addEventListener('change', () => {
      app.language = langSel.value;
      save(); renderBar(); refresh();
      toast(tr('Headings switched. To translate the text itself, write the documents again.'), { type: 'info', action: { label: tr('Write again'), fn: regenerate } });
    });
    const dateIn = h('input.input', { type: 'date', value: app.letterDate || isoDate() });
    dateIn.addEventListener('change', () => { if (!whole(dateIn)) return; app.letterDate = dateIn.value || isoDate(); save(); refresh({ inspectorToo: false }); });

    body.appendChild(h('div.col.gap-16',
      h('div', h('div.eyebrow.mb-8', tr('Format')),
        h('div.card.card-pad',
          h('div.row.between.mb-8', h('span.h3', tr(family(app.country).label)), h('span.chip', tr(paper(app.country).label))),
          ct.rules.map((r) => h('div.std', ic('check', 14), h('span', tr(r)))),
          h('div.grid-2.mt-12', field(tr('Job country'), countrySel), field(tr('Document language'), langSel)))),
      h('div', h('div.eyebrow.mb-8', tr('Colour')), pal),
      h('div', h('div.eyebrow.mb-8', tr('Font')), fnt),
      h('div', h('div.eyebrow.mb-8', tr('Spacing')),
        segmented(DENSITY.map((x) => ({ value: x.id, label: x.label })), d.density || 'normal', (v) => set('density', v))),
      h('div.col.gap-12',
        h('div', photoSw, h('div.tiny.muted.mt-4', photoNote)),
        ct.signature ? switchEl(d.signature !== false, (v) => set('signature', v), tr('Place, date and name at the end of the CV')) : null,
        field(tr('Date on the documents'), dateIn))));
  }

  const redrawBar = () => { if (!left) renderBar(); };
  const redrawJob = () => { if (!left) { renderBar(); renderInspector(); } };

  function jobTab() {
    const an = (app.job && app.job.analysis) || null;
    const statusSel = h('select.select', STATUSES.map((s) => h('option', { value: s.id, selected: s.id === app.status }, s.label)));
    statusSel.addEventListener('change', () => setStatus(statusSel.value));
    const applied = h('input.input', { type: 'date', value: app.appliedAt || '' });
    applied.addEventListener('change', () => { if (!whole(applied)) return; app.appliedAt = applied.value; for (const t of app.trail || []) if (t.status === 'applied') t.at = applied.value; persist(); });
    const news = h('input.input', { type: 'date', value: app.followUpAt || '' });
    news.addEventListener('change', () => { if (!whole(news)) return; app.followUpAt = news.value; persist(); });
    const talk = h('input.input', { type: 'datetime-local', value: app.interviewAt || '' });
    talk.addEventListener('change', () => { if (!whole(talk)) return; const was = app.status; setInterview(app, talk.value); save(); if (app.status !== was) afterPress(redrawJob); });
    const guess = jobTypeOf({ ...app, jobType: '', contract: an && an.job ? an.job.contract : '' });
    const typeSel = h('select.select', h('option', { value: '', selected: !app.jobType }, guess ? tr`${jobTypeLabel(guess)} (from the posting)` : jobTypeLabel('')), JOB_TYPES.map((t) => h('option', { value: t.id, selected: t.id === app.jobType }, t.label)));
    typeSel.addEventListener('change', () => { app.jobType = typeSel.value; save(); });
    const url = h('input.input', { type: 'url', placeholder: 'https://', value: app.url || '' });
    url.addEventListener('input', () => { app.url = url.value.trim(); persist(); });
    const notes = h('textarea.textarea', { rows: 3, placeholder: tr('Contact names, what was talked about, salary range...') });
    notes.value = app.notes || '';
    notes.addEventListener('input', () => { app.notes = notes.value; persist(); });
    const titleIn = h('input.input', { value: app.title || '' });
    titleIn.addEventListener('change', () => { app.title = titleIn.value.trim() || app.title; save(); afterPress(redrawBar); });
    const compIn = h('input.input', { value: app.company || '' });
    compIn.addEventListener('change', () => { app.company = compIn.value.trim(); save(); afterPress(redrawBar); });

    body.appendChild(h('div.col.gap-12',
      h('div.grid-2', field(tr('Status'), statusSel), field(tr('Applied on'), applied)),
      field(tr('Interview'), talk),
      h('div.row', { style: { alignItems: 'flex-end' } }, h('div.grow', field(tr('Ask for news on'), news)), h('button.btn.btn-sm', { onclick: () => { ui.tab = 'interview'; ui.part = 'messages'; renderInspector(); } }, ic('mail', 14), tr('Write a message'))),
      field(tr('Job title'), titleIn), field(tr('Company'), compIn), field(tr('Kind of job'), typeSel),
      field(tr('Link to the posting'), url), field(tr('Notes'), notes)));

    const files = (app.exports || []).slice(0, 6);
    if (files.length) {
      body.appendChild(h('div', h('div.eyebrow.mb-8', tr('Saved files')),
        h('div.col', files.map((f) => pressable(h('div.issue', { onclick: () => fs.reveal(f.path).catch((e) => toast(e.message, { type: 'bad' })) },
          h('div.w.ellipsis', f.name), h('div.x.ellipsis', `${shortDate(f.at)} · ${f.dir}`)))))));
    }

    if (an && an.requirements && an.requirements.length) {
      const icon = { met: 'check', partial: 'minus', missing: 'x' };
      body.appendChild(h('div', h('div.eyebrow.mb-8', tr('What the job asks for')),
        h('div.card', { style: { padding: '2px 12px' } }, an.requirements.map((r) => h('div.req.' + r.status, h('div.st', ic(icon[r.status], 11)),
          h('div', h('span', r.text), r.importance === 'nice' ? h('span.tag', tr('nice to have')) : null, r.evidence ? h('div.ev', r.evidence) : null))))));
    }
    const qa = (app.answers || []).filter((a) => a.state !== 'skipped');
    if (qa.length) {
      body.appendChild(h('div', h('div.eyebrow.mb-8', tr('Your answers')),
        h('div.col.gap-12', qa.map((a) => h('div.small', h('div.muted', a.q), h('div.mt-4', a.state === 'none' ? tr('I don\'t have this.') : a.a))))));
    }
    if (app.job && app.job.text) {
      body.appendChild(h('div', h('div.eyebrow.mb-8', tr('Job posting')), h('div.pre.selectable', app.job.text)));
    }
  }

  // ------------------------------------------------------------------ go
  const onResize = debounce(() => { if (ui.zoom === 'fit') applyZoom(); }, 120);
  window.addEventListener('resize', onResize);
  renderBar();
  refresh({ keepScroll: false });
  if (state.settings.memory.autoSave !== false && !app.memorySaved && app.pending && ((app.pending.facts || []).length || (app.pending.gaps || []).length) && params.fresh) {
    commitMemory(app).then(() => renderInspector()).catch(() => {});
  }
  window.__studio = { app, refresh, ui };

  return async () => {
    left = true;
    if (ui.working) ui.working.abort();
    window.removeEventListener('resize', onResize);
    onResize.cancel();
    if (editing) editing.blur();
    delete window.__studio;
    await persist.flush();
  };
}

export { mount$ as mount };
