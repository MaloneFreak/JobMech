// Settings: AI engine (cloud or local), local model manager, document defaults, appearance, data.
import { state, saveSettings } from '../store.js';
import { h, ic, mount, clear, toast, confirmDialog, switchEl, segmented, field, busy } from '../ui.js';
import { PROVIDERS, baseUrl, hostOf, listModels, LOCAL_MODELS, localAdvice, suggestBackups } from '../ai/providers.js';
import { testConnection, MAX_BACKUPS } from '../ai/client.js';
import { forgetNotes } from '../ai/notes.js';
import { secrets, http, app as hostApp, fs, call } from '../host.js';
import { PALETTES, FONTS, DENSITY } from '../palettes.js';
import { applyTheme } from '../main.js';
import { backupNow, bringOver, dailyPanel, dataPlaceText } from './dataio.js';
import { checkForUpdate, available } from '../update.js';
import { radar } from '../radar/engine.js';
import { tr, uiLang, UI_LANGUAGES } from '../i18n.js';

/** The language of the screens. The page starts again in the new one, because every text is written when its screen loads. */
export function languageChoice() {
  const el = h('div.langs');
  const show = () => mount(el, segmented(UI_LANGUAGES.map((l) => ({ value: l.id, label: l.name })), uiLang(), async (id) => {
    if (id === uiLang()) return;
    if (radar.running) { toast(tr('A Radar search is running. Change the language when it is done.'), { type: 'info' }); show(); return; }
    state.settings.uiLanguage = id;
    await saveSettings();
    location.reload();
  }));
  show();
  return el;
}

/** Runs an action from a button and reports a failure instead of leaving the click without effect. */
async function guard(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message || String(e), { type: 'bad' }); }
  btn.disabled = false;
}

// ---------------------------------------------------------------------------------- new versions

function updatePanel(shell) {
  const s = state.settings;
  const line = h('div.small');
  const dl = h('button.btn.btn-sm.btn-primary', ic('download', 14), tr('Open the download page'));
  const check = h('button.btn.btn-sm', ic('refresh', 14), tr('Check now'));
  const paint = (note) => {
    const up = available();
    line.textContent = note || (up ? tr`Version ${up.version} is available.` : s.updates.lastCheck ? tr('This is the latest version.') : tr('Not checked yet.'));
    line.style.color = up && !note ? 'var(--accent-ink)' : '';
    dl.style.display = up ? '' : 'none';
    dl.onclick = () => hostApp.openExternal(up.url);
  };
  check.addEventListener('click', async () => {
    busy(check, true, tr(' Checking'));
    let note = '';
    try { await checkForUpdate({ force: true }); } catch (e) { note = e.message || tr('The check did not work.'); }
    busy(check, false);
    paint(note);
    shell.refreshSide();
  });
  paint();
  return h('div.col.gap-8',
    h('div.row', h('div.grow', line), dl, check),
    h('div', switchEl(s.updates.check !== false, async (v) => { s.updates.check = v; await saveSettings(); }, tr('Look for a new version once a day')),
      h('div.tiny.muted.mt-4', tr('Asks GitHub for the number of the latest release. Nothing about you or your documents is sent.'))));
}

// ---------------------------------------------------------------------------------- AI engine panel

