// New application: (1) your background + the job posting, (2) fit, questions and design, then the documents.
import { linkApp, getJob } from '../radar/engine.js';
import { app as hostApp } from '../host.js';
import { state, subscribe, newApp, getApp, saveApp, saveMemory, loadDraft, saveDraft, clearDraft } from '../store.js';
import { h, ic, mount, clear, toast, field, switchEl, busy } from '../ui.js';
import { storyEditor, typedStory } from './parts.js';
import { analyzeJob, finishedParts } from '../ai/pipeline.js';
import { readiness } from '../ai/client.js';
import { COUNTRIES, country, family, paper, PHOTO_TEXT } from '../countries.js';
import { LANGS, langName } from '../doclang.js';
import { PALETTES, FONTS } from '../palettes.js';
import { runGeneration, commitMemory } from './generate.js';
import { debounce } from '../util.js';
import { tr, locale } from '../i18n.js';

function stepsEl(active) {
  const names = [tr('Job'), tr('Tailor'), tr('Documents')];
  const el = h('div.steps');
  names.forEach((n, i) => {
    if (i) el.appendChild(h('span.bar'));
    const cls = i + 1 === active ? '.on' : i + 1 < active ? '.done' : '';
    el.appendChild(h('div.step' + cls, h('span.n', i + 1 < active ? ic('check', 11) : String(i + 1)), n));
  });
  return el;
}

