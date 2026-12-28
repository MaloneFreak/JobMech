// Building blocks shared by several screens: the career-story editor with attachments,
// the personal details form and the portrait picker.
import { h, ic, toast, clear, field } from '../ui.js';
import { state, saveProfile, setPhoto, loadStoryDraft, saveStoryDraft, clearStoryDraft } from '../store.js';
import { extractText, normalizePhoto, ACCEPT } from '../extract.js';
import { debounce } from '../util.js';
import { tr } from '../i18n.js';

/**
 * The background as the user typed it last. What is not in memory yet is kept in a file of its own, so that leaving a
 * screen or closing the window loses nothing. Memory may have changed since then: text that was only added is added to
 * what it holds now, anything else waits for the user to decide, see offer().
 */
export async function typedStory() {
  const own = { story: null, base: state.memory.story };
  let other = '';
  const d = await loadStoryDraft().catch(() => null);
  if (d && d.story && d.story.trim() !== state.memory.story.trim()) {
    const [typed, base, mem] = [d.story, d.base, state.memory.story].map((x) => String(x || '').trim());
    const added = typed.startsWith(base) ? typed.slice(base.length).trim() : '';
    if (mem === base) own.story = d.story;
    else if (!added) other = d.story;
    else if (!mem.includes(added)) own.story = mem ? mem + '\n\n' + added : added;
  }
  const persist = debounce(async () => {
    const mine = own.story != null && own.story.trim() !== own.base.trim();
    try { await (mine ? saveStoryDraft({ story: own.story, base: own.base }) : clearStoryDraft()); } catch (e) { toast(tr('The last change could not be saved: ') + e.message, { type: 'bad' }); }
  }, 600);
  return {
    /** Asks once whether the text that does not go together with memory is wanted; `use` gets it. */
    offer(use) {
      if (other) toast(tr('Text you typed here earlier was never saved, and your memory has changed since.'), { type: 'info', ms: 15000, action: { label: tr('Use my text'), fn: use.bind(null, other) } });
      other = '';
    },
    get text() { return own.story ?? state.memory.story; },
    type(text) { own.story = text; persist(); },
    /** Memory was changed by something else than this text. */
    rebase() { own.base = state.memory.story; },
    /** The text has reached memory. */
    saved() { own.story = null; own.base = state.memory.story; persist(); return persist.flush(); },
    flush: () => persist.flush(),
  };
}

/** Textarea + "attach a file" zone. Attached files are read locally and appended as text. */
export function storyEditor({ value = '', onInput = () => {}, placeholder, examples = tr('an old CV, a cover letter, notes') } = {}) {
  const ta = h('textarea.textarea.selectable', {
    placeholder: placeholder || tr('Paste your CV here, or simply tell your story in your own words: where you worked, what you did there, what you studied, which tools and languages you know. Any language is fine.'),
    spellcheck: 'false',
  });
  ta.value = value;
  ta.addEventListener('input', () => onInput(ta.value));
  const chips = h('div.file-chips');
  const input = h('input', { type: 'file', accept: ACCEPT, multiple: true, style: { display: 'none' } });
  const zone = h('div.dropzone', ic('upload', 18), h('div.grow', h('b', tr('Attach a file')), tr` or drop it here: ${examples}`), h('span.tiny.muted', tr('PDF · Word · Markdown · text')));
  const attached = [];

  const renderChips = () => {
    clear(chips);
    for (const a of attached) {
      chips.appendChild(h('span.file-chip', ic('file', 12), a.name, h('button', {
        title: tr('Remove this file\'s text'),
        onclick: () => {
          const i = attached.indexOf(a);
          if (i >= 0) attached.splice(i, 1);
          ta.value = ta.value.replace(a.block, '').replace(/\n{3,}/g, '\n\n').trim();
          onInput(ta.value);
          renderChips();
        },
      }, ic('x', 12))));
    }
  };

  async function addFiles(files) {
    for (const f of files) {
      try {
        zone.classList.add('over');
        const r = await extractText(f);
        const block = `--- From ${r.name} ---\n${r.text}`;
        ta.value = (ta.value.trim() ? ta.value.trim() + '\n\n' : '') + block;
        attached.push({ name: r.name, block });
        onInput(ta.value);
        renderChips();
        toast(r.note || tr`Added the text of ${r.name}.`, { type: r.note ? 'info' : 'ok' });
      } catch (e) {
        toast(e.message || String(e), { type: 'bad' });
      } finally {
        zone.classList.remove('over');
      }
    }
  }

  zone.addEventListener('click', () => input.click());
  input.addEventListener('change', () => { addFiles([...input.files]); input.value = ''; });
  const over = (e) => { e.preventDefault(); e.stopPropagation(); zone.classList.add('over'); };
  const leave = (e) => { e.preventDefault(); zone.classList.remove('over'); };
  for (const el of [zone, ta]) {
    el.addEventListener('dragover', over);
    el.addEventListener('dragleave', leave);
    el.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); zone.classList.remove('over'); if (e.dataTransfer && e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]); });
  }

  return { textarea: ta, zone, chips, input, get value() { return ta.value; }, set value(v) { ta.value = v; }, addFiles };
}