/** Provider picker + key + model + connection test. Used in Settings and in the first-run guide. */
export function aiPanel({ onChange = () => {}, compact = false } = {}) {
  const s = state.settings;
  const grid = h('div.prov');
  const detail = h('div.card.card-pad.col.gap-12');
  const el = h('div.col.gap-12', grid, detail);
  let token = 0;

  const choose = async (id) => {
    s.ai.provider = id;
    const p = PROVIDERS[id];
    if (!s.ai.models[id] && p.defaultModel) s.ai.models[id] = p.defaultModel;
    await saveSettings();
    drawGrid();
    await drawDetail();
    onChange();
  };

  function drawGrid() {
    const list = Object.values(PROVIDERS).filter((p) => !p.dev || state.info.dev);
    mount(grid, list.map((p) => h('button.provopt' + (s.ai.provider === p.id ? '.on' : ''), { onclick: () => choose(p.id) },
      h('div.n', ic(p.local ? 'cpu' : 'cloud', 15), p.name),
      h('div.d', p.blurb),
      p.tag ? h('span.tag.chip' + (/free|gr[aá]t/i.test(p.tag) ? '.chip-ok' : ''), p.tag) : null)));
  }

  async function drawDetail() {
    const my = ++token;
    const id = s.ai.provider;
    const p = PROVIDERS[id];
    clear(detail);
    if (!p) {
      detail.appendChild(h('div.small.muted', tr('Choose where the writing should happen. Not sure? OpenRouter and Google Gemini both have free options that work well, and a key takes two minutes to get.')));
      return;
    }
    const info = p.key ? await secrets.info(id) : { exists: false };
    if (my !== token) return;

    detail.appendChild(h('div.row', h('div.h3.grow', p.name), p.keyUrl ? h('a.small', { onclick: () => hostApp.openExternal(p.keyUrl) }, tr('Get an API key'), ic('external', 12)) : null));

    // --- address (local engines)
    if (id === 'ollama' || id === 'custom') {
      const key = id;
      const inp = h('input.input', { value: s.ai.endpoints[key] || '', placeholder: id === 'ollama' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:1234/v1', spellcheck: 'false' });
      inp.addEventListener('change', async () => { s.ai.endpoints[key] = inp.value.trim().replace(/\/+$/, ''); await saveSettings(); loadModels(); onChange(); });
      detail.appendChild(field(id === 'ollama' ? tr('Ollama address') : tr('Server address (OpenAI-compatible, ending in /v1)'), inp));
    }

    // --- key
    if (p.key) {
      const row = h('div');
      const drawKey = (inf) => {
        if (inf.exists) {
          mount(row, h('div.row', h('span.chip.chip-ok', ic('lock', 12), tr('Key saved')), h('span.mono.small.muted', inf.hint), h('div.grow'),
            h('button.btn.btn-sm.btn-ghost', { onclick: () => drawKey({ exists: false }) }, tr('Replace')),
            h('button.btn.btn-sm.btn-ghost.btn-danger', { onclick: async () => { await secrets.remove(id); drawKey({ exists: false }); onChange(); } }, tr('Remove'))));
        } else {
          const inp = h('input.input', { type: 'password', placeholder: p.key === 'optional' ? tr('API key (only if your server needs one)') : tr('Paste your API key'), autocomplete: 'off', spellcheck: 'false' });
          const save = h('button.btn.btn-primary', tr('Save key'));
          const doSave = async () => {
            const v = inp.value.trim();
            if (!v) { inp.focus(); return; }
            await secrets.set(id, v, hostOf(baseUrl(id, s)));
            await forgetNotes(id);
            inp.value = '';
            drawKey(await secrets.info(id));
            toast(tr('Key saved. It is stored encrypted for your Windows account and never shown again.'));
            loadModels();
            onChange();
          };
          save.addEventListener('click', doSave);
          inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSave(); });
          mount(row, h('div.row', h('div.grow', inp), save));
        }
      };
      drawKey(info);
      detail.appendChild(field(tr('API key'), row, p.help || null));
    }

    // --- model
    const dl = h('datalist', { id: 'models-' + id });
    const model = h('input.input', { value: s.ai.models[id] || '', placeholder: tr('Choose or type a model'), spellcheck: 'false' });
    model.setAttribute('list', dl.id);
    const hint = h('div.hint', tr('Loading the current model list'));
    const reload = h('button.btn.btn-icon', { title: tr('Reload the model list') }, ic('refresh', 16));
    model.addEventListener('change', async () => { s.ai.models[id] = model.value.trim(); await saveSettings(); onChange(); });
    detail.appendChild(h('div.field', h('label', tr('Model')), h('div.row', h('div.grow', model), reload), dl, hint));

    // --- backup models: asked in this order when the chosen one cannot answer
    s.ai.backups = s.ai.backups || {};
    const backups = h('div.col.gap-8');
    let offered = [];
    const setBackups = async (list) => { s.ai.backups[id] = [...new Set(list)].slice(0, MAX_BACKUPS); await saveSettings(); drawBackups(); onChange(); };
    function drawBackups() {
      const list = s.ai.backups[id] || [];
      const add = h('input.input', { placeholder: tr('Choose or type a model'), spellcheck: 'false', 'aria-label': tr('Add a backup model') });
      add.setAttribute('list', dl.id);
      const put = () => { const v = add.value.trim(); if (v && v !== s.ai.models[id]) setBackups([...(s.ai.backups[id] || []), v]); };
      add.addEventListener('change', put);
      const ideas = suggestBackups(id, offered, s.ai.models[id] || '').filter((m) => !list.includes(m));
      mount(backups,
        list.length ? h('div.row.wrap.gap-4', list.map((m, i) => h('span.chip', `${i + 1}. ${m}`, h('button.chip-x', { title: tr`Remove ${m}`, onclick: () => setBackups((s.ai.backups[id] || []).filter((x) => x !== m)) }, ic('x', 11))))) : null,
        list.length < MAX_BACKUPS ? h('div.row', h('div.grow', add), !list.length && ideas.length ? h('button.btn', { onclick: () => setBackups(ideas) }, ic('sparkles', 15), tr('Suggest')) : null) : null);
    }
    if (id !== 'mock' && !compact) detail.appendChild(field(tr('Backup models (optional)'), backups, tr('When the chosen model is overloaded or its daily limit is used up, JobMech goes on with these, in this order. The Review tab shows which model wrote what.')));

    async function loadModels() {
      const inf = p.key ? await secrets.info(id) : { exists: false };
      if (p.key === true && !inf.exists && id !== 'openrouter') { clear(dl); hint.textContent = tr('Save your API key to see the models you can use.'); return; }
      hint.textContent = tr('Loading the current model list');
      try {
        const list = await listModels(id, s, inf.exists);
        if (my !== token) return;
        offered = list;
        mount(dl, list.map((m) => h('option', { value: m.id }, m.label)));
        if (!list.length) hint.textContent = id === 'ollama' ? tr('Ollama is running but has no model yet. Download one under Local AI.') : tr('The provider returned no models.');
        else {
          const free = list.filter((m) => m.free).length;
          hint.textContent = free ? tr`${list.length} models available, ${free} of them free (look for "free"). Type to search.` : tr`${list.length} models available. Type to search.`;
          const first = list.find((m) => m.id === p.firstModel) || (id === 'ollama' || id === 'mock' || list.length === 1 ? list[0] : null);
          if (!s.ai.models[id] && first) { s.ai.models[id] = first.id; model.value = first.id; await saveSettings(); onChange(); }
          const gone = [s.ai.models[id], ...(s.ai.backups[id] || [])].filter((m) => m && !list.some((x) => x.id === m));
          if (gone.length && id !== 'custom') hint.textContent = tr`${p.name} no longer lists ${gone.join(', ')}. If writing fails, choose another model.`;
        }
        drawBackups();
      } catch (e) {
        if (my !== token) return;
        clear(dl);
        hint.textContent = (e.message || tr('The model list could not be loaded.')) + tr(' You can still type a model name.');
      }
    }
    reload.addEventListener('click', loadModels);
    drawBackups();
    loadModels();

    // --- test
    const result = h('div.small', { style: { minHeight: '18px' } });
    const test = h('button.btn', ic('bolt', 15), tr('Test connection'));
    test.addEventListener('click', async () => {
      s.ai.models[id] = model.value.trim();
      await saveSettings();
      busy(test, true, tr(' Testing'));
      result.textContent = '';
      try {
        const r = await testConnection({ onStatus: (m) => { result.style.color = ''; result.textContent = m === 'thinking' ? tr('The model is thinking') : m; } });
        result.style.color = r.format ? 'var(--ok)' : 'var(--warn)';
        const secs = r.seconds.toFixed(1);
        mount(result, r.format
          ? tr`Connected. ${r.model} answered in ${secs} s, complete and in the format JobMech needs.`
          : tr`Connected, but ${r.model} did not keep to the format JobMech needs. Writing may fail. Choose a stronger model.`,
        r.notes.map((n) => h('div.muted', n)));
      } catch (e) {
        result.style.color = 'var(--bad)';
        result.textContent = e.message || String(e);
      }
      busy(test, false);
      onChange();
    });
    detail.appendChild(h('div.row', test, h('div.grow', result)));

    if (!compact) {
      detail.appendChild(h('hr.divider'));
      detail.appendChild(h('div', switchEl(s.ai.humanize !== false, async (v) => { s.ai.humanize = v; await saveSettings(); }, tr('Editing pass: plain, human wording')),
        h('div.tiny.muted.mt-4', tr('A second AI request reviews both documents after they are written. Recommended. Turn it off to save one request per application.'))));
      detail.appendChild(h('div', switchEl(s.ai.factCheck !== false, async (v) => { s.ai.factCheck = v; await saveSettings(); }, tr('Fact check: compare every claim with my material')),
        h('div.tiny.muted.mt-4', tr('A last AI request looks for claims that your material does not support and corrects them. You see each correction and can undo it. Recommended.'))));
      detail.appendChild(h('div', switchEl(s.ai.matchStyle !== false, async (v) => { s.ai.matchStyle = v; await saveSettings(); }, tr('Follow my writing style')),
        h('div.tiny.muted.mt-4', state.sample ? tr('Uses the text you added under Memory, Writing style.') : tr('Works once you add a text you wrote yourself under Memory, Writing style.'))));
    }
  }

  drawGrid();
  drawDetail();
  return el;
}