export async function mount$(root, params, shell) {
  // url, radarId, excerpt: only when the posting comes from the Radar
  const ctx = { app: null, jobText: '', country: 'auto', language: 'auto', url: '', radarId: '', excerpt: false, busy: null, saveToMemory: state.settings.memory.autoSave !== false };

  let left = false;
  let leave = null;             // saves what the open step has not saved yet
  let reread = null;            // memory.md was changed in another program

  // What the analysis of an application rests on. A posting that was changed since then is kept with the application,
  // as job.edited, until it is analyzed or the change is undone.
  const rests = () => { ctx.jobText = ctx.app.job.text || ''; ctx.base = { jobText: ctx.jobText, country: ctx.country, language: ctx.language }; };
  const edited = () => !!ctx.app && (ctx.jobText.trim() !== ctx.base.jobText.trim() || ctx.country !== ctx.base.country || ctx.language !== ctx.base.language);

  if (params.id) {
    ctx.app = await getApp(params.id);
    if (!ctx.app) { toast(tr('This application could not be opened: its file is missing or damaged.'), { type: 'bad' }); shell.navigate('applications'); return null; }
    ctx.app.job = ctx.app.job || { text: '', analysis: null };
    rests();
    if (ctx.app.job.edited) Object.assign(ctx, ctx.app.job.edited);
  } else if (params.fresh) {
    const old = await loadDraft().catch(() => null);
    await clearDraft().catch(() => {});
    if (old && String(old.jobText || '').trim().length >= 120) {
      toast(tr('The posting you had here was cleared.'), { type: 'info', ms: 9000, action: { label: tr('Bring it back'), fn: async () => { await saveDraft(old).catch(() => {}); shell.navigate('compose'); } } });
    }
  } else {
    const d = await loadDraft();
    if (d) { ctx.jobText = d.jobText || ''; ctx.country = d.country || 'auto'; ctx.language = d.language || 'auto'; ctx.url = d.url || ''; ctx.radarId = d.radarId || ''; ctx.excerpt = !!d.excerpt; }
  }

  const own = await typedStory();
  own.offer((text) => { if (ctx.useStory) ctx.useStory(text); });

  const persistDraft = debounce(async () => {
    const { app, jobText } = ctx;
    if (!app) { await saveDraft({ jobText, country: ctx.country, language: ctx.language, url: ctx.url, radarId: ctx.radarId, excerpt: ctx.excerpt }).catch(() => {}); return; }
    if (edited()) app.job.edited = { jobText, country: ctx.country, language: ctx.language };
    else if (app.job.edited) delete app.job.edited;
    else return;
    await saveApp(app, { touch: false }).catch((e) => { toast(tr('The last change could not be saved: ') + e.message, { type: 'bad' }); });
  }, 600);

  // ================================================================== step 1
  function stepOne() {
    const mem = state.memory;
    const story = storyEditor({ value: own.text, onInput: () => markDirty() });
    ctx.useStory = (text) => { story.value = text; markDirty(); };
    let known = mem.story;
    reread = () => {
      if (story.value.trim() === known.trim()) story.value = state.memory.story;      // nothing of the user's own in there
      known = state.memory.story;
      own.rebase();
      paint();
    };
    const saved = h('span.tiny.muted');
    const saveBtn = h('button.btn.btn-sm', ic('save', 14), tr('Save to memory'));
    const badge = h('span.chip');
    const paint = () => {
      const n = story.value.trim().length;
      const dirty = story.value.trim() !== (state.memory.story || '').trim();
      const facts = state.memory.facts.length;
      badge.className = 'chip ' + (n < 80 ? 'chip-warn' : dirty ? 'chip-accent' : 'chip-ok');
      badge.textContent = n < 80 ? tr('Empty') : dirty ? tr('Not saved yet') : tr('From memory');
      saveBtn.disabled = !dirty || n < 1;
      saved.textContent = n ? tr`${n.toLocaleString(locale())} characters` + (facts ? ' · ' + (facts === 1 ? tr`${facts} saved fact` : tr`${facts} saved facts`) : '') : '';
    };
    const markDirty = () => { own.type(story.value); paint(); };
    const inMemory = () => { known = state.memory.story; return own.saved(); };
    saveBtn.addEventListener('click', async () => {
      state.memory.story = story.value.trim();
      try { await saveMemory(); } catch (e) { toast(tr('Could not save to memory: ') + e.message, { type: 'bad' }); return; }
      await inMemory();
      paint();
      toast(tr('Your background was saved to memory.'));
    });

    const job = h('textarea.textarea.selectable', { placeholder: tr('Paste the complete job posting here: title, company, tasks, requirements, location. The more of the original text, the better the match.'), spellcheck: 'false' });
    job.value = ctx.jobText;
    const origin = h('div');
    const paintOrigin = () => {
      if (!ctx.radarId) { clear(origin); return; }
      mount(origin, h('div.notice' + (ctx.excerpt ? '.warn' : ''), ic(ctx.excerpt ? 'alert' : 'target', 16),
        h('div.grow', ctx.excerpt ? tr('The Radar only has an excerpt of this ad. Open it and paste the full text below, so that nothing is missed.') : tr('This posting comes from the Radar.')),
        ctx.url ? h('button.linklike.nowrap', { onclick: () => hostApp.openExternal(ctx.url) }, tr('Open the ad')) : null));
    };
    job.addEventListener('input', () => {
      ctx.jobText = job.value;
      // an emptied field is a different posting from here on
      if (!job.value.trim() && !ctx.excerpt) { ctx.url = ''; ctx.radarId = ''; paintOrigin(); }
      changed();
    });
    paintOrigin();
    const countrySel = h('select.select.select-sm', h('option', { value: 'auto' }, tr('Detect from the posting')), COUNTRIES.map((c) => h('option', { value: c.code, selected: c.code === ctx.country }, tr(c.name))));
    countrySel.addEventListener('change', () => { ctx.country = countrySel.value; changed(); });
    const langSel = h('select.select.select-sm', h('option', { value: 'auto' }, tr('Same as the posting')), LANGS.map((l) => h('option', { value: l.code, selected: l.code === ctx.language }, tr(l.name))));
    langSel.addEventListener('change', () => { ctx.language = langSel.value; changed(); });

    // an application that was analyzed before: the way back to step 2, and what became of a changed posting
    const again = h('div');
    const paintAgain = () => {
      if (!ctx.app || !ctx.app.job.analysis) { clear(again); return; }
      const other = edited();
      mount(again, h('div.notice' + (other ? '.warn' : ''), { id: 'compose-again' }, ic(other ? 'alert' : 'check', 16),
        h('div.grow', other ? tr('You changed this posting. The change is kept, and counts once you analyze the job again.') : tr('This posting is already analyzed.')),
        h('button.linklike.nowrap', { onclick: async () => { if (ctx.busy) return; if (other) { undo(); return; } await persistDraft.flush(); if (!left) stepTwo(); } }, other ? tr('Undo the change') : tr('Continue without a new analysis'))));
    };
    const undo = () => {
      Object.assign(ctx, ctx.base);
      job.value = ctx.jobText;
      countrySel.value = ctx.country;
      langSel.value = ctx.language;
      changed();
    };
    const changed = () => { persistDraft(); paintAgain(); };
    paintAgain();

    const status = h('div.small.muted.grow.ellipsis');
    const go = h('button.btn.btn-accent', tr('Analyze the job'), ic('arrowRight', 16));
    const cancel = h('button.btn.btn-ghost.hidden', tr('Cancel'));

    go.addEventListener('click', async () => {
      if (go.disabled) return;
      const storyText = story.value.trim();
      const jobText = job.value.trim();
      if (storyText.length < 80) { toast(tr('Tell JobMech about yourself first: paste your CV or attach a file on the left.'), { type: 'bad' }); story.textarea.focus(); return; }
      if (jobText.length < 120) { toast(tr('Paste the full job posting on the right.'), { type: 'bad' }); job.focus(); return; }
      go.disabled = true;                       // a double click must not start two
      const ready = await readiness();
      if (left) return;
      if (!ready.ok) { go.disabled = false; toast(ready.reason, { type: 'bad', action: { label: tr('Open Settings'), fn: () => shell.navigate('settings', { tab: 'ai' }) } }); return; }

      if (state.settings.memory.autoSave !== false) {
        state.memory.story = storyText;
        try { await saveMemory(); } catch (e) { go.disabled = false; toast(tr('Could not save to memory: ') + e.message, { type: 'bad' }); return; }
        await inMemory();
      } else {
        await own.flush();                       // the text stays out of the file until the user saves it
        state.memory.story = storyText;
      }
      paint();
      const ctrl = new AbortController();
      ctx.busy = ctrl;
      busy(go, true, tr(' Reading the posting'));
      cancel.classList.remove('hidden');
      cancel.onclick = () => ctrl.abort();
      job.readOnly = true;                      // what is typed now would be in neither the analysis nor the draft
      status.textContent = tr('Comparing the posting with your background');
      try {
        const an = await analyzeJob(jobText, {
          signal: ctrl.signal,
          onStatus: (m) => { status.textContent = m === 'thinking' ? tr('The model is thinking') : m; },
          onDelta: (t) => { status.textContent = tr`Comparing the posting with your background · ${Math.round(t.length / 5)} words`; },
        });
        if (left) return;
        const app = ctx.app || newApp();
        const market = app.country;
        app.job = { text: jobText, analysis: an };           // a change that was kept is in it now
        app.title = an.job.title || tr('Application');
        app.company = an.job.company;
        app.location = an.job.city;
        app.country = ctx.country !== 'auto' ? ctx.country : an.job.countryCode;
        app.language = ctx.language !== 'auto' ? ctx.language : an.job.language;
        app.languageName = app.language === 'other' ? an.job.languageName : '';
        app.answers = mergeAnswers(app.answers, an.questions);
        if (!ctx.app || app.country !== market) app.design.photo = !!state.photo && country(app.country).photo === 'expected';
        if (ctx.url) app.url = ctx.url;
        const ad = ctx.radarId ? getJob(ctx.radarId) : null;
        if (ad && ad.verdict && ad.verdict.kinds.length === 1) [app.jobType] = ad.verdict.kinds;
        await saveApp(app);
        if (ctx.radarId) await linkApp(ctx.radarId, app.id).catch(() => {});
        await clearDraft().catch(() => {});
        ctx.app = app;
        rests();
        if (!left) stepTwo();
      } catch (e) {
        if (!left && !(e && e.name === 'AbortError')) toast(e.message || String(e), { type: 'bad', action: e.kind === 'setup' || e.kind === 'auth' ? { label: tr('Open Settings'), fn: () => shell.navigate('settings', { tab: 'ai' }) } : null });
        busy(go, false);
        job.readOnly = false;
        status.textContent = '';
        cancel.classList.add('hidden');
      } finally { ctx.busy = null; }
    });

    mount(root,
      h('div.topbar', h('div.title.grow', h('div.display', tr('New application')), h('div.small.muted.mt-4', tr('JobMech reads the posting, asks only what it needs, then writes a CV and cover letter in the format of the job\'s country.'))), stepsEl(1)),
      h('div.compose',
        h('div.card.pane',
          h('div.card-head', h('div.h3', tr('Your background')), badge),
          h('div.pane-body', story.textarea, story.zone, story.chips, story.input),
          h('div.pane-foot', saved, h('div.grow'), h('button.btn.btn-sm.btn-ghost', { onclick: () => shell.navigate('memory') }, tr('Open memory')), saveBtn)),
        h('div.card.pane',
          h('div.card-head', h('div.h3', tr('The job posting'))),
          h('div.pane-body', origin, again, job, h('div.grid-2', field(tr('Country of the job'), countrySel), field(tr('Language of the documents'), langSel))),
          h('div.pane-foot', status, cancel, go))));
    paint();
    if (!job.value) job.focus();
  }

  // ================================================================== step 2
  function stepTwo() {
    const app = ctx.app;
    const an = app.job.analysis || { requirements: [], questions: [], fit: '', job: {} };
    const save = debounce(() => saveApp(app).catch((e) => { toast(tr('The last change could not be saved: ') + e.message, { type: 'bad' }); }), 500);
    leave = () => save.flush();
    reread = null;

    // ---- job card
    const titleIn = h('input.input', { value: app.title });
    titleIn.addEventListener('input', () => { app.title = titleIn.value.trim(); save(); });
    const compIn = h('input.input', { value: app.company });
    compIn.addEventListener('input', () => { app.company = compIn.value.trim(); save(); });
    const countrySel = h('select.select', COUNTRIES.map((c) => h('option', { value: c.code, selected: c.code === app.country }, tr(c.name))));
    const langSel = h('select.select', [...LANGS.map((l) => h('option', { value: l.code, selected: l.code === app.language }, tr(l.name))),
      app.language === 'other' ? h('option', { value: 'other', selected: true }, app.languageName || tr('Other')) : null]);
    langSel.addEventListener('change', () => { app.language = langSel.value; save(); });

    const met = an.requirements.filter((r) => r.status === 'met').length;
    const part = an.requirements.filter((r) => r.status === 'partial').length;
    const miss = an.requirements.length - met - part;
    const total = Math.max(1, an.requirements.length);
    const icon = { met: 'check', partial: 'minus', missing: 'x' };
    const fit = an.requirements.length ? h('div.card.card-pad',
      h('div.row.between.mb-8', h('div.h3', tr('How you match')), h('div.row.gap-12.tiny.muted', h('span', h('b', String(met)), tr(' met')), h('span', h('b', String(part)), tr(' partly')), h('span', h('b', String(miss)), tr(' open')))),
      h('div.fitbar', h('i.a', { style: { width: (met / total * 100) + '%' } }), h('i.b', { style: { width: (part / total * 100) + '%' } }), h('i.c', { style: { width: (miss / total * 100) + '%' } })),
      an.fit ? h('div.small.soft.mt-12', an.fit) : null,
      h('div.mt-8', an.requirements.map((r) => h('div.req.' + r.status, h('div.st', ic(icon[r.status], 11)),
        h('div', h('span', r.text), r.importance === 'nice' ? h('span.tag', tr('nice to have')) : null, r.evidence ? h('div.ev', r.evidence) : null))))) : null;

    // ---- questions
    const qCards = app.answers.map((a, i) => {
      const ta = h('textarea.textarea.selectable', { rows: 2, placeholder: tr('Your answer, in any language. Facts and numbers help most.') });
      ta.value = a.a || '';
      const noneBtn = h('button.btn.btn-sm.btn-ghost', ic('ban', 14), tr('I don\'t have this'));
      const stateEl = h('div.state');
      const card = h('div.q');
      const paint = () => {
        card.classList.toggle('none', a.state === 'none');
        ta.disabled = a.state === 'none';
        noneBtn.classList.toggle('btn-primary', a.state === 'none');
        noneBtn.classList.toggle('btn-ghost', a.state !== 'none');
        clear(stateEl);
        if (a.state === 'none') stateEl.append(ic('check', 13), tr('Understood. It will not be claimed, and JobMech will not ask again.'));
        else if (a.state === 'answered') stateEl.append(ic('check', 13), tr('Will be used'));
        else stateEl.append(tr('Optional. Leave empty to skip.'));
      };
      ta.addEventListener('input', () => { a.a = ta.value; a.state = ta.value.trim() ? 'answered' : 'skipped'; paint(); save(); });
      noneBtn.addEventListener('click', () => { a.state = a.state === 'none' ? (ta.value.trim() ? 'answered' : 'skipped') : 'none'; paint(); save(); });
      mount(card, h('div.qh', h('span.qn', 'Q' + (i + 1)), h('div.grow', h('div.qt', a.q), a.why ? h('div.qw', a.why) : null)), ta, h('div.qa', noneBtn, h('div.grow'), stateEl));
      paint();
      return card;
    });
    const extra = h('textarea.textarea.selectable', { rows: 2, placeholder: tr('Anything else the employer should know: why this company, a relevant project, your availability...') });
    extra.value = app.extraNotes || '';
    extra.addEventListener('input', () => { app.extraNotes = extra.value; save(); });

    // ---- design
    const formatCard = h('div.card.card-pad');
    const photoWrap = h('div');
    const paintFormat = () => {
      const ct = country(app.country);
      mount(formatCard,
        h('div.row.between.mb-8', h('span.h3', tr(family(app.country).label)), h('span.chip', tr(paper(app.country).label))),
        ct.rules.map((r) => h('div.std', ic('check', 14), h('span', tr(r)))),
        !state.profile.street && ct.address ? h('div.notice.mt-12', ic('info', 16), h('div', tr('Employers here expect a postal address. Add yours under Memory, Profile.'))) : null);
      const sw = switchEl(app.design.photo && !!state.photo, (v) => { app.design.photo = v; save(); paintFormat(); }, tr('Photo on the CV'));
      if (!state.photo) sw.querySelector('input').disabled = true;
      const note = !state.photo ? tr('No portrait saved yet. Add one under Memory, Profile.') : tr(PHOTO_TEXT[ct.photo]) + (ct.photo === 'omit' && app.design.photo ? tr('. Recruiters there may discard CVs with photos.') : '.');
      mount(photoWrap, sw, h('div.tiny.muted.mt-4', note));
    };
    countrySel.addEventListener('change', () => {
      app.country = countrySel.value;
      app.design.photo = !!state.photo && country(app.country).photo === 'expected';
      save(); paintFormat();
    });
    const pal = h('div.swatches');
    const paintPal = () => mount(pal, PALETTES.map((p) => h('button.swatch' + (app.design.palette === p.id ? '.on' : ''), { onclick: () => { app.design.palette = p.id; save(); paintPal(); }, title: p.name },
      h('div.bars', h('i', { style: { background: p.primary } }), h('i', { style: { background: p.secondary } }), h('i', { style: { background: p.tint } })), h('div.nm', p.name))));
    const fnt = h('div.fontpick');
    const paintFont = () => mount(fnt, FONTS.map((f) => h('button.fontopt' + (app.design.font === f.id ? '.on' : ''), { onclick: () => { app.design.font = f.id; save(); paintFont(); } },
      h('div.s', { style: { fontFamily: f.headCss || f.css } }, 'Ag ', h('span', { style: { fontFamily: f.css, fontSize: '13px' } }, f.name)), h('div.n', f.note))));
    paintFormat(); paintPal(); paintFont();

    // ---- actions
    const memSw = switchEl(ctx.saveToMemory, (v) => { ctx.saveToMemory = v; }, tr('Save my answers to memory'));
    const gen = h('button.btn.btn-accent.btn-lg', ic('sparkles', 17), app.cv ? tr('Write the documents again') : tr('Write my CV and cover letter'));
    const goOn = h('span.small.muted.hidden', tr('The CV of the last attempt is kept.'));
    finishedParts(app).then((p) => { if (p) { gen.lastChild.textContent = tr('Continue writing'); goOn.classList.remove('hidden'); } }).catch(() => {});
    gen.addEventListener('click', async () => {
      if (gen.disabled) return;
      gen.disabled = true;
      try { await generate(); } finally { gen.disabled = false; }
    });
    const generate = async () => {
      const ready = await readiness();
      if (left) return;
      if (!ready.ok) { toast(ready.reason, { type: 'bad', action: { label: tr('Open Settings'), fn: () => shell.navigate('settings', { tab: 'ai' }) } }); return; }
      if (!app.title) app.title = tr('Application');
      await save.flush();
      app.memorySaved = false;
      const ok = await runGeneration(app);
      if (!ok) return;
      if (ctx.saveToMemory) { try { await commitMemory(app); } catch (e) { toast(tr('Could not save to memory: ') + e.message, { type: 'bad' }); } }
      shell.navigate('studio', { id: app.id });
    };

    mount(root,
      h('div.topbar', h('div.title.grow', h('div.display.ellipsis', app.title || tr('New application')), h('div.small.muted.mt-4.ellipsis', [app.company, app.location].filter(Boolean).join(' · ') || tr('Check the details, answer what you can, choose the look.'))), stepsEl(2)),
      h('div.tailor',
        h('div.tailor-main',
          h('div.card.card-pad', h('div.grid-2', field(tr('Job title'), titleIn), field(tr('Company'), compIn), field(tr('Country of the job'), countrySel, tr('Decides the layout and the conventions.')), field(tr('Language of the documents'), langSel, tr('The text is written in this language.')))),
          fit,
          h('div', h('div.row.between.mb-8', h('div.h2', qCards.length ? tr('A few questions') : tr('No questions this time')), qCards.length ? h('span.tiny.muted', tr('Answer only what applies. Nothing is invented for the rest.')) : null),
            qCards.length ? h('div.col.gap-12', qCards) : h('div.small.muted', tr('Your memory already covers what this posting asks for.'))),
          h('div', h('div.h3.mb-8', tr('Anything to add for this application?')), extra)),
        h('div.tailor-side',
          h('div', h('div.eyebrow.mb-8', tr`Format for ${tr(country(app.country).name)}`), formatCard),
          photoWrap,
          h('div', h('div.eyebrow.mb-8', tr('Colour')), pal),
          h('div', h('div.eyebrow.mb-8', tr('Font')), fnt))),
      h('div.actionbar',
        h('button.btn.btn-ghost', { onclick: async () => { await save.flush(); leave = null; stepOne(); } }, ic('arrowLeft', 16), tr('Back')),
        h('div.grow'), goOn, memSw, gen));
  }

  if (ctx.app && ctx.app.job.analysis && !ctx.app.job.edited) stepTwo();
  else stepOne();

  const off = subscribe((what) => { if (what === 'memory' && reread) reread(); });
  return async () => {
    left = true;
    off();
    if (ctx.busy) ctx.busy.abort();
    await persistDraft.flush();
    await own.flush();
    if (leave) await leave();
  };
}

const plain = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * The questions of a new analysis, with the answers that were already given. Answers to questions that are not asked
 * again stay as well: the user took the time to write them, and the documents use them.
 */
export function mergeAnswers(old, questions) {
  const given = (old || []).filter((a) => a.state !== 'skipped');
  const fresh = questions.map((q) => {
    const i = given.findIndex((a) => plain(a.q) === plain(q.question));
    const was = i >= 0 ? given.splice(i, 1)[0] : null;
    return { q: q.question, why: q.why, a: was ? was.a : '', state: was ? was.state : 'skipped' };
  });
  return [...fresh, ...given].map((a, i) => ({ ...a, id: 'q' + (i + 1) }));
}

export { mount$ as mount };
