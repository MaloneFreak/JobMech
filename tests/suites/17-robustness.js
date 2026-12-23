// What happens when things do not go to plan: files that are damaged or changed elsewhere, work that is cancelled or
// left halfway, answers that never arrive, two things at once. None of it may cost the user any of their work.
T.run('17-robustness', async () => {
  const { ok, eq, throws, waitFor, $, $$, byText, type, mod, sleep, toastText, dialogClick, menuClick } = T;
  const store = await mod('store.js');
  const host = await mod('host.js');
  const main = await mod('main.js');
  const util = await mod('util.js');
  const ui = await mod('ui.js');
  const client = await mod('ai/client.js');
  const pipeline = await mod('ai/pipeline.js');
  const { exportDocs } = await mod('docs/export.js');
  const { requests } = await mod('ai/mock.js');
  const engine = await mod('radar/engine.js');
  const src = await mod('radar/sources.js');
  const { state } = store;
  const base = `http://127.0.0.1:${window.__fakeAiPort}`;
  const out = state.info.dataDir + '\\dev-out';
  // a real Enter key also presses the button that has the focus, unless the page prevents it
  const press = (el, key) => { if (el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })) && key === 'Enter' && el.tagName === 'BUTTON') el.click(); };
  const clearToasts = () => $$('.toast').forEach((t) => t.remove());
  const readApp = (id) => host.store.readJson(`applications/${id}.json`);
  const insp = () => $('.inspector .insp-body');
  const tab = async (name) => { byText('.inspector .tabs button', name).click(); await sleep(40); };
  const settled = (p, ms) => Promise.race([Promise.resolve(p).then((v) => ({ v }), (e) => ({ e })), sleep(ms).then(() => null)]);

  $$('.onb').forEach((x) => x.remove());
  Object.assign(state.settings, { onboarded: true });
  Object.assign(state.settings.ai, { provider: 'mock' });
  state.settings.ai.models.mock = 'mock-writer';
  await store.saveSettings();
  await host.data.exportBackup(out + '\\before-17.zip');
  const pattern = await store.getApp(state.apps.find((a) => a.hasDocs).id);
  const make = async (title) => {
    const a = Object.assign(util.clone(pattern), { id: util.uid('app'), title, company: 'Robust GmbH', status: 'ready', history: [], exports: [], notes: '', memorySaved: true, interview: null });
    await store.saveApp(a);
    return a.id;
  };
  const openStudio = async (id) => { await main.navigate('studio', { id }); return waitFor(() => window.__studio && window.__studio.app.id === id && $('.studio .sheet-wrap') && window.__studio); };

  // ---- saving a moment later
  let ran = 0;
  const d = util.debounce(async () => { await sleep(20); ran++; }, 60);
  await d.flush();
  eq('nothing is saved again when nothing waits', ran, 0);
  d();
  await d.flush();
  eq('leaving a screen waits until the last change is saved', ran, 1);
  await sleep(90);
  eq('and saves it once', ran, 1);
  if (util.flushPending) { d(); await util.flushPending(); }
  eq('everything that waits can be saved at once, before the window closes', ran, 2);

  // ---- opening is not changing, and deleted stays deleted
  const gone = await make('Only looked at');
  const stamp = (await readApp(gone)).updatedAt;
  await sleep(15);
  await openStudio(gone);
  await main.navigate('applications');
  await sleep(60);
  eq('looking at an application does not count as a change', (await readApp(gone)).updatedAt, stamp);
  const st = await openStudio(gone);
  await tab('Job');
  type($('textarea', insp()), 'typed just before deleting');
  $('.studio-bar button[title="More"]').click();
  await menuClick('Delete this application');
  await dialogClick('Delete');
  await waitFor(() => !window.__studio);
  await sleep(700);
  eq('an application deleted in the studio stays deleted', [await host.store.exists(`applications/${gone}.json`), state.apps.some((a) => a.id === gone)], [false, false]);
  ok('the studio had been open', !!st);

  // ---- memory.md changed in another program while its tab is open
  await main.navigate('memory', { tab: 'story' });
  const elsewhere = store.serializeMemory().replace('## Career story\n', '## Career story\nWritten in another editor.\n');
  await host.store.write('memory.md', elsewhere);
  window.dispatchEvent(new Event('focus'));
  ok('a change made in another program shows up in the open tab', await waitFor(() => /^Written in another editor\./.test($('.split-body textarea').value), 1500), $('.split-body textarea').value.slice(0, 60));
  await main.navigate('applications');
  ok('and leaving the tab does not undo it', /Written in another editor\./.test(await host.store.read('memory.md')));
  await main.navigate('memory', { tab: 'story' });
  type($('.split-body textarea'), state.memory.story + '\nTyped a moment before leaving.');
  await main.navigate('applications');
  ok('what was typed is on disk when the next screen opens', /Typed a moment before leaving\./.test(await host.store.read('memory.md')));

  // ---- two clicks on the menu in a row
  await Promise.all([main.navigate('compose'), main.navigate('memory'), main.navigate('applications')]);
  await sleep(80);
  eq('the last screen asked for is the one that shows, alone', [$('#view .topbar .display').textContent, $$('#view .topbar').length, !!$('.compose')], ['Applications', 1, false]);

  // ---- dialogs
  let asked = ui.confirmDialog('Delete it?', 'Sure?', { ok: 'Delete', danger: true });
  await sleep(50);
  const box = $('.overlay .modal');
  eq('a dialog is announced as one', [box.getAttribute('role'), box.getAttribute('aria-modal'), !!box.getAttribute('aria-labelledby')], ['dialog', 'true', true]);
  const cancel = byText('.overlay .btn', 'Cancel');
  cancel.focus();
  press(cancel, 'Enter');
  await sleep(20);
  eq('Enter on Cancel cancels', await settled(asked, 500), { v: false });
  asked = ui.confirmDialog('First', 'a', { ok: 'Yes' });
  const upper = ui.confirmDialog('Second', 'b', { ok: 'Yes' });
  await sleep(50);
  press(document.activeElement, 'Enter');
  const answers = [await settled(asked, 100), await settled(upper, 100)];
  eq('with two dialogs open, Enter answers the upper one only', answers, [null, { v: true }]);
  $$('.overlay').forEach((o) => { const b = byText('.btn', 'Cancel', o); if (b) b.click(); });
  const opener = byText('.topbar button', 'New application');
  opener.focus();
  asked = ui.confirmDialog('Back?', 'c');
  await sleep(50);
  press(document.activeElement, 'Escape');
  await asked;
  ok('afterwards the keyboard is where it was', document.activeElement === opener);

  // ---- by keyboard
  const typed = await make('Opened by keyboard');
  await main.navigate('applications');
  const side = byText('.app-item', 'Opened by keyboard');
  const row = byText('.table tbody tr', 'Opened by keyboard');
  eq('applications can be reached with the Tab key', [side.tabIndex, row.tabIndex], [0, 0]);
  press(row, 'Enter');
  ok('and opened with Enter', await waitFor(() => window.__studio && window.__studio.app.id === typed, 2500));

  // ---- changes with AI, left halfway
  const id = await make('Changed by the AI');
  let s = await openStudio(id);
  byText('.studio-bar .seg button', 'Both').click();
  await tab('Refine');
  byText('.seg button', 'Cover letter', insp()).click();
  await sleep(60);
  ok('with both documents on screen the letter can be chosen', byText('.seg button.on', 'Cover letter', insp()) && !!byText('.quick button', 'Stronger opening', insp()), insp().textContent.slice(0, 200));
  byText('.seg button', 'CV', insp()).click();
  await sleep(60);
  const was = JSON.stringify((await readApp(id)).cv);
  clearToasts();
  requests.length = 0;
  type($('textarea', insp()), 'Make the profile one sentence');
  byText('.btn', 'Apply change', insp()).click();
  await sleep(120);
  await tab('Review');
  const again = byText('.btn', 'Humanize again', insp());
  if (!again.disabled) again.click();
  await sleep(120);
  eq('the AI does one thing at a time', requests.filter((r) => /^(refine|edit)/.test(r.task)).map((r) => r.task), ['refine-cv']);
  const stop = byText('.inspector button', 'Cancel');
  ok('a running change can be cancelled from every tab', !!stop);
  if (stop) stop.click();
  await sleep(900);
  eq('a cancelled change changes nothing', [JSON.stringify(s.app.cv) === was, JSON.stringify((await readApp(id)).cv) === was, s.app.history.length], [true, true, 0]);
  await tab('Refine');
  type($('textarea', insp()), 'Make the profile one sentence');
  byText('.btn', 'Apply change', insp()).click();
  await sleep(100);
  await main.navigate('applications');
  const later = await store.getApp(id);
  later.notes = 'written while the AI was busy';
  await store.saveApp(later);
  await sleep(900);
  eq('work that finishes after the screen was left does not overwrite newer changes', [(await readApp(id)).notes, JSON.stringify((await readApp(id)).cv) === was], ['written while the AI was busy', true]);

  // ---- writing again, stopped between the CV and the letter
  const half = await store.getApp(id);
  half.cv.summary = 'The version the user was happy with.';
  const before = JSON.stringify(half);
  const ctrl = new AbortController();
  const stopped = await settled(pipeline.generateDocuments(half, { signal: ctrl.signal, onStage: (stage, what) => { if (stage === 'letter' && what === 'run') ctrl.abort(); } }), 15000);
  eq('a rewrite that stops halfway leaves both documents as they were', [stopped && stopped.e && stopped.e.name, JSON.stringify(half) === before], ['AbortError', true]);
  const typing = util.clone(half);
  typing.cv.experience[0].bullets[0] = 'Hochmotiviert rund 120 Belege pro Woche geprüft';
  const p0 = pipeline.humanize(typing);
  await sleep(80);
  const path = Object.keys((await mod('humanizer.js')).textFields(typing)).find((k) => /Hochmotiviert /.test(util.deepGet(typing, k)));
  if (path) util.deepSet(typing, path, 'Rewritten by hand meanwhile');
  await p0;
  eq('what was changed by hand meanwhile wins over the editor', path ? util.deepGet(typing, path) : 'no such field', 'Rewritten by hand meanwhile');

  // ---- analysing the posting of an existing application once more
  const kept = await store.getApp(id);
  kept.status = 'applied';
  kept.extraNotes = 'I know the team from a fair.';
  kept.answers = [{ id: 'q1', q: 'Have you worked with SAP FI or CO, even as a user in a lecture or internship?', why: '', a: '', state: 'none' }, { id: 'q2', q: 'A question only the first analysis asked', why: '', a: 'With an answer worth keeping', state: 'answered' }, { id: 'q3', q: 'One that was skipped', why: '', a: '', state: 'skipped' }];
  await store.saveApp(kept);
  await main.navigate('compose', { id });
  byText('.actionbar button', 'Back').click();
  (await waitFor(() => byText('button', 'Analyze the job'))).click();
  await waitFor(() => /How you match/.test($('#view').textContent), 8000);
  const twice = await readApp(id);
  eq('status and notes survive a second analysis', [twice.status, twice.extraNotes], ['applied', 'I know the team from a fair.']);
  eq('so do the answers, also to questions that are not asked again', [twice.answers.find((a) => /SAP FI/.test(a.q)).state, (twice.answers.find((a) => /only the first/.test(a.q)) || {}).a, twice.answers.some((a) => /was skipped/.test(a.q)), new Set(twice.answers.map((a) => a.id)).size === twice.answers.length], ['none', 'With an answer worth keeping', false, true]);
  type($$('.tailor-main textarea').pop(), 'Typed right before leaving');
  await main.navigate('applications');
  eq('an answer typed right before leaving is saved', (await readApp(id)).extraNotes, 'Typed right before leaving');

  // ---- files that cannot be read
  clearToasts();
  await host.store.write('dev-out/half.json', '{"titles": ["Controlling"], "jobs": [');
  eq('a damaged file does not stop the program', await host.store.readJson('dev-out/half.json', 'fallback'), 'fallback');
  await host.store.readJson('dev-out/half.json', 'fallback');
  const copies = (await host.store.list('backups/damaged').catch(() => [])).filter((f) => /half/.test(f.name));
  eq('and is kept aside, once, before anything can overwrite it', [copies.length, copies[0] && await host.store.read('backups/damaged/' + copies[0].name)], [1, '{"titles": ["Controlling"], "jobs": [']);
  await host.store.write('applications/app_damaged.json', '{"id": "app_damaged", "title": "Cut o');
  await host.store.writeJson(`applications/${id}.json`, { ...await readApp(id), title: 'Renamed in the file' });
  await store.init();
  eq('the list follows the files, not an outdated index', [state.apps.some((a) => a.title === 'Renamed in the file'), state.apps.some((a) => a.id === 'app_damaged')], [true, false]);
  if (main.reportDamage) main.reportDamage();
  ok('the user is told which files could not be read, and where the copies are', /app_damaged\.json/.test(toastText()) && /half\.json/.test(toastText()) && /backups/.test(toastText()), toastText());
  ok('a damaged application stays on disk', await host.store.exists('applications/app_damaged.json'));
  clearToasts();
  await main.navigate('compose', { id: 'app_damaged' });
  ok('opening it says so instead of showing an empty form', await waitFor(() => /could not be opened/.test(toastText()) && $('#view .topbar .display').textContent === 'Applications', 2000), toastText());
  await host.store.remove('applications/app_damaged.json');

  // ---- saving documents twice
  const again2 = await store.getApp(id);
  const realFolder = host.dialog.folder;
  host.dialog.folder = async () => ({ cancelled: false, path: out + '\\twice' });
  try {
    const one = await exportDocs(again2, { kind: 'both', format: 'docx' });
    const size = async (rel) => ((await host.store.readBinary(rel)) || '').length;
    const rel = 'dev-out/twice/' + one.files[0].name;
    await host.store.writeBinary(rel, btoa('edited in Word since'));
    const mine = await size(rel);
    let done = null;
    exportDocs(again2, { kind: 'both', format: 'docx' }).then((r) => { done = { r }; }, (e) => { done = { e }; });
    ok('files that are already in the folder are not replaced without asking', await waitFor(() => /already in this folder/.test(($('.overlay') || {}).textContent || ''), 2500));
    await dialogClick('Keep both');
    await waitFor(() => done, 5000);
    eq('both versions can be kept', [await size(rel) === mine, done.r && done.r.files.every((f) => / \(2\)\.docx$/.test(f.name))], [true, true]);
    exportDocs(again2, { kind: 'both', format: 'docx' }).then((r) => { done = { r }; });
    done = null;
    await waitFor(() => $('.overlay'), 2500);
    await dialogClick('Cancel');
    eq('cancelling saves nothing', [await waitFor(() => done, 2000), await host.store.exists(rel.replace('.docx', ' (3).docx'))], [{ r: null }, false]);
  } finally { host.dialog.folder = realFolder; $$('.overlay').forEach((o) => o.remove()); }

  // ---- the network
  const ai = util.clone(state.settings.ai);
  try {
    state.settings.ai.endpoints.custom = base + '/v1';
    state.settings.ai.provider = 'custom';
    state.settings.ai.models.custom = 'fake-drop';
    const status = [];
    const r = await settled(client.chat({ system: 's', user: 'u', onStatus: (m) => status.push(m) }), 12000);
    ok('a connection that breaks is tried again', r && r.v && JSON.parse(r.v.text).call === 2 && status.some((m) => /Trying again in/.test(m)), [r && r.e && r.e.message, status]);
    const c = new AbortController();
    const p = host.http({ url: base + '/v1/chat/completions', method: 'POST', body: JSON.stringify({ model: 'fake-slow' }), signal: c.signal });
    c.abort();
    const t = performance.now();
    const res = await settled(p, 6000);
    ok('a request can be cancelled the moment it starts', res && res.e && res.e.name === 'AbortError' && performance.now() - t < 3000, res);
    await host.secrets.set('custom', 'test-key-123', '127.0.0.1');
    await throws('a key does not follow a redirect to another address', async () => { const x = await host.http({ url: `${base}/redirect/${encodeURIComponent(base.replace('127.0.0.1', 'localhost') + '/echo')}`, headers: { 'x-api-key': '{{secret}}' }, secret: 'custom' }); return x; }, /forwards to another address/);
    const free = await settled(host.http({ url: `${base}/redirect/${encodeURIComponent(base + '/echo')}` }), 6000);
    ok('without a key, redirects are followed as usual', free && free.v && free.v.status === 200, free);
  } finally {
    client.resetRateState();
    await host.secrets.remove('custom').catch(() => {});
    state.settings.ai = ai;
    await store.saveSettings();
  }
  let calls = 0;
  const real = Object.getOwnPropertyDescriptor(src.ENDPOINTS, 'adzuna');
  Object.defineProperty(src.ENDPOINTS, 'adzuna', { configurable: true, get: () => `${base}/radar/${++calls > 1 ? 'day1/down' : 'day1'}/adzuna` });
  await host.secrets.set('radar-adzuna', 'k', '127.0.0.1');
  const profile = { country: 'de', titles: ['Controlling', 'Buchhaltung'], also: [], places: [], anywhere: true, sources: { adzunaId: 'id-42' } };
  const part = await settled(src.READ.adzuna({ profile, days: 7, signal: null, onProgress() {}, spend: (x, n) => n }), 8000);
  Object.defineProperty(src.ENDPOINTS, 'adzuna', real);
  await host.secrets.remove('radar-adzuna');
  ok('a job board that fails halfway keeps what it had already found', part && part.e && /error 503/.test(part.e.message) && (part.e.jobs || []).length > 0, part && part.e && [part.e.message, (part.e.jobs || []).length]);

  // ---- nothing on a page may run code that did not come with the program
  const probe = document.createElement('div');
  probe.innerHTML = '<img src="x:none" onerror="window.__injected = 1">';
  document.body.appendChild(probe);
  const inline = document.createElement('script');
  inline.textContent = 'window.__injected = 2';
  document.body.appendChild(inline);
  await sleep(120);
  eq('text that turns into markup cannot run code', window.__injected, undefined);
  probe.remove(); inline.remove();

  // ---- the move from JobMech 1 breaks off halfway (power cut), and the program is started again
  await host.store.write('dev-out/v1/profile.json', JSON.stringify({ setupCompleted: true, fullName: 'Half Way', title: 'Analyst', aiProvider: 'groq', aiModel: 'some-model', apiKey: '', nationality: 'Dutch/EU citizen' }));
  await host.store.write('dev-out/v1/backup-v1/profile.json', await host.store.read('dev-out/v1/profile.json'));
  await host.store.write('dev-out/v1/profile.json', JSON.stringify({ ...store.defaultProfile(), fullName: 'Half Way', nationality: 'Dutch' }));
  await host.store.write('dev-out/v1/memory.md', '# JobMech Candidate Memory Bank\n\n## Base CV & Natural Language Career Story\nFive years in Utrecht.\n');
  await host.store.write('dev-out/v1/applications.json', JSON.stringify([{ name: 'Analyst @ Old Corp', countryCode: 'NL', docLanguage: 'Dutch', cv: { experience: [{ role: 'Analyst', company: 'Old Corp', bullets: ['Built reports'] }] }, coverLetter: { paragraphs: ['Hello.'] } }]));
  await host.data.importFrom(out + '\\v1');
  await store.init();
  eq('the move is finished on the next start', [state.settings.ai.provider, state.settings.onboarded, state.profile.fullName, state.apps.map((a) => a.title), /Five years in Utrecht/.test(state.memory.story), await host.store.exists('applications.json')], ['groq', true, 'Half Way', ['Analyst'], true, false]);
  await host.data.importFrom(out + '\\before-17.zip');
  await store.init();
  ok('the original data is back', state.apps.some((a) => a.id === pattern.id) && state.settings.ai.provider === 'mock', state.apps.map((a) => a.title));
  await main.navigate('compose');
  clearToasts();
  await sleep(30);
});