// ---------------------------------------------------------------------------------- local AI (Ollama)

function localPanel(shell) {
  const el = h('div.col.gap-16');
  const s = state.settings;
  const base = () => baseUrl('ollama', s);
  let aborter = null;

  async function draw() {
    let hw = null;
    try { hw = await hostApp.hardware(); } catch { /* ignore */ }
    const adv = localAdvice(hw);
    let running = false;
    let version = '';
    let installed = [];
    try {
      const r = await http({ url: base() + '/api/version', timeoutMs: 2500 });
      if (r.status === 200) { running = true; version = (JSON.parse(r.body || '{}').version) || ''; }
    } catch { /* not running */ }
    if (running) { try { installed = await listModels('ollama', s, false); } catch { installed = []; } }
    let found = { installed: running };
    if (!running) { try { found = await call('ollama.find'); } catch { /* ignore */ } }

    const gpu = hw && hw.gpus && hw.gpus.length ? hw.gpus.map((g) => `${g.name}${g.vramGb ? ' (' + g.vramGb + ' GB)' : ''}`).join(', ') : tr('no graphics card detected');
    const hwCard = h('div.card.card-pad.col.gap-12',
      h('div.row', ic('cpu', 18), h('div.grow', h('div.h3', tr('This computer')), h('div.small.muted', hw ? tr`${hw.ramGb} GB memory · ${hw.cores} processor threads · ${gpu}` : tr('Hardware could not be read')))),
      adv.weak
        ? h('div.notice.warn', ic('alert', 16), h('div', h('b', tr('Local AI will be slow and limited here. ')), tr('Good local writing needs about 16 GB of memory or a dedicated graphics card. A free cloud model (OpenRouter, Gemini or Groq) writes better documents in a fraction of the time. If privacy matters more than speed, the lightest model below still works.')))
        : h('div.notice.ok', ic('check', 16), h('div', adv.pick ? tr`This computer can run local models. Suggested: ${adv.pick}.` : tr('This computer can run small local models.'))));

    const statusRow = h('div.row');
    if (running) {
      mount(statusRow, h('span.dot.ok'), h('div.grow', h('div.h3', tr('Ollama is running')), h('div.small.muted', tr`Version ${version || '?'}` + ' · ' + (installed.length === 1 ? tr`${installed.length} model installed` : tr`${installed.length} models installed`))),
        h('button.btn.btn-sm', { onclick: draw }, ic('refresh', 14), tr('Refresh')));
    } else if (found.installed) {
      const start = h('button.btn.btn-sm.btn-primary', ic('bolt', 14), tr('Start Ollama'));
      start.addEventListener('click', async () => { busy(start, true, tr(' Starting')); try { await hostApp.ollamaLaunch(); } catch (e) { toast(e.message, { type: 'bad' }); } setTimeout(draw, 3500); });
      mount(statusRow, h('span.dot.warn'), h('div.grow', h('div.h3', tr('Ollama is installed but not running')), h('div.small.muted', tr('Start it to use local models.'))), start);
    } else {
      const inst = h('button.btn.btn-sm.btn-primary', ic('download', 14), tr('Install Ollama'));
      inst.addEventListener('click', async () => {
        const ok = await confirmDialog(tr('Install Ollama?'), tr('Ollama is the free program that runs AI models on your own computer. A Windows terminal will open and install it with winget (about 1 GB). When it finishes, come back here and press Refresh.'), { ok: tr('Install') });
        if (!ok) return;
        try { await hostApp.ollamaInstall(); } catch (e) { toast(e.message, { type: 'bad' }); }
      });
      mount(statusRow, h('span.dot'), h('div.grow', h('div.h3', tr('Ollama is not installed')), h('div.small.muted', tr('Needed only if you want the AI to run on this computer.'))),
        h('button.btn.btn-sm.btn-ghost', { onclick: () => hostApp.openExternal('https://ollama.com/download') }, tr('Website'), ic('external', 12)), inst,
        h('button.btn.btn-sm', { onclick: draw }, ic('refresh', 14), tr('Refresh')));
    }

    const have = new Set(installed.map((m) => m.id));
    const hasModel = (id) => have.has(id) || have.has(id + ':latest');
    const use = async (id) => { s.ai.provider = 'ollama'; s.ai.models.ollama = id; await saveSettings(); await shell.refreshAi(); toast(tr`JobMech now writes with ${id} on this computer.`); draw(); };

    const recRows = LOCAL_MODELS.map((m) => {
      const fits = !hw || hw.ramGb + 0.6 >= m.ram || (adv.dedicated && adv.vram >= m.ram / 2);
      const prog = h('div.progress', { style: { display: 'none', marginTop: '6px' } }, h('i'));
      const note = h('div.small.muted', tr`${m.size} download · needs about ${m.ram} GB memory · ${m.note}`);
      const btn = hasModel(m.id)
        ? (s.ai.provider === 'ollama' && (s.ai.models.ollama === m.id || s.ai.models.ollama === m.id + ':latest')
          ? h('span.chip.chip-ok', ic('check', 12), tr('In use'))
          : h('button.btn.btn-sm.btn-primary', { onclick: () => use(m.id) }, tr('Use this model')))
        : h('button.btn.btn-sm', { disabled: !running }, ic('download', 14), tr('Download'));
      if (!hasModel(m.id) && running) {
        btn.addEventListener('click', async () => {
          if (aborter) { aborter.abort(); return; }
          aborter = new AbortController();
          btn.textContent = tr('Cancel');
          prog.style.display = '';
          let buf = '';
          let last = {};
          try {
            const r = await http({ url: base() + '/api/pull', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: m.id, stream: true }), stream: true, timeoutMs: 900000, signal: aborter.signal }, (chunk) => {
              buf += chunk;
              let i;
              while ((i = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, i).trim();
                buf = buf.slice(i + 1);
                if (!line) continue;
                try { last = JSON.parse(line); } catch { continue; }
                if (last.total && last.completed) {
                  const pct = Math.round(last.completed / last.total * 100);
                  prog.firstChild.style.width = pct + '%';
                  note.textContent = tr`Downloading: ${pct}% of ${(last.total / 1073741824).toFixed(1)} GB`;
                } else if (last.status) note.textContent = last.status;
              }
            });
            if (r.status >= 400 || last.error) throw new Error(last.error || tr('The download failed.'));
            toast(tr`${m.name} is ready.`);
          } catch (e) {
            if (!(e && e.name === 'AbortError')) toast(e.message || String(e), { type: 'bad' });
          }
          aborter = null;
          draw();
        });
      }
      return h('div.model-row', h('div', h('div.row', h('span.h3', m.name), h('span.mono.tiny.muted', m.id), adv.pick === m.id ? h('span.chip.chip-accent', tr('Suggested for this PC')) : null, !fits ? h('span.chip.chip-warn', tr('Too heavy for this PC')) : null), note, prog), btn);
    });

    const others = installed.filter((m) => !LOCAL_MODELS.some((r) => r.id === m.id || r.id + ':latest' === m.id));
    const otherRows = others.map((m) => h('div.model-row', h('div', h('div.h3', m.id), h('div.small.muted', m.size ? (m.size / 1073741824).toFixed(1) + tr(' GB on disk') : '')),
      s.ai.provider === 'ollama' && s.ai.models.ollama === m.id ? h('span.chip.chip-ok', ic('check', 12), tr('In use')) : h('button.btn.btn-sm', { onclick: () => use(m.id) }, tr('Use this model'))));

    mount(el, hwCard, h('div.card.card-pad', statusRow),
      h('div', h('div.eyebrow.mb-8', tr('Recommended models')), h('div.card', recRows)),
      otherRows.length ? h('div', h('div.eyebrow.mb-8', tr('Other installed models')), h('div.card', otherRows)) : null);
  }
  draw();
  return el;
}

