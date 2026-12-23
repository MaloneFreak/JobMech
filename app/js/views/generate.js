// Runs the writing pipeline behind a progress dialog, and stores what the candidate told us in memory.
import { h, ic, mount, clear, openOverlay } from '../ui.js';
import { generateDocuments, finishedParts } from '../ai/pipeline.js';
import { FIX_IN_SETTINGS } from '../ai/client.js';
import { navigate } from '../main.js';
import { state, saveApp, addFacts, addGaps, saveMemory, activeSample } from '../store.js';
import { isoDate } from '../util.js';
import { country } from '../countries.js';
import { langName } from '../doclang.js';
import { tr, inline } from '../i18n.js';

const readable = (t) => String(t || '').replace(/\\n/g, ' ').replace(/\\"/g, '”').replace(/["{}\[\]]/g, ' ').replace(/\s+:/g, ':').replace(/\s{2,}/g, ' ').slice(-420);

/**
 * Shows the progress dialog and writes the documents into `app`.
 * Resolves true when the documents are ready (already saved), false when cancelled or closed after an error. What an
 * earlier attempt had finished is used again; the button "Write everything again" starts from nothing.
 */
export function runGeneration(app) {
  return new Promise((resolve) => {
    const ct = country(app.country);
    const lang = app.language === 'other' ? app.languageName : langName(app.language);
    const steps = [
      { id: 'cv', label: tr('Writing your CV'), sub: tr`${tr(ct.name)} format, in ${inline(tr(lang))}` },
      { id: 'letter', label: tr('Writing your cover letter'), sub: tr('Matched to the posting, one page') },
      { id: 'edit', label: tr('Editing'), sub: activeSample() ? tr('Closer to your own writing style') : tr('Plain wording, no stock phrases') },
      { id: 'check', label: tr('Checking the facts'), sub: tr('Every claim is compared with your material') },
    ];
    const rows = {};
    const list = h('div.gen-steps');
    for (const s of steps) {
      const icEl = h('div.ic');
      const tm = h('div.tm');
      const sub = h('div.sub', s.sub);
      const row = h('div.gs', icEl, h('div', h('div.lbl', s.label), sub), tm);
      rows[s.id] = { row, icEl, tm, sub, started: 0, baseSub: s.sub };
      list.appendChild(row);
    }
    const live = h('div.livetext');
    const status = h('div.small.muted', { style: { minHeight: '18px', marginTop: '10px' } });
    const foot = h('div.modal-foot');
    const title = h('div.h2', tr('Writing your application'));
    const box = h('div.modal.wide', { style: { width: 'min(600px, 100%)' } },
      h('div.modal-head', title, h('div.small.muted.mt-4', app.company ? tr`${app.title} at ${app.company}` : app.title)),
      h('div.modal-body', list, live, status),
      foot);
    const ov = h('div.overlay', box);
    const away = openOverlay(ov, box, title);
    state.writing = true;

    let ctrl = null;
    let timer = null;
    let kept = 0;                          // stages taken over from an earlier attempt
    let again = false;                     // the user wants everything new: this attempt stops, and one from nothing begins
    const close = (ok) => { clearInterval(timer); state.writing = false; away(); resolve(ok); };

    const setRow = (id, st, detail) => {
      const r = rows[id];
      if (!r) return;
      r.row.className = 'gs' + (st === 'run' ? ' on' : st === 'done' || st === 'kept' ? ' done' : st === 'fail' ? ' fail' : '');
      clear(r.icEl);
      if (st === 'run') { r.icEl.appendChild(h('span.spinner', { style: { width: '12px', height: '12px' } })); r.started = performance.now(); }
      else if (st === 'kept') { r.icEl.appendChild(ic('check', 12)); r.sub.textContent = tr('Kept from the last attempt, costs nothing again'); }
      else if (st === 'done') { r.icEl.appendChild(ic('check', 12)); r.tm.textContent = r.started ? Math.round((performance.now() - r.started) / 1000) + ' s' : ''; }
      else if (st === 'fail') { r.icEl.appendChild(ic('alert', 12)); r.sub.textContent = detail || tr('Skipped'); }
      else if (st === 'skip') { r.icEl.appendChild(ic('minus', 12)); r.sub.textContent = tr('Turned off in Settings'); }
    };

    const start = async (fresh = false) => {
      state.writing = true;
      kept = 0;
      again = false;
      ctrl = new AbortController();
      title.textContent = tr('Writing your application');
      status.textContent = '';
      status.style.color = '';
      live.textContent = '';
      for (const s of steps) { rows[s.id].row.className = 'gs'; clear(rows[s.id].icEl); rows[s.id].tm.textContent = ''; rows[s.id].sub.textContent = rows[s.id].baseSub; }
      const cancel = h('button.btn', { onclick: () => { ctrl.abort(); } }, tr('Cancel'));
      mount(foot, cancel);
      cancel.focus();
      const onStage = (id, st, detail) => {
        setRow(id, st, detail);
        if (st === 'kept' && ++kept === 1) foot.prepend(h('button.btn.btn-ghost', { onclick: () => { again = true; ctrl.abort(); } }, tr('Write everything again')));
      };
      timer = setInterval(() => {
        for (const s of steps) {
          const r = rows[s.id];
          if (r.row.classList.contains('on')) r.tm.textContent = Math.round((performance.now() - r.started) / 1000) + ' s';
        }
      }, 500);
      try {
        if (!app.letterDate) app.letterDate = isoDate();
        await generateDocuments(app, {
          signal: ctrl.signal, fresh,
          onStage,
          onDelta: (t) => { live.textContent = readable(t); status.textContent = ''; },
          onStatus: (m) => { status.textContent = m === 'thinking' ? tr('The model is thinking before it writes') : m; },
        });
        if (app.status === 'draft') app.status = 'ready';
        await saveApp(app);
        close(true);
      } catch (e) {
        clearInterval(timer);
        state.writing = false;
        if (e && e.name === 'AbortError') { if (again) start(true); else close(false); return; }
        for (const s of steps) if (rows[s.id].row.classList.contains('on')) setRow(s.id, 'fail', tr('Stopped here'));
        title.textContent = tr('The AI could not finish');
        live.textContent = '';
        status.textContent = e && e.message ? e.message : String(e);
        status.style.color = 'var(--bad)';
        const parts = await finishedParts(app).catch(() => null);
        const where = parts ? (parts.letter ? tr('CV and letter are finished and kept. Continuing starts with the editing.') : tr('The CV is finished and kept. Continuing starts with the letter and costs only the rest.')) : '';
        if (where) status.append(h('div.soft.mt-4', { style: { color: 'var(--ink-2)' } }, where));
        mount(foot,
          h('button.btn', { onclick: () => close(false) }, tr('Close')),
          FIX_IN_SETTINGS.test(e && e.kind) ? h('button.btn', { onclick: () => { close(false); navigate('settings', { tab: 'ai' }); } }, tr('Open Settings')) : null,
          h('button.btn.btn-primary', { onclick: () => start() }, ic('refresh', 15), parts ? tr('Continue') : tr('Try again')));
      }
    };
    start();
  });
}

/** Saves the new facts and gaps of an application into memory.md. Returns a short summary. */
export async function commitMemory(app) {
  const label = [app.company, app.title].filter(Boolean).join(' · ') || 'Application';
  const pend = app.pending || { facts: [], gaps: [] };
  let facts = (pend.facts || []).map((f) => ({ fact: f }));
  const answered = (app.answers || []).filter((a) => a.state === 'answered' && String(a.a || '').trim());
  if (!facts.length && answered.length) facts = answered.map((a) => ({ q: a.q, a: a.a }));
  if (String(app.extraNotes || '').trim() && !(pend.facts || []).length) facts.push({ fact: String(app.extraNotes).trim() });
  let gaps = pend.gaps || [];
  const none = (app.answers || []).filter((a) => a.state === 'none');
  if (!gaps.length && none.length) gaps = none.map((a) => 'No: ' + a.q);
  const nf = addFacts(label, facts);
  const ng = addGaps(gaps);
  await saveMemory();
  app.memorySaved = true;
  await saveApp(app, { touch: false });
  return { facts: nf, gaps: ng };
}

export const autoSaveMemory = () => state.settings.memory.autoSave !== false;
