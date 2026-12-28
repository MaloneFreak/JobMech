// Memory: everything JobMech knows about you. Profile, career story, verified facts and known gaps,
// all kept in data/memory.md so you (or any other AI tool) can read and edit it. The writing style tab
// holds a text of your own (data/writing-sample.md) that shows how you write; no facts are taken from it.
import { state, subscribe, saveMemory, saveRawMemory, missingHeadings, saveSettings, serializeMemory, reloadMemory, reloadSample, saveSample, activeSample } from '../store.js';
import { MIN_WORDS, styleExcerpt, styleStats } from '../style.js';
import { h, ic, mount, clear, toast, confirmDialog, promptDialog, switchEl, busy } from '../ui.js';
import { storyEditor, photoPicker, profileForm } from './parts.js';
import { tidyMemory } from '../ai/pipeline.js';
import { readiness } from '../ai/client.js';
import { addGaps } from '../store.js';
import { fs } from '../host.js';
import { uid, isoDate, debounce, unsaved } from '../util.js';
import { tr, locale } from '../i18n.js';

const BY_HAND = 'Added by hand';        // stored in memory.md like this in every language, translated when shown

export async function mount$(root, params) {
  await reloadMemory().catch(() => {});
  await reloadSample().catch(() => {});
  const ui = { tab: params.tab || 'profile' };
  const nav = h('div.subnav');
  const body = h('div.split-body');
  let leave = null;
  let reread = null;              // what the open tab does when memory.md was changed in another program
  const off = subscribe((what) => { if (what === 'memory' && reread) reread(); });
  const failed = (e) => toast(tr('The last change could not be saved: ') + ((e && e.message) || e), { type: 'bad' });

  const keep = async () => { try { await saveMemory(); return true; } catch (e) { failed(e); return false; } };

  const tabs = [
    ['profile', 'user', tr('Profile')],
    ['story', 'fileText', tr('Career story')],
    ['facts', 'check', tr('Facts and gaps')],
    ['style', 'edit', tr('Writing style')],
    ['file', 'file', 'memory.md'],
  ];

  function drawNav() {
    mount(nav, tabs.map(([id, icon, label]) => h('button' + (ui.tab === id ? '.on' : ''), { onclick: () => go(id) }, ic(icon, 16), label,
      id === 'facts' && (state.memory.facts.length + state.memory.gaps.length) ? h('span.n', String(state.memory.facts.length + state.memory.gaps.length)) : null,
      id === 'style' && activeSample() ? h('span.n', tr('on')) : null)));
  }

  async function go(id) {
    if (leave) { await leave(); leave = null; }
    reread = null;
    ui.tab = id;
    drawNav();
    clear(body);
    ({ profile, story, facts, style, file })[id]();
  }

  function profile() {
    const saved = h('span.tiny.muted');
    const form = profileForm(() => { saved.textContent = tr('Saved'); setTimeout(() => { saved.textContent = ''; }, 1500); });
    const photo = photoPicker();
    leave = () => form.flush();
    mount(body,
      h('div.section', h('div.row', h('div.h2', tr('About you')), saved), h('div.desc', tr('These details head your documents. JobMech shows or hides each one according to the country: a date of birth appears on a German CV, never on an American resume.')),
        h('div.card.card-pad', form.el)),
      h('div.section', h('div.card.card-pad', photo.el)));
  }

  function story() {
    const status = h('span.tiny.muted');
    const ed = storyEditor({ value: state.memory.story, onInput: () => { status.textContent = tr('Not saved'); save(); } });
    let typed = false;
    ed.textarea.addEventListener('input', () => { typed = true; });
    const save = debounce(async () => {
      typed = false;
      state.memory.story = ed.value.trim();
      try { await saveMemory(); status.textContent = tr('Saved'); } catch (e) { typed = true; failed(e); }
    }, 900);
    leave = () => save.flush();
    reread = () => { if (!typed && ed.value.trim() !== state.memory.story) ed.value = state.memory.story; };
    ed.textarea.style.minHeight = '340px';
    mount(body,
      h('div.section', h('div.row', h('div.h2', tr('Career story')), status),
        h('div.desc', tr('The raw material for every application: paste CVs, old cover letters, or write freely. It does not need to be tidy or in one language. JobMech picks what fits each job and never sends this text anywhere except to the AI engine you chose.')),
        h('div.col', ed.textarea, ed.zone, ed.chips, ed.input)));
  }

  function facts() {
    const list = h('div.col');
    const gapsEl = h('div.gapchips');

    reread = () => { drawFacts(); drawGaps(); drawNav(); };
    const drawFacts = () => {
      const fs_ = state.memory.facts;
      if (!fs_.length) { mount(list, h('div.small.muted', tr('Nothing yet. When you answer questions for a job, the answers are kept here so you are never asked twice.'))); return; }
      mount(list, fs_.map((f) => {
        const edit = h('button.btn.btn-icon.btn-sm.btn-ghost', { title: tr('Edit') }, ic('edit', 14));
        const del = h('button.btn.btn-icon.btn-sm.btn-ghost', { title: tr('Delete') }, ic('trash', 14));
        edit.addEventListener('click', async () => {
          const v = await promptDialog(tr('Edit fact'), { value: f.fact || f.a, multiline: true, hint: f.q ? tr`Asked: ${f.q}` : '' });
          if (v == null || !v.trim()) return;                  // an empty fact says nothing: there is a button to delete it
          if (f.fact || !f.q) f.fact = v.trim(); else f.a = v.trim();
          await keep(); drawFacts();
        });
        del.addEventListener('click', async () => {
          state.memory.facts = state.memory.facts.filter((x) => x !== f);
          await keep(); drawFacts(); drawNav();
        });
        return h('div.fact',
          h('div.f', f.fact || f.a), h('div.row.gap-4', edit, del),
          f.q ? h('div.ctx', f.fact ? tr`Asked: ${f.q} Answered: ${f.a}` : tr`Asked: ${f.q}`) : null,
          h('div.src', [f.label === BY_HAND ? tr('Added by hand') : f.label, f.date].filter(Boolean).join(' · ')));
      }));
    };

    const drawGaps = () => {
      mount(gapsEl, state.memory.gaps.length
        ? state.memory.gaps.map((g) => h('span.gapchip', g, h('button', { title: tr('Remove'), onclick: async () => { state.memory.gaps = state.memory.gaps.filter((x) => x !== g); await keep(); drawGaps(); drawNav(); } }, ic('x', 12))))
        : h('div.small.muted', tr('Nothing yet. When you say "I don\'t have this" to a question, it is listed here.')));
    };

    const addFact = h('button.btn.btn-sm', ic('plus', 14), tr('Add a fact'));
    addFact.addEventListener('click', async () => {
      const v = await promptDialog(tr('Add a fact'), { multiline: true, placeholder: tr('For example: At Accenture I trained two new colleagues on the SAP invoice workflow.'), ok: tr('Add') });
      if (!v || !v.trim()) return;
      state.memory.facts.push({ id: uid('f'), label: BY_HAND, date: isoDate(), fact: v.trim(), q: '', a: '' });
      await keep(); drawFacts(); drawNav();
    });
    const addGap = h('button.btn.btn-sm', ic('plus', 14), tr('Add a gap'));
    addGap.addEventListener('click', async () => {
      const v = await promptDialog(tr('Something you do not have'), { placeholder: tr('For example: No experience with SAP FI/CO'), ok: tr('Add') });
      if (!v || !v.trim()) return;
      addGaps([v.trim()]);
      await keep(); drawGaps(); drawNav();
    });

    const raw = state.memory.facts.filter((f) => !f.fact && (f.q || f.a)).length;
    const tidy = h('button.btn.btn-sm', ic('wand', 14), raw === 1 ? tr`Tidy ${raw} raw answer with AI` : tr`Tidy ${raw} raw answers with AI`);
    tidy.addEventListener('click', async () => {
      const ready = await readiness();
      if (!ready.ok) { toast(ready.reason, { type: 'bad' }); return; }
      busy(tidy, true, tr(' Tidying'));
      try {
        const r = await tidyMemory({});
        const ng = addGaps(r.gaps || []);
        await saveMemory();
        toast((r.facts === 1 ? tr`Rewrote ${r.facts} answer as clear facts` : tr`Rewrote ${r.facts} answers as clear facts`) + (!ng ? '' : ng === 1 ? tr` and found ${ng} gap` : tr` and found ${ng} gaps`) + '.');
        go('facts');
      } catch (e) { toast(e.message, { type: 'bad' }); busy(tidy, false); }
    });

    mount(body,
      h('div.section', h('div.row', h('div.h2.grow', tr('Verified facts')), raw ? tidy : null, addFact),
        h('div.desc', tr('Things you confirmed while preparing applications. The AI may use them in any future CV or letter.')), list),
      h('div.section', h('div.row', h('div.h2.grow', tr('Known gaps')), addGap),
        h('div.desc', tr('Skills and experience you told JobMech you do not have. They are never claimed in a document, and you are not asked about them again.')), gapsEl));
    drawFacts(); drawGaps();
  }

  function style() {
    const saved = h('span.tiny.muted');
    const verdict = h('div');
    const excerpt = h('div.small.soft.selectable.passages');
    const shown = h('details.mt-8', h('summary.small', tr('Show the passages the AI gets to see')), excerpt);
    const ed = storyEditor({
      value: state.sample,
      placeholder: tr('Paste something you wrote yourself, without AI: a report, an essay, a long email, an old cover letter. A page or more works best. Any language is fine.'),
      examples: tr('a report, an essay, an old cover letter'),
      onInput: () => { saved.textContent = tr('Not saved'); save(); },
    });
    const draw = () => {
      const s = styleStats(ed.value);
      const on = state.settings.ai.matchStyle !== false;
      const note = (cls, icon, ...text) => mount(verdict, h('div.notice' + cls, ic(icon, 16), h('div', text)));
      if (!ed.value.trim()) note('', 'info', tr('Nothing here yet. Without a sample, JobMech writes plainly and leaves out what sounds like AI.'));
      else if (!s.enough) note('.warn', 'alert', h('b', tr('Not enough to go by yet. ')), tr`JobMech found ${s.words} words of running text and needs at least ${MIN_WORDS}. Headings, lists and most of a CV do not show how you write.`);
      else if (!on) note('', 'info', h('b', tr('Switched off. ')), tr('The sample is kept but not used.'));
      else note('.ok', 'check', h('b', tr('New documents will follow your style. ')), tr`Learning from ${s.words.toLocaleString(locale())} words, about ${s.perSentence} per sentence. For documents you already have, open them and choose "Humanize again" under Review.`);
      excerpt.textContent = s.enough ? styleExcerpt(ed.value) : '';
      shown.style.display = s.enough ? '' : 'none';
      drawNav();
    };
    const save = debounce(async () => {
      try { await saveSample(ed.value); saved.textContent = tr('Saved'); draw(); } catch (e) { failed(e); }
    }, 700);
    leave = () => save.flush();
    ed.textarea.style.minHeight = '260px';
    const use = switchEl(state.settings.ai.matchStyle !== false, async (v) => { state.settings.ai.matchStyle = v; await saveSettings(); draw(); }, tr('Write my CVs and cover letters in this style'));
    mount(body,
      h('div.section', h('div.row', h('div.h2', tr('Writing style')), saved),
        h('div.desc', tr('Add a text you wrote yourself and your documents will sound more like you: similar sentence length, similar words, the same directness. Only the style is used. Facts still come from your career story, and stock phrases and dashes stay out.')),
        h('div.col', use, ed.textarea, ed.zone, ed.chips, ed.input, verdict)),
      h('div.section',
        h('div.tiny.muted', tr('The full text stays on this computer. With each writing request, only a few passages go to the AI engine you chose, without sentences that contain an email address, a phone number or a link.')), shown));
    draw();
  }

  function file() {
    const path = state.info.dataDir + '\\memory.md';
    const ta = h('textarea.textarea.selectable.mono', { style: { minHeight: '330px', fontSize: '12px' }, spellcheck: 'false' });
    ta.value = serializeMemory();
    let was = ta.value;
    const put = async () => {
      const lost = missingHeadings(ta.value);
      if (lost.length) { toast(tr`Nothing was saved, because the text below these headings would be lost: ${lost.join(', ')}. Put them back, each on a line of its own.`, { type: 'bad' }); return false; }
      try { await saveRawMemory(ta.value); await saveMemory(); } catch (e) { failed(e); return false; }
      ta.value = was = serializeMemory();
      unsaved.delete(ask);
      drawNav();
      toast(tr('memory.md saved.'));
      return true;
    };
    // Unlike the other tabs, this one is only saved with its button.
    const ask = async () => {
      if (ta.value === was) return;
      if (await confirmDialog(tr('Save your changes to memory.md?'), tr('You changed the text of the memory file and have not saved it.'), { ok: tr('Save'), cancel: tr('Discard'), must: true }) && !(await put())) {
        await navigator.clipboard.writeText(ta.value).then(() => toast(tr('Your text is in the clipboard, so that you can paste it again.'), { type: 'info', ms: 12000 })).catch(() => {});
      }
      was = ta.value;
      unsaved.delete(ask);
    };
    ta.addEventListener('input', () => { if (ta.value === was) unsaved.delete(ask); else unsaved.add(ask); });
    leave = ask;
    reread = () => { if (ta.value === was) ta.value = was = serializeMemory(); };
    const saveBtn = h('button.btn.btn-primary.btn-sm', ic('save', 14), tr('Save changes'));
    saveBtn.addEventListener('click', async () => {
      const ok = await confirmDialog(tr('Replace memory with this text?'), tr('JobMech will re-read the file. Keep the four "##" headings so it can find each part. The Profile block is rewritten from the Profile tab.'), { ok: tr('Save') });
      if (!ok) return;
      await put();
    });
    const auto = switchEl(state.settings.memory.autoSave !== false, async (v) => { state.settings.memory.autoSave = v; await saveSettings(); }, tr('Always save new answers to memory'));
    mount(body,
      h('div.section', h('div.h2', tr('The memory file')),
        h('div.desc', tr('One plain Markdown file holds everything on this screen. It is easy to back up, and easy for any AI assistant to read.')),
        h('div.card.card-pad.col.gap-12',
          h('div.row', h('span.mono.small.selectable.grow.ellipsis', path),
            h('button.btn.btn-sm', { onclick: () => fs.open(path).catch((e) => toast(e.message, { type: 'bad' })) }, ic('external', 14), tr('Open')),
            h('button.btn.btn-sm', { onclick: () => fs.reveal(path).catch((e) => toast(e.message, { type: 'bad' })) }, ic('folder', 14), tr('Show in folder'))),
          auto,
          h('div.tiny.muted', tr('When this is on, the "Save my answers to memory" switch is already ticked for every new application.')))),
      h('div.section', h('div.row', h('div.h2.grow', tr('Edit as text')), saveBtn), ta));
  }

  mount(root,
    h('div.topbar', h('div.title.grow', h('div.display', tr('Memory')), h('div.small.muted.mt-4', tr('What JobMech knows about you. It stays on this computer.')))),
    h('div.split', nav, body));
  drawNav();
  await go(ui.tab);
  return async () => { off(); if (leave) await leave(); };
}

export { mount$ as mount };