// ---------------------------------------------------------------------------------- what JobMech does by itself

function alertsPanel() {
  const s = state.settings;
  const el = h('div');
  const fail = (e) => { toast(e.message || String(e), { type: 'bad' }); paint().catch(() => {}); };
  const change = (fn) => (v) => Promise.resolve(fn(v)).then(() => saveSettings()).then(paint).catch(fail);
  const line = (sw, text) => h('div', sw, h('div.tiny.muted.mt-4', text));
  const paint = async () => {
    const auto = await hostApp.autostart().catch(() => ({ on: false }));
    const days = h('select.select.select-sm', { style: { width: '150px' } }, [0, 3, 5, 7, 10, 14, 21].map((n) => h('option', { value: String(n), selected: n === s.followUp.days }, n ? tr`${n} days` : tr('Never'))));
    days.addEventListener('change', () => change((v) => { s.followUp.days = v; })(Number(days.value)));
    mount(el,
      h('div.section', h('div.h2', tr('In the background')), h('div.desc', tr('The Radar searches every three hours, but only while JobMech is running. In the background it keeps running when you close the window, with an icon next to the clock.')),
        h('div.card.card-pad.col.gap-16',
          line(switchEl(s.background.on, change(async (v) => { s.background.on = v; await hostApp.background(v); if (!v && auto.on) await hostApp.autostart(false); }), tr('Keep running when the window is closed')), tr('A click on the icon brings the window back. To end JobMech, right-click the icon and choose Quit.')),
          line(switchEl(auto.on, change(async (v) => { await hostApp.autostart(v); if (v && !s.background.on) { s.background.on = true; await hostApp.background(true); } }), tr('Start with Windows, without a window')), tr('New jobs are then found also on days when you do not open JobMech.')))),
      h('div.section', h('div.h2', tr('Notifications')), h('div.desc', tr('Short messages from Windows. They are made on this computer, nothing is sent anywhere.')),
        h('div.card.card-pad.col.gap-16',
          line(switchEl(s.notify.jobs, change((v) => { s.notify.jobs = v; }), tr('New jobs from the Radar')), tr('After a search that ran by itself, when you are not looking at JobMech.')),
          line(switchEl(s.notify.reminders, change((v) => { s.notify.reminders = v; }), tr('Interviews and follow-ups')), tr('An interview is announced the day before and two hours ahead, a follow-up on its day.')),
          h('div.row', h('span.small.grow', tr('After applying, remind me to ask for news in')), days),
          h('div.row', h('span.small.muted.grow', tr('Nothing appears? Check that Windows allows notifications and that Do not disturb is off.')),
            h('button.btn.btn-sm', { onclick: () => hostApp.notify(tr('This is what a notification looks like'), tr('A click on it opens JobMech.')).catch(fail) }, tr('Try it out'))))));
  };
  paint().catch(fail);
  return el;
}

