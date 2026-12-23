// Backing up the data folder and bringing data in: from a backup file, or from the data folder of
// another JobMech copy (an older version, another PC, a JobMech 1 folder).
import { state, saveSettings } from '../store.js';
import { dailyBackup } from '../daily.js';
import { h, ic, modal, toast, mount, switchEl } from '../ui.js';
import { dialog, data, fs } from '../host.js';
import { isoDate, flushPending, relTime, shortDate } from '../util.js';
import { stopSearch } from '../radar/engine.js';
import { tr, locale } from '../i18n.js';

/** Asks where to save, writes one .zip with everything except API keys. Returns the result or null. */
export async function backupNow() {
  const r = await dialog.save({
    title: tr('Save a backup of your JobMech data'), defaultName: `JobMech-backup-${isoDate()}.zip`,
    ext: 'zip', filterName: tr('JobMech backup'), dir: state.info.documentsDir,
  });
  if (r.cancelled) return null;
  const res = await data.exportBackup(r.path);
  const name = r.path.split('\\').pop();
  toast(res.files === 1 ? tr`Backup saved: ${res.files} file in ${name}.` : tr`Backup saved: ${res.files} files in ${name}.`, {
    action: { label: tr('Show in folder'), fn: () => fs.reveal(r.path).catch(() => {}) }, ms: 8000,
  });
  return res;
}

/**
 * Lets the user pick a backup file or a data folder and replaces the current data with it.
 * The page reloads afterwards, so the caller only sees `false` (cancelled or failed).
 */
export async function bringOver({ replacing = true } = {}) {
  const body = h('div.col.gap-12',
    h('p.soft', { style: { lineHeight: '1.55' } }, replacing
      ? tr('Your profile, memory, applications and settings are replaced by what you choose. A copy of the current state is saved to the "backups" folder first.')
      : tr('Used JobMech before? Bring your profile, memory and applications over.')),
    h('div.notice', ic('info', 16), h('div',
      h('div', h('b', tr('A backup file: ')), tr('the .zip made with "Back up now".')),
      h('div.mt-4', h('b', tr('A data folder: ')), tr('the "data" folder of another JobMech copy. Folders written by JobMech 1 are converted.')),
      h('div.mt-4', tr('API keys are never in a backup file. From a data folder on this PC they come along, unless a key for the same engine is already saved here.')))));
  const choice = await modal({
    title: replacing ? tr('Restore your data') : tr('Bring over your JobMech data'),
    body,
    actions: [{ label: tr('Cancel'), value: null }, { label: tr('Choose a data folder'), value: 'folder' }, { label: tr('Choose a backup file'), value: 'zip', primary: true }],
  });
  if (!choice) return false;
  let path = '';
  if (choice === 'zip') {
    const r = await dialog.open({ title: tr('Choose a JobMech backup'), ext: 'zip', filterName: tr('JobMech backup'), dir: state.info.documentsDir });
    if (r.cancelled) return false;
    path = r.path;
  } else {
    const r = await dialog.folder({ title: tr('Choose the "data" folder of your other JobMech copy') });
    if (r.cancelled) return false;
    path = r.path;
  }
  return takeOver(path);
}

/** Replaces the data with what is in `path` and loads the page again. Returns false when that failed. */
async function takeOver(path) {
  try {
    await stopSearch();                   // a search that ends later would write its results into the new data
    await flushPending();
    await data.importFrom(path);
  } catch (e) {
    toast(e.message || String(e), { type: 'bad' });
    return false;
  }
  location.reload();
  return true;
}

/** The daily backup: the switch, when the last one was made, going back to one of them, and a second folder. */
export function dailyPanel() {
  const el = h('div.col.gap-12');
  const guarded = (fn) => async (e) => { const b = e.currentTarget; b.disabled = true; try { await fn(); } catch (err) { toast(err.message || String(err), { type: 'bad' }); } finally { b.disabled = false; } };
  const paint = async () => {
    const [list, { folder }] = await Promise.all([data.backups(), data.backupFolder()]);
    const daily = list.filter((b) => b.daily);
    const on = state.settings.backup.daily;
    mount(el,
      h('div.row', h('div.grow', switchEl(on, async (v) => { state.settings.backup.daily = v; await saveSettings(); await paint(); }, tr('Make a backup every day by itself')),
        h('div.small.muted.mt-4', daily.length ? tr`Last one: ${relTime(daily[0].modified)}. The last seven days are kept, and one of each month before.` : on ? tr('The first one is made shortly after the start.') : tr('Switched off: only "Back up now" makes a backup.'))),
        list.length ? h('button.btn.btn-sm', { onclick: guarded(() => goBack(list)) }, ic('history', 14), tr('Go back to a day')) : null),
      h('div.row', h('div.grow', h('div.small', folder ? tr('A copy of each goes to:') : tr('A backup on the same drive is lost with it. Choose a second folder, on another drive or in the cloud.')), folder ? h('div.mono.tiny.selectable.ellipsis', folder) : null),
        folder ? h('button.btn.btn-sm.btn-ghost', { onclick: guarded(async () => { await data.backupFolder('clear'); await paint(); }) }, tr('Stop copying')) : null,
        h('button.btn.btn-sm', { onclick: guarded(async () => {
          const r = await data.backupFolder('choose', { title: tr('Choose the folder for the second copy') });
          if (r.cancelled) return;
          const done = on ? await dailyBackup() : null;
          if (done && done.copy.problem) toast(tr`The copy could not be written: ${done.copy.problem}`, { type: 'bad' });
          else if (done && done.copy.path) toast(tr('The second copy is in place.'));
          await paint();
        }) }, ic('folder', 14), folder ? tr('Change') : tr('Choose a folder'))));
  };
  paint().catch((e) => mount(el, h('div.small.muted', e.message)));
  return el;
}

async function goBack(list) {
  let chosen = list[0].path;
  const when = (b) => { const d = new Date(b.modified); return `${d.toLocaleDateString(locale(), { weekday: 'short' })} ${shortDate(b.modified)}, ${d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}`; };
  const rows = h('div.col.gap-8', { style: { maxHeight: '300px', overflowY: 'auto', padding: '2px' } }, list.map((b, i) => {
    const input = h('input', { type: 'radio', name: 'backup', onchange: () => { chosen = b.path; } });
    input.checked = i === 0;
    return h('label.check', input, h('span', when(b)), h('span.small.muted', `${b.daily ? tr('daily backup') : tr('before a restore')} · ${Math.max(1, Math.round(b.size / 1024)).toLocaleString(locale())} KB`));
  }));
  const ok = await modal({ title: tr('Go back to a day'), body: h('div.col.gap-12', h('p.soft', { style: { lineHeight: '1.55' } }, tr('Your profile, memory, applications and settings become what they were then. A copy of the current state is saved first.')), rows),
    actions: [{ label: tr('Cancel'), value: false }, { label: tr('Go back'), value: true, primary: true }] });
  if (ok) await takeOver(chosen);
}

/** One sentence saying where the data lives and what that means. */
export function dataPlaceText() {
  const mode = state.info.dataMode;
  if (mode === 'portable') return tr('Portable copy: the data folder sits next to the program, so only this copy of JobMech uses it.');
  if (mode === 'custom') return tr('This window was started with its own data folder.');
  return tr('Stored in your Windows user profile: every JobMech version on this PC finds it here, wherever the program is unzipped.');
}
