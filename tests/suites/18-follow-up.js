// What JobMech does after a document is written: a backup a day, dates and reminders, the trash, going on after a run
// that broke off, messages to the employer, the statistics and the table for Excel, and notifications.
T.run('18-follow-up', async () => {
  const { ok, eq, throws, waitFor, $, $$, byText, type, mod, sleep, toastText, dialogClick, menuClick } = T;
  const store = await mod('store.js');
  const host = await mod('host.js');
  const main = await mod('main.js');
  const util = await mod('util.js');
  const daily = await mod('daily.js');
  const tracker = await mod('tracker.js');
  const pipeline = await mod('ai/pipeline.js');
  const { runGeneration } = await mod('views/generate.js');
  const engine = await mod('radar/engine.js');
  const { requests, failNext } = await mod('ai/mock.js');
  const { AiError } = await mod('ai/client.js');
  const { state } = store;
  const out = state.info.dataDir + '\\dev-out';
  const clearToasts = () => $$('.toast').forEach((t) => t.remove());
  const readApp = (id) => host.store.readJson(`applications/${id}.json`);
  const today = util.isoDate();
  const inDays = (n) => util.addDays(today, n);

  $$('.onb').forEach((x) => x.remove());
  Object.assign(state.settings, { onboarded: true });
  Object.assign(state.settings.ai, { provider: 'mock' });
  state.settings.ai.models.mock = 'mock-writer';
  await store.saveSettings();
  const pattern = await store.getApp(state.apps.find((a) => a.hasDocs).id);
  for (const a of [...state.apps]) await store.removeApp(a.id);
  await store.emptyTrash();
  const make = async (title, extra = {}) => {
    const a = Object.assign(util.clone(pattern), { id: util.uid('app'), title, company: 'Follow GmbH', country: 'DE', language: 'de', status: 'ready', appliedAt: '', followUpAt: '', interviewAt: '', trail: [], jobType: '', messages: undefined, history: [], exports: [], notes: '', memorySaved: true, interview: null }, extra);
    await store.saveApp(a);
    return a;
  };

  // ---------------------------------------------------------------- a backup a day
  const zips = async () => (await host.store.list('backups')).map((f) => f.name).filter((n) => /^auto-/.test(n)).sort();
  const todayZip = `auto-${today.replace(/-/g, '')}.zip`;
  const first = await daily.dailyBackup();
  eq('the first call of a day writes a backup', [first.made, await zips()], [true, [todayZip]]);
  const inside = [...util.unzip(util.base64ToBytes(await host.store.readBinary('backups/' + todayZip))).keys()];
  ok('with everything a backup holds, and no backups inside', inside.includes('settings.json') && inside.includes('memory.md') && !inside.some((n) => /^backups\//.test(n)), inside);
  eq('the second call of the day does nothing', (await daily.dailyBackup()).made, false);
  // two weeks of old backups, and three months before that
  const old = [...Array.from({ length: 10 }, (_, i) => inDays(-1 - i)), '2025-03-03', '2025-03-28', '2025-04-02', '2025-05-05'].map((d) => `auto-${d.replace(/-/g, '')}.zip`);
  for (const n of old) await host.store.writeBinary('backups/' + n, btoa('PK'));
  await host.store.remove('backups/' + todayZip);
  await sleep(1100);
  await store.saveSettings();
  await daily.dailyBackup();
  const kept = await zips();
  ok('the last seven days are kept, and of the time before one a month', old.slice(0, 6).every((n) => kept.includes(n)) && kept.includes(todayZip) && ['auto-20250328.zip', 'auto-20250402.zip', 'auto-20250505.zip'].every((n) => kept.includes(n)) && !kept.includes('auto-20250303.zip'), kept);
  for (const n of kept) if (n !== todayZip) await host.store.remove('backups/' + n);
  await host.store.writeBinary('backups/' + old[0], await host.store.readBinary('backups/' + todayZip));
  await host.store.remove('backups/' + todayZip);
  await sleep(50);
  eq('nothing changed since the last backup: no new one', [(await host.data.autoBackup()).made, await zips()], [false, [old[0]]]);
  state.settings.backup.daily = false;
  eq('switched off, nothing happens', await daily.dailyBackup(), null);
  state.settings.backup.daily = true;
  await sleep(1100);
  await store.saveSettings();
  await host.store.write('dev-out/second/readme.txt', 'the second folder');
  eq('the second folder is remembered', (await host.data.backupFolder('choose', { path: out + '\\second' })).folder, out + '\\second');
  const both = await daily.dailyBackup();
  const second = (await host.store.list('dev-out/second')).map((f) => f.name);
  ok('and gets a copy with the name of this PC', both.made && both.copy.copied && second.some((n) => new RegExp(`^JobMech-[A-Za-z0-9-]+-${today.replace(/-/g, '')}\\.zip$`).test(n)), [both, second]);
  eq('once', (await daily.dailyBackup()).copy.copied, false);
  ok('a folder that is away is reported and stops nothing', await (async () => {
    await host.data.backupFolder('choose', { path: out + '\\unplugged' });
    const r = await daily.dailyBackup();
    return r && /not there at the moment/.test(r.copy.problem);
  })());
  await throws('the page cannot read or set the folder behind the back of the dialog', () => host.store.write('backup-folder.txt', 'C:\\Windows'), /./);
  eq('it can be forgotten', (await host.data.backupFolder('clear')).folder, '');
  await main.navigate('settings', { tab: 'data' });
  ok('Settings shows the last backup and offers the days to go back to', await waitFor(() => /Last one: just now/.test($('.split-body').textContent) && byText('.split-body .btn', 'Go back to a day')), $('.split-body').textContent.slice(0, 600));
  byText('.split-body .btn', 'Go back to a day').click();
  await waitFor(() => $('.overlay'));
  ok('with the daily ones and those made before a restore', $$('.overlay label.check').length === (await host.data.backups()).length && /daily backup/.test($('.overlay').textContent), $('.overlay').textContent);
  await dialogClick('Cancel');

  // ---------------------------------------------------------------- status, dates and reminders
  const a = await make('Reminder one');
  const from = (day) => { const c = util.clone(a); store.moveTo(c, 'applied', day); return c; };
  eq('sending it sets the day and a reminder a week later', [from('2026-12-28').appliedAt, from('2026-12-28').followUpAt], ['2026-12-28', '2027-01-04']);
  const walk = util.clone(a);
  store.moveTo(walk, 'applied', '2026-03-02'); store.moveTo(walk, 'interview', '2026-03-10'); store.moveTo(walk, 'rejected', '2026-03-20');
  eq('the trail keeps every step', walk.trail, [{ status: 'applied', at: '2026-03-02' }, { status: 'interview', at: '2026-03-10' }, { status: 'rejected', at: '2026-03-20' }]);
  store.moveTo(walk, 'interview');
  eq('going back takes later steps out and keeps the earlier days', walk.trail, [{ status: 'applied', at: '2026-03-02' }, { status: 'interview', at: '2026-03-10' }]);
  store.moveTo(walk, 'ready');
  eq('a wrong click leaves nothing', walk.trail, []);
  state.settings.followUp.days = 0;
  eq('no reminder when that is switched off', from(today).followUpAt, '');
  state.settings.followUp.days = 7;

  const at = (s) => new Date(s);
  const step = (x, now) => tracker.nextStep(store.summarize({ ...a, ...x }), at(now));
  const about = (s) => (s ? [s.kind, s.days, s.due] : null);
  eq('a reminder is due on its day', [about(step({ status: 'applied', followUpAt: '2026-12-30' }, '2026-12-29T23:50:00')), about(step({ status: 'applied', followUpAt: '2026-12-30' }, '2026-12-30T00:10:00')), about(step({ status: 'applied', followUpAt: '2026-12-30' }, '2027-01-02T12:00:00'))], [['followup', 1, false], ['followup', 0, true], ['followup', -3, true]]);
  eq('the interview comes first, then the thank-you, then asking for news', ['2026-12-29T09:00:00', '2026-12-30T09:00:00', '2026-12-30T15:00:00', '2027-01-03T09:00:00'].map((n) => about(step({ status: 'interview', interviewAt: '2026-12-30T14:00', followUpAt: '2027-01-06' }, n))), [['interview', 1, true], ['interview', 0, true], ['thanks', 0, true], ['followup', 3, false]]);
  eq('nothing is due after a rejection or an offer', [step({ status: 'rejected', followUpAt: '2026-01-01' }, '2026-12-30T09:00:00'), step({ status: 'offer', interviewAt: '2026-12-31T10:00' }, '2026-12-30T09:00:00')], [null, null]);

  const due = (x, now) => daily.dueReminders([store.summarize({ ...a, ...x })], at(now)).map((r) => r.key.split(':')[0]);
  eq('an interview is announced the day before and two hours ahead', ['2026-12-28T10:00:00', '2026-12-29T10:00:00', '2026-12-30T11:00:00', '2026-12-30T12:30:00'].map((n) => due({ status: 'interview', interviewAt: '2026-12-30T14:00' }, n)[0] || ''), ['', 'day', 'day', 'soon']);

  // on the screen
  await main.navigate('applications');
  await waitFor(() => $('.table tbody tr'));
  $('.table .status-pill').click();
  await menuClick('Applied');
  ok('marking it as applied says when JobMech will remind', await waitFor(() => /No answer by .*JobMech will remind you to ask/.test(toastText())), toastText());
  eq('and saves it', [(await readApp(a.id)).followUpAt, (await readApp(a.id)).appliedAt], [inDays(7), today]);
  ok('the list shows the next step', await waitFor(() => /Ask for news/.test(($('.table .step-pill.followup') || {}).textContent || '')), $('.table').textContent);
  $('.table button[title="More"]').click();
  await menuClick('Interview and reminder');
  await waitFor(() => $('.overlay input[type="datetime-local"]'));
  type($('.overlay input[type="datetime-local"]'), inDays(1) + 'T14:00');
  await dialogClick('Save');
  await waitFor(() => $('.table .step-pill.interview'));
  eq('an interview date moves it on to the interview', [(await readApp(a.id)).status, (await readApp(a.id)).interviewAt], ['interview', inDays(1) + 'T14:00']);
  ok('and shows above the list', /Interview tomorrow, 14:00/.test(($('.soon') || {}).textContent || ''), $('#view').textContent.slice(0, 400));
  ok('the side bar counts what is due', $('.nav .count.due') && $('.nav .count.due').textContent === '1' && /1 step is due/.test($('.nav .count.due').parentElement.title), $('.nav').textContent);
  clearToasts();
  document.hasFocus = () => true;
  const given = await daily.remind();
  ok('a reminder is given once, inside the window while the user is there', given.length === 1 && /Interview tomorrow, 14:00: Reminder one at Follow GmbH/.test(toastText()) && (await daily.remind()).length === 0, [given, toastText()]);
  byText('.toast .act', 'Show').click();
  ok('and leads to the application', await waitFor(() => window.__studio && window.__studio.app.id === a.id && $('.studio .sheet-wrap')));
  state.settings.notify.reminders = false;
  await host.store.remove('reminders.json');
  eq('switched off, none is given', (await daily.remind()).length, 0);
  state.settings.notify.reminders = true;
  byText('.inspector .tabs button', 'Job').click(); await sleep(40);
  ok('the studio shows both dates', $('.insp-body input[type="datetime-local"]').value === inDays(1) + 'T14:00' && [...$$('.insp-body input[type="date"]')].some((x) => x.value === inDays(7)));

  // ---------------------------------------------------------------- the trash
  await main.navigate('applications');
  await waitFor(() => $('.table tbody tr'));
  const whole = await readApp(a.id);
  engine.radar.all.de.jobs.push({ id: 'trash-job', title: 'Reminder one', company: 'Follow GmbH', place: '', text: '', source: 'ba', status: 'saved', appId: a.id, foundAt: new Date().toISOString(), verdict: { score: 80, band: 'strong', reasons: [], kinds: [] } });
  clearToasts();
  $('.table button[title="More"]').click();
  await menuClick('Delete');
  ok('deleting says that it can be undone', await waitFor(() => /can be brought back for 30 days/.test(($('.overlay') || {}).textContent || '')));
  await dialogClick('Delete');
  ok('the application leaves the list for the trash', await waitFor(async () => !(await readApp(a.id)) && (await store.listTrash()).length === 1) && !state.apps.length);
  await engine.syncApps(new Set());
  byText('.toast .act', 'Undo').click();
  await waitFor(async () => !!(await readApp(a.id)));
  eq('Undo brings it back exactly as it was', await readApp(a.id), whole);
  ok('with its place in the Radar', await waitFor(() => engine.getJob('trash-job').appId === a.id), engine.getJob('trash-job').appId);
  engine.radar.all.de.jobs = engine.radar.all.de.jobs.filter((j) => j.id !== 'trash-job');
  eq('and leaves the trash empty', await store.listTrash(), []);
  await store.removeApp(a.id);
  byText('.topbar .btn', 'Trash').click();
  await waitFor(() => $('.overlay .soon-row'));
  ok('the trash names the application and the days that are left', /Reminder one/.test($('.overlay').textContent) && /30 days left/.test($('.overlay').textContent), $('.overlay').textContent);
  byText('.overlay .btn', 'Restore').click();
  ok('and restores it', await waitFor(async () => !!(await readApp(a.id))) && await waitFor(() => /The trash is empty/.test($('.overlay').textContent)));
  await dialogClick('Close');
  const old30 = await make('Long gone');
  await store.removeApp(old30.id);
  const t = await host.store.readJson(`trash/${old30.id}.json`);
  await host.store.writeJson(`trash/${old30.id}.json`, { ...t, deletedAt: new Date(Date.now() - 31 * 86400000).toISOString() });
  eq('after 30 days the trash forgets', [await store.listTrash(), await host.store.exists(`trash/${old30.id}.json`)], [[], false]);

  // ---------------------------------------------------------------- going on where a run broke off
  const broken = () => { failNext.letter = new AiError('credit is used up', { status: 402 }); };
  const half = await make('Broken off', { cv: null, letter: null, status: 'draft' });
  broken();
  const run = runGeneration(half);
  ok('when the letter fails, the dialog says that the CV is kept', await waitFor(() => /The CV is finished and kept/.test(($('.overlay') || {}).textContent || ''), 20000), ($('.overlay') || {}).textContent);
  const unfinished = await host.store.readJson(`unfinished/${half.id}.json`);
  ok('it lies in a file of its own; the application is untouched', unfinished && unfinished.cv.experience.length > 0 && !unfinished.letter && !half.cv && !(await readApp(half.id)).cv);
  requests.length = 0;
  byText('.overlay .btn', 'Continue').click();
  ok('Continue takes the CV over', await waitFor(() => /Kept from the last attempt/.test(($('.overlay') || {}).textContent || '')), ($('.overlay') || {}).textContent);
  ok('and finishes the rest', await run);
  eq('for the price of what was still missing', [requests.map((r) => r.task), !!half.cv, !!half.letter], [['letter', 'edit', 'check'], true, true]);
  eq('nothing unfinished is left behind', await host.store.exists(`unfinished/${half.id}.json`), false);

  const once = await make('Changed meanwhile', { cv: null, letter: null });
  broken();
  await pipeline.generateDocuments(once).catch(() => {});
  ok('the finished part is found again', !!(await pipeline.finishedParts(once)));
  state.settings.ai.models.mock = 'another-model';
  ok('also with another AI model, because a used-up plan is the usual reason', !!(await pipeline.finishedParts(once)));
  state.settings.ai.models.mock = 'mock-writer';
  once.extraNotes = 'Something new to mention';
  eq('but not when the answers have changed', await pipeline.finishedParts(once), null);
  once.extraNotes = pattern.extraNotes;
  const stages = [];
  await pipeline.generateDocuments(once, { fresh: true, onStage: (id, st) => stages.push(id + ' ' + st) });
  eq('"Write everything again" starts from nothing', stages, ['cv run', 'cv done', 'letter run', 'letter done', 'edit run', 'edit done', 'check run', 'check done']);

  // ---------------------------------------------------------------- messages to the employer
  await main.navigate('studio', { id: half.id, tab: 'interview', part: 'messages', kind: 'thanks' });
  await waitFor(() => window.__studio && window.__studio.app.id === half.id && byText('.insp-body .btn', 'Write the message'));
  const notes = $('.insp-body textarea');
  clearToasts();
  byText('.insp-body .btn', 'Write the message').click();
  ok('a thank-you without notes is asked about first', await waitFor(() => /A few words on what you talked about/.test(toastText())), toastText());
  type(notes, 'Talked about the month-end close with Ms Albers. Answer by 12 January.');
  requests.length = 0;
  byText('.insp-body .btn', 'Write the message').click();
  ok('the message is written', await waitFor(() => byText('.insp-body .btn', 'Copy'), 15000), toastText());
  const ask = requests.find((r) => r.task === 'message') || { user: '', system: '' };
  ok('the AI gets the notes, the posting and the order of the pyramid', /month-end close with Ms Albers/.test(ask.user) && /JOB POSTING/.test(ask.user) && /like a pyramid, the main point first/.test(ask.user) && /thank-you/.test(ask.user) && /GROUND RULES/.test(ask.system), ask.user.slice(0, 600));
  const msg = (await readApp(half.id)).messages.thanks;
  ok('no dash and no label in the subject; the name stands at the end', !/[–—]/.test(msg.text) && !/^Betreff/.test(msg.subject) && msg.text.trim().endsWith(state.profile.fullName) && msg.notes.includes('month-end'), msg);
  byText('.insp-body .btn', 'I sent it').click();
  ok('sending it sets the next reminder', await waitFor(async () => (await readApp(half.id)).followUpAt === inDays(7) && (await readApp(half.id)).messages.thanks.sentAt === today));
  byText('.insp-body .seg button', 'Ask for news').click(); await sleep(60);
  eq('every kind of message is its own', [!!byText('.insp-body .btn', 'Copy'), !!byText('.insp-body .btn', 'Write the message')], [false, true]);
  await pipeline.writeMessage(half, { kind: 'news', channel: 'chat', language: 'pt' });
  const chat = requests.filter((r) => r.task === 'message').pop();
  ok('a short message for LinkedIn or WhatsApp, in the chosen language', /LinkedIn or WhatsApp/.test(chat.user) && /At most 70 words/.test(chat.user) && /WRITE IN: Brazilian Portuguese/.test(chat.user) && half.messages.news.subject === '', chat.user.slice(0, 400));

  // ---------------------------------------------------------------- how many answer, and the table
  await main.navigate('applications');
  for (const x of [...state.apps]) await store.removeApp(x.id);
  const go = async (title, extra, ...steps) => { const x = await make(title, extra); for (const [s, d] of steps) store.moveTo(x, s, d); await store.saveApp(x); return x; };
  const de = { country: 'DE' }; const br = { country: 'BR', language: 'pt' };
  await go('Werkstudent One', { ...de, jobType: 'student' }, ['applied', '2026-03-01'], ['interview', '2026-03-11'], ['rejected', '2026-03-20']);
  await go('Werkstudent Two', { ...de, jobType: 'student' }, ['applied', '2026-03-01']);
  await go('Analista', { ...br, jobType: 'full' }, ['applied', '2026-03-01'], ['rejected', '2026-03-05']);
  await go('Not sent', { ...br, jobType: 'full' });
  await go('=HYPERLINK("http://bad.example")', { ...br, jobType: 'full', company: 'Padaria; Pão & Cia', notes: 'line one\nline two' }, ['applied', '2026-03-01'], ['offer', '2026-03-08']);
  const line = (l) => [l.id, l.sent, l.answered, l.rate, l.interviews, l.offers, l.days];
  eq('the rate by country counts answers per application sent', tracker.responseRates(state.apps, 'country').map(line), [['BR', 2, 2, 100, 1, 1, 6], ['DE', 2, 1, 50, 1, 0, 10]]);
  eq('and by kind of job', tracker.responseRates(state.apps, 'type').map(line).sort(), [['full', 2, 2, 100, 1, 1, 6], ['student', 2, 1, 50, 1, 0, 10]]);
  eq('the kind is read from the contract line or the title', [['Werkstudent, 20 Stunden', ''], ['CLT, período integral', 'Analista'], ['', 'Estágio em Marketing'], ['Vollzeit oder Teilzeit', 'Buchhalter'], ['', 'Praktikum im Einkauf (Vollzeit)'], ['PJ', 'Dev'], ['', 'Jovem Aprendiz'], ['', 'Internal auditor']].map(([contract, title]) => tracker.jobTypeOf({ contract, title })), ['student', 'full', 'intern', 'full', 'intern', 'pj', 'apprentice', '']);
  await main.navigate('applications');
  await waitFor(() => $('.table tbody tr'));
  byText('.topbar .btn', 'Response rate').click();
  ok('the screen shows it', await waitFor(() => $('.table.rates') && /Brazil/.test($('.table.rates').textContent) && /100 %/.test($('.table.rates').textContent) && /75 %/.test($('.table.rates .sum').textContent)), ($('.table.rates') || {}).textContent);
  byText('#view .seg button', 'By kind of job').click();
  ok('by kind of job too', await waitFor(() => /Working student/.test($('.table.rates').textContent)));
  const csv = tracker.toCsv(state.apps, { sep: ';', notes: { [state.apps.find((x) => /HYPER/.test(x.title)).id]: 'line one\nline two' } });
  const rows = csv.split('\r\n');
  eq('the table has a line for the heads and one for each application', [rows.length, rows[0].split(';').slice(0, 4)], [state.apps.length + 2, ['Position', 'Company', 'Place', 'Country']]);
  ok('separators, quotes and line breaks are kept inside their cell', csv.includes('"Padaria; Pão & Cia"') && csv.includes('"line one\nline two"'), csv);
  ok('a title that is a formula stays text', csv.includes(`"'=HYPERLINK(""http://bad.example"")"`) && !/(^|;)"?=/m.test(csv), csv);
  ok('dates are written so that Excel can sort them', /;2026-03-01;/.test(csv), rows[1]);

  // ---------------------------------------------------------------- in the background
  const told = [];
  const post = window.chrome.webview.postMessage;
  const listen = (m) => { if (/^app\.(notify|closeAnswer|background)$/.test(m.m)) { told.push([m.m, m.p]); return undefined; } return post.call(window.chrome.webview, m); };
  let heard = true;
  try { window.chrome.webview.postMessage = listen; heard = window.chrome.webview.postMessage === listen; } catch { heard = false; }
  if (heard) {
    document.hasFocus = () => false;
    engine.radar.all.br.profile.on = engine.radar.all.br.profile.on || false;
    const found = [{ title: 'Assistente de Marketing', company: 'Loja Modelo' }, { title: 'Estágio', company: 'X' }];
    daily.announceJobs('br', found); await sleep(30);
    eq('new jobs are announced while the user is elsewhere, the best one by name', told.pop(), ['app.notify', { title: 'The Radar found 2 new jobs', text: 'At the top: Assistente de Marketing, Loja Modelo', route: 'radar:br' }]);
    document.hasFocus = () => true;
    daily.announceJobs('br', found); await sleep(30);
    eq('and not while they look at JobMech', told.length, 0);
    state.settings.notify.jobs = false; document.hasFocus = () => false;
    daily.announceJobs('br', found); await sleep(30);
    eq('nor when that is switched off', told.length, 0);
    state.settings.notify.jobs = true;
  } else ok('the bridge of this browser cannot be listened to: the native checks cover notifications', true);
  window.chrome.webview.postMessage = post;
  delete document.hasFocus;
  await main.goTo('applications');
  ok('a notification opens the right screen', await waitFor(() => $('#view .display') && $('#view .display').textContent === 'Applications'));
  await main.navigate('settings', { tab: 'alerts' });
  ok('Settings has the switches for the background and the notifications', await waitFor(() => $$('.split-body .switch').length === 4 && byText('.split-body .btn', 'Try it out')), $('.split-body').textContent.slice(0, 300));
  eq('nothing runs in the background unless the user wants it', [state.settings.background.on, (await host.app.autostart()).on], [false, false]);

  for (const x of [...state.apps]) await store.removeApp(x.id);
  await store.emptyTrash();
  await store.saveApp(pattern);
});