// ---------------------------------------------------------------------------------- view

export async function mount$(root, params, shell) {
  const ui = { tab: params.tab || 'ai' };
  const nav = h('div.subnav');
  const body = h('div.split-body');
  const s = state.settings;
  const tabs = [['ai', 'sparkles', tr('AI engine')], ['local', 'cpu', tr('Local AI')], ['docs', 'fileText', tr('Documents')], ['look', 'palette', tr('Appearance')], ['alerts', 'clock', tr('Background and reminders')], ['data', 'folder', tr('Data and about')]];

  function go(id) {
    ui.tab = id;
    mount(nav, tabs.map(([t, icon, label]) => h('button' + (ui.tab === t ? '.on' : ''), { onclick: () => go(t) }, ic(icon, 16), label)));
    clear(body);
    if (id === 'ai') {
      mount(body, h('div.section', h('div.h2', tr('AI engine')),
        h('div.desc', tr('JobMech needs a language model to read postings and write your documents. Pick a cloud service (several are free) or run a model on this computer. Your API key is encrypted for your Windows account and is sent only to the provider it belongs to.')),
        aiPanel({ onChange: () => shell.refreshAi() })));
    } else if (id === 'local') {
      mount(body, h('div.section', h('div.h2', tr('Local AI')), h('div.desc', tr('Run the model on your own computer with Ollama: nothing leaves the machine and nothing costs money. The price is speed and, on modest hardware, writing quality.')), localPanel(shell)));
    } else if (id === 'docs') {
      const palSel = h('select.select', PALETTES.map((p) => h('option', { value: p.id, selected: p.id === s.docs.palette }, p.name)));
      palSel.addEventListener('change', async () => { s.docs.palette = palSel.value; await saveSettings(); });
      const fontSel = h('select.select', FONTS.map((f) => h('option', { value: f.id, selected: f.id === s.docs.font }, f.name)));
      fontSel.addEventListener('change', async () => { s.docs.font = fontSel.value; await saveSettings(); });
      mount(body, h('div.section', h('div.h2', tr('Document defaults')), h('div.desc', tr('Starting choices for new applications. Each application can still be changed on its own.')),
        h('div.card.card-pad.col.gap-16',
          h('div.grid-2', field(tr('Colour'), palSel), field(tr('Font'), fontSel)),
          field(tr('Spacing'), segmented(DENSITY.map((d) => ({ value: d.id, label: d.label })), s.docs.density, async (v) => { s.docs.density = v; await saveSettings(); })),
          h('div', switchEl(!!s.docs.enDash, async (v) => { s.docs.enDash = v; await saveSettings(); }, tr('Typographic dash in date ranges (03/2024 – 07/2025)')),
            h('div.tiny.muted.mt-4', tr('Off by default: date ranges use a plain hyphen, like most people type them. Sentences never contain dashes either way.'))),
          h('div', switchEl(s.memory.autoSave !== false, async (v) => { s.memory.autoSave = v; await saveSettings(); }, tr('Always save new answers to memory')),
            h('div.tiny.muted.mt-4', tr('Your answers to the questions are kept in memory.md so you are never asked twice.'))))));
    } else if (id === 'look') {
      mount(body, h('div.section', h('div.h2', tr('Appearance')), h('div.desc', tr('The look of the app itself. Your documents are not affected.')),
        h('div.card.card-pad.col.gap-16', field(tr('Language of the app'), languageChoice(), tr('The language of these screens. A CV or a letter follows the job posting, whatever you choose here.')), field(tr('Theme'), segmented([{ value: 'system', label: tr('Match Windows'), icon: 'monitor' }, { value: 'light', label: tr('Light'), icon: 'sun' }, { value: 'dark', label: tr('Dark'), icon: 'moon' }], s.theme || 'system',
          async (v) => { s.theme = v; await saveSettings(); applyTheme(); })))));
    } else if (id === 'alerts') {
      mount(body, alertsPanel());
    } else {
      const dir = state.info.dataDir;
      const open = (p) => fs.open(p).catch((e) => toast(e.message, { type: 'bad' }));
      mount(body,
        h('div.section', h('div.h2', tr('Your data')), h('div.desc', tr('Everything stays in one folder on this computer: your profile, memory, applications and settings. API keys are the exception: they are tied to your Windows account and must be entered again on another machine.')),
          h('div.card.card-pad.col.gap-12',
            h('div.row', h('span.mono.small.selectable.grow.ellipsis', dir), h('button.btn.btn-sm', { onclick: () => open(dir) }, ic('folder', 14), tr('Open folder'))),
            h('div.small.muted', dataPlaceText()),
            h('hr.divider'),
            h('div.row', h('div.grow', h('div.h3', tr('Back up')), h('div.small.muted', tr('One file with everything except API keys. Keep it on another drive or in the cloud.'))),
              h('button.btn.btn-sm.btn-primary', { onclick: (e) => guard(e.currentTarget, backupNow) }, ic('download', 14), tr('Back up now'))),
            h('div.row', h('div.grow', h('div.h3', tr('Restore')), h('div.small.muted', tr('From a backup file, or from the data folder of another JobMech copy.'))),
              h('button.btn.btn-sm', { onclick: (e) => guard(e.currentTarget, () => bringOver({ replacing: true })) }, ic('upload', 14), tr('Restore'))),
            h('hr.divider'),
            dailyPanel(),
            h('hr.divider'),
            h('div.row', h('span.small.grow', tr('Trouble? The log file helps to find out why.')), h('button.btn.btn-sm.btn-ghost', { onclick: () => open(dir + '\\logs\\jobmech.log') }, tr('Open log'))))),
        h('div.section', h('div.h2', tr('About')),
          h('div.card.card-pad.col.gap-12',
            h('div.row', h('img', { src: 'assets/icon-256.png', width: 40, height: 40, alt: '' }), h('div', h('div.h3', 'JobMech ' + state.info.version), h('div.small.muted', tr('Tailored CVs and cover letters, formatted for the country you apply to.')))),
            updatePanel(shell),
            h('div.small.muted', tr('Reads PDF attachments with pdf.js (Mozilla, Apache 2.0). Window engine: Microsoft Edge WebView2.')))));
    }
  }

  mount(root, h('div.topbar', h('div.title.grow', h('div.display', tr('Settings')))), h('div.split', nav, body));
  go(ui.tab);
  return null;
}

export { mount$ as mount };