/** Portrait box with upload and remove. */
export function photoPicker(onChange = () => {}) {
  const box = h('div.photo-box');
  const input = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', style: { display: 'none' } });
  const remove = h('button.btn.btn-sm.btn-ghost.btn-danger', ic('trash', 14), tr('Remove'));
  const draw = () => {
    clear(box);
    if (state.photo) box.appendChild(h('img', { src: state.photo, alt: tr('Your portrait') }));
    else box.appendChild(ic('user', 34));
    remove.style.display = state.photo ? '' : 'none';
  };
  input.addEventListener('change', async () => {
    const f = input.files[0];
    input.value = '';
    if (!f) return;
    try {
      await setPhoto(await normalizePhoto(f));
      draw();
      onChange();
      toast(tr('Portrait saved. It is only used where a photo is customary.'));
    } catch (e) { toast(e.message, { type: 'bad' }); }
  });
  remove.addEventListener('click', async () => {
    try { await setPhoto(''); } catch (e) { toast(tr('The last change could not be saved: ') + e.message, { type: 'bad' }); }
    draw(); onChange();
  });
  draw();
  const el = h('div.row-top.gap-16', box, input,
    h('div.col',
      h('div.h3', tr('Portrait photo')),
      h('div.small.muted', { style: { maxWidth: '330px' } }, tr('Used on CVs for countries where a photo is customary (Germany, Austria, Switzerland and others) and left out where it is not (United States, United Kingdom, Canada...).')),
      h('div.row', h('button.btn.btn-sm', { onclick: () => input.click() }, ic('image', 14), state.photo ? tr('Replace') : tr('Choose a photo')), remove)));
  return { el, draw };
}

const PROFILE_FIELDS = [
  ['fullName', tr('Name as it should appear on your documents'), tr('Alex Martin'), 2],
  ['headline', tr('Current role or status'), tr('Business student, Finance and Compliance'), 2],
  ['email', tr('Email'), tr('you@example.com'), 1],
  ['phone', tr('Phone'), '+49 151 2345678', 1],
  ['street', tr('Street and number'), tr('Musterstraße 12'), 1],
  ['postalCity', tr('Postal code and city'), tr('10115 Berlin'), 1],
  ['location', tr('City and country'), tr('Berlin, Germany'), 1],
  ['nationality', tr('Nationality'), tr('Brazilian'), 1],
  ['workPermit', tr('Work permit or visa status'), tr('Student residence permit, work allowed'), 1],
  ['birthDate', tr('Date of birth'), '', 1, 'date'],
  ['linkedin', 'LinkedIn', tr('linkedin.com/in/you'), 1],
  ['website', tr('Website or portfolio'), tr('github.com/you'), 1],
  ['languages', tr('Languages and levels'), tr('Portuguese (native), English (C2), German (B1)'), 2],
];

/** Personal details form. Saves by itself a moment after typing stops. */
export function profileForm(onSaved = () => {}) {
  const p = state.profile;
  const save = debounce(async () => {
    try { await saveProfile(); onSaved(); } catch (e) { toast(tr('The last change could not be saved: ') + e.message, { type: 'bad' }); }
  }, 500);
  const grid = h('div.grid-2');
  for (const [key, label, ph, span, type] of PROFILE_FIELDS) {
    const input = h('input.input', { type: type || 'text', placeholder: ph, value: p[key] || '', spellcheck: 'false' });
    input.addEventListener('input', () => { p[key] = input.value.trim(); save(); });
    const f = field(label, input);
    if (span === 2) f.style.gridColumn = '1 / -1';
    grid.appendChild(f);
  }
  return { el: grid, flush: () => save.flush() };
}
