// The Radar in Germany: reading adverts, scoring them, the set-up, the search over all sources, and the way into an application.
// The job boards are tests/fake-ai.ps1 with the made-up adverts in tests/fixtures/radar.
T.run('14-radar', async () => {
  const { ok, eq, throws, waitFor, $, $$, byText, type, mod, sleep, toastText, dialogClick, menuClick } = T;
  const store = await mod('store.js');
  const host = await mod('host.js');
  const main = await mod('main.js');
  const u = await mod('util.js');
  const text = await mod('radar/text.js');
  const places = await mod('radar/places.js');
  const prof = await mod('radar/profile.js');
  const match = await mod('radar/match.js');
  const src = await mod('radar/sources.js');
  const boards = await mod('radar/companies.js');
  const engine = await mod('radar/engine.js');
  const { requests } = await mod('ai/mock.js');
  const { radar } = engine;
  const base = `http://127.0.0.1:${window.__fakeAiPort}/radar/`;
  const pointAt = (day) => Object.assign(src.ENDPOINTS, {
    ba: base + day + '/ba', arbeitnow: base + day + '/arbeitnow', adzuna: base + day + '/adzuna', jsearch: base + day + '/jsearch',
    greenhouse: base + day + '/greenhouse', personio: base + day + '/personio/{slug}',
  });
  const asked = async () => { const v = JSON.parse((await host.http({ url: base + 'log' })).body || '[]'); return Array.isArray(v) ? v : [v]; };
  const view = () => $('#view').textContent;
  const btn = (label, r = $('#view')) => $$('button', r).find((b) => !b.classList.contains('hidden') && b.textContent.trim() === label) || null;
  const card = (title) => $$('.job').find((c) => $('.h2', c).textContent === title) || null;

  // ---- reading titles
  const cover = (a, b) => match.titleCoverage(a, b) >= 0.88 ? 'yes' : match.titleCoverage(a, b) >= 0.5 ? 'partly' : 'no';
  eq('titles lose their gender markers', ['Werkstudent (m/w/d) Controlling', 'Verkäufer m/w/d', 'Account Manager (gn)', 'Engineer - all genders'].map(text.cleanTitle), ['Werkstudent Controlling', 'Verkäufer', 'Account Manager', 'Engineer']);
  eq('a wanted job is found under its other forms', [
    ['Controlling', 'Werkstudent im Bereich Controller'], ['Softwareentwickler', 'Software Entwicklerin Java'], ['Krankenpfleger', 'Gesundheits- und Krankenpfleger:in'],
    ['Buchhalter', 'Finanzbuchhalter (m/w/d)'], ['Koch', 'Köchin'], ['Marketing Manager', 'Manager Online Marketing'], ['Accountant', 'Junior Accounting Specialist']].map((x) => cover(...x)), Array(7).fill('yes'));
  eq('jobs that only share a common word are told apart', [
    ['Financial analyst', 'Data Analyst'], ['Project Manager', 'Product Manager'], ['Elektriker', 'Elektroniker für Betriebstechnik'], ['Accounting', 'Account Manager'], ['Java', 'JavaScript Developer']].map((x) => cover(...x)), Array(5).fill('no'));
  eq('a word to avoid hides compounds of itself, but nothing unrelated', [match.neverHit('Vertriebsmitarbeiter', 'Vertrieb'), match.neverHit('Salesforce Admin', 'Sales'), match.neverHit('Head of Sales', 'sales')], [true, false, true]);

  // ---- what an ad says about languages
  const need = (s, code) => { const n = match.languageNeed(s, code); return n ? n.rank : null; };
  const LV = [
    ['Sie verfügen über sehr gute Deutschkenntnisse in Wort und Schrift.', 'de', 5], ['Fluent English and good German skills', 'de', 4], ['Fluent English and good German skills', 'en', 5],
    ['Fluent in English and German', 'de', 5], ['German is a plus, English fluent (C1)', 'de', null], ['German is a plus, English fluent (C1)', 'en', 5], ['No German required, our team language is English', 'de', 0],
    ['Wir sind ein deutsches Unternehmen mit Sitz in Berlin', 'de', null], ['Deutsch (B2) und Englisch (C1)', 'de', 4], ['Deutsch (B2) und Englisch (C1)', 'en', 5], ['Deutsche Sprachkenntnisse (mind. B2)', 'de', 4],
    ['You speak German at a native level', 'de', 6], ['Grundkenntnisse in Französisch sind von Vorteil', 'fr', null], ['We offer free German classes for your language skills', 'de', null],
    ['Verhandlungssicheres Deutsch sowie gutes Englisch', 'en', 4], ['Excellent communication skills in English; German language skills are nice to have', 'de', null]];
  eq('the level asked for is read in German and in English', LV.map(([s, c]) => need(s, c)), LV.map((x) => x[2]));

  // ---- places
  const P = (s) => { const r = places.readPlace(s); return [r.towns.map((t) => t.name).join('+'), r.here, r.remote]; };
  eq('places are understood', ['Munich, Germany', 'Berlin / Hamburg oder Remote', '10115 Berlin-Mitte', 'Frankfurt', 'London, UK', 'Salem, United States', 'Rio de Janeiro', 'Remote - Germany'].map(P),
    [['München', true, false], ['Berlin+Hamburg', true, true], ['Berlin', true, false], ['Frankfurt am Main', true, false], ['', false, false], ['', false, false], ['', false, false], ['', true, true]]);
  const km = Math.round(places.distanceKm(places.findTown('Hamburg'), places.findTown('Lübeck')));
  ok('distances are right', km > 50 && km < 65, km);

  // ---- HTML from job boards
  eq('an ad becomes plain text, also when it was escaped twice', text.htmlToText('&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;&lt;ul&gt;&lt;li&gt;One&lt;/li&gt;&lt;li&gt;Two&lt;/li&gt;&lt;/ul&gt;&lt;script&gt;alert(1)&lt;/script&gt;'), 'Hello & welcome\n\n- One\n\n- Two');

  // ---- the profile file
  const messy = prof.normalizeProfile({ titles: 'Nurse, nurse, Carer', types: ['full', 'nonsense'], places: [{ name: ' Kiel ', km: 9999 }, null, { km: 3 }], languages: [{ code: 'de', level: 'b2' }, { code: 'de', level: 'A1' }, { code: 'xx' }], years: 'many', never: 'x', sources: { adzunaId: 'ab<c>12' }, follow: 7 });
  eq('a file edited by hand is put in order', [messy.titles, messy.types, messy.places, messy.languages, messy.years, messy.never.words, messy.sources.adzunaId, messy.follow, messy.on],
    [['Nurse', 'Carer'], ['full'], [{ name: 'Kiel', km: 200 }], [{ code: 'de', level: 'B2' }], null, [], 'abc12', [], false]);
  eq('languages are read from the personal details', prof.parseLanguages('Portuguese (native), English (C2), German: B1; Französisch Grundkenntnisse'), [{ code: 'pt', level: 'native' }, { code: 'en', level: 'C2' }, { code: 'de', level: 'B1' }, { code: 'fr', level: 'A2' }]);
  const filled = prof.applyProposal({ titles: ['Sales assistant'], languages: [{ code: 'de', level: 'A2' }], maxHours: 15 }, { titles: ['Other'], also: ['Verkäufer', 'sales assistant'], languages: [{ code: 'DE', level: 'C2' }, { code: 'en', level: 'B2' }], maxHours: 40, never: ['sales', 'night shift'], place: 'Kiel' });
  eq('what the user entered outranks the AI', [filled.titles, filled.also, filled.languages, filled.maxHours, filled.never.words, filled.places],
    [['Sales assistant'], ['Verkäufer'], [{ code: 'de', level: 'A2' }, { code: 'en', level: 'B2' }], 15, ['night shift'], [{ name: 'Kiel', km: 30 }]]);
  eq('career pages are recognised by their address', ['https://job-boards.greenhouse.io/n26/jobs/1', 'https://jobs.lever.co/finn', 'https://acme.jobs.personio.de/job/3', 'https://www.example.com/careers'].map((x) => { const b = boards.boardFromUrl(x); return b && b.system + ':' + b.slug; }), ['greenhouse:n26', 'lever:finn', 'personio:acme', null]);

  // ---- set-up, step by step
  pointAt('day1');
  const realBoards = boards.BOARDS.de.splice(0, boards.BOARDS.de.length, { system: 'greenhouse', slug: 'acme-energy' }, { system: 'personio', slug: 'musterwerk' }, { system: 'greenhouse', slug: 'not-there' });
  await store.clearDraft();
  await main.navigate('radar');
  if (radar.country !== 'de') btn('Germany').click();                    // on a computer set to Brazilian Portuguese the choice starts at Brazil
  await waitFor(() => radar.country === 'de' && $('.pick.on') && $('.pick.on').textContent === 'Germany');
  ok('the first visit starts the set-up with the background JobMech already has', await waitFor(() => /Find jobs with the Radar/.test(view()) && /already knows your background/.test(view()) && $('#view textarea').value.trim() === store.state.memory.story.trim()));
  btn('Continue').click();
  const titles = await waitFor(() => $('[aria-label="Jobs you want"]'));
  titles.value = 'Controlling, Buchhaltung';
  titles.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  btn('Working student').click();
  type($('[aria-label="Place"]'), 'Atlantis');
  btn('Continue').click();
  ok('the AI completes the search and the user gets to check it', await waitFor(() => /Is this right/.test(view())));
  const chips = (section) => $$(`#radar-${section} .gapchip`).map((c) => c.textContent);
  /** The entries of one field, by its name. */
  const entries = (label) => $$('.gapchip', $(`[aria-label="${label}"]`).parentElement).map((c) => c.textContent);
  eq('the jobs stay as entered and get their other names', chips('job'), ['Controlling', 'Buchhaltung', 'Controller', 'Finanzanalyst', 'Reporting', 'Accounting']);
  eq('skills come from the background, each one once', entries('Skills'), ['Excel', 'Power BI', 'SQL', 'DATEV']);
  eq('and so does what is missing, but never something that is there', entries('What you do not have'), ['Führerschein']);
  eq('unwanted words come along', chips('never'), ['Vertrieb']);
  const asks = requests.filter((r) => r.task === 'search');
  ok('the AI was asked once and told what the user entered', asks.length === 1 && JSON.stringify(asks[0]).includes('Atlantis'), asks.length);
  $$('#radar-never .switch input')[0].click();
  btn('Start the Radar').click();
  ok('a place nobody knows is reported and nothing is lost', await waitFor(() => /does not know the place "Atlantis"/.test(toastText())) && chips('job').length === 6 && !radar.profile.on, toastText());
  type($('[aria-label="Place"]'), 'Hamburg');
  await asked();
  btn('Start the Radar').click();

  // ---- the first search
  ok('the search starts by itself and the list appears', await waitFor(() => $$('.job').length >= 4 && !radar.running, 30000), view().slice(0, 600));
  const report = radar.profile.run.report;
  const found = engine.listJobs('open').map((j) => j.id);
  eq('the jobs that fit are kept', [...found, ...engine.listJobs('weak').map((j) => j.id)].sort(), ['an-fin-1', 'ba-A-1', 'ba-A-2', 'gh-acme-energy-11']);
  eq('everything else is counted with its reason', Object.entries(report.left).sort(), [['agency', 1], ['closed', 1], ['place', 1], ['title', 2], ['type', 2], ['word', 1]]);
  eq('every source reports, and a career page that is gone is named', report.sources.map((s) => [s.id, s.found, s.error, s.note]).sort(), [['arbeitnow', 2, '', ''], ['ba', 8, '', ''], ['companies', 3, '', 'No answer from not-there.']]);
  const a1 = engine.getJob('ba-A-1');
  eq('the same job from two boards is one entry', a1.more, [{ source: 'arbeitnow', url: 'https://www.arbeitnow.com/jobs/example/dup-1' }]);
  ok('an ad that asks for no more than the user has ranks as strong', a1.verdict.band === 'strong' && a1.verdict.reasons.every((r) => r.kind === 'good'), a1.verdict);
  const plain = (s) => s.replace(/^… | …$/g, '').replace(/\s+/g, ' ');
  const quotes = radar.jobs.flatMap((j) => j.verdict.reasons.filter((r) => r.quote).map((r) => [j.text.replace(/\s+/g, ' ').includes(plain(r.quote)), r.quote]));
  ok('quotes are the literal words of the ad', quotes.length >= 4 && quotes.every((q) => q[0]), quotes);
  eq('longer hours than wanted are pointed out', engine.getJob('gh-acme-energy-11').verdict.reasons.filter((r) => r.kind === 'warn').map((r) => r.text), ['32 hours a week, your limit is 20']);
  ok('nothing inside an ad can run', window.__radarHacked === undefined && !/[<>]/.test(engine.getJob('an-fin-1').text), engine.getJob('an-fin-1').text);
  const log = (await asked()).map((x) => decodeURIComponent(x.replace(/\+/g, ' ')));
  ok('the boards are asked for jobs and a place', log.some((x) => /was=Controlling&wo=Hamburg&umkreis=30/.test(x)) && log.some((x) => /was=Finanzanalyst/.test(x)), log.slice(0, 4));
  ok('and learn nothing about the person', !log.some((x) => /lena|brandt|excel|datev|hansa|seitenwind|vertrieb/i.test(x)), log.filter((x) => /lena|brandt|excel|datev|hansa|seitenwind|vertrieb/i.test(x)));

  // ---- the list
  const c1 = card('Werkstudent Controlling');
  ok('a card shows score, employer, reasons and source', c1 && $('.score', c1).textContent === String(a1.verdict.score) && /Nordlicht Handel GmbH/.test(c1.textContent) && /Exactly the job you named|Fits “Controlling”/.test(c1.textContent) && /also on Arbeitnow/.test(c1.textContent), c1 && c1.textContent);
  const scores = $$('.job .score').map((s) => +s.textContent);
  eq('best first', scores, scores.slice().sort((a, b) => b - a));
  btn('Details').click();
  ok('the report explains what was left out', /Left out: [^.]*2 a different job/.test(view()) && /1 a word you never want to see/.test(view()), view().slice(0, 500));
  $('[title="More"]', c1).click();
  await menuClick('Read the ad here');
  ok('the ad can be read in the list', /Kostenstellen in SAP prüfen/.test(($('.job .passages') || {}).textContent || ''));

  btn('Hide', card('Werkstudent Finanzbuchhaltung')).click();
  ok('a hidden ad leaves the list', await waitFor(() => !card('Werkstudent Finanzbuchhaltung')));
  byText('.toast .act', 'Undo').click();
  ok('and comes back with Undo', await waitFor(() => card('Werkstudent Finanzbuchhaltung')));
  btn('Save', card('Working Student Controlling & Planning')).click();
  ok('a saved ad moves to its own list', await waitFor(() => !card('Working Student Controlling & Planning') && btn('Saved 1')));

  // ---- changing the search
  await throws('a search needs a job and a place', async () => { const p = u.clone(radar.profile); p.titles = []; radar.profile.titles.length = 0; try { await engine.search(); } finally { radar.profile.titles.push('Controlling', 'Buchhaltung'); } }, /at least one job/);
  const p2 = u.clone(radar.profile);
  p2.languages.find((l) => l.code === 'de').level = 'B1';
  eq('a change is noticed', await engine.updateProfile(p2), true);
  const a2 = engine.getJob('ba-A-2').verdict;
  ok('stored ads are judged again: too much German weighs heavily, with the words of the ad', a2.score <= 59 && a2.reasons.some((r) => r.kind === 'bad' && /more German/.test(r.text) && /Verhandlungssicheres Deutsch \(C1\)/.test(r.quote)), a2);
  eq('saving the same search again changes nothing', await engine.updateProfile(u.clone(radar.profile)) && radar.profile.run.last !== '', false);
  eq('a job that says so is good news for someone without German', match.judge({ title: 'Controlling', company: 'X', place: 'Hamburg', text: 'No German required.' }, { ...p2, types: [] }).reasons.some((r) => r.text === 'No German needed'), true);

  // ---- filling in from the CV and the memory
  await main.navigate('radar', { edit: true });
  const cardOf = () => $('#radar-fill');
  await waitFor(cardOf);
  const before = u.clone(radar.profile);
  requests.length = 0;
  for (let i = 0; i < 2; i++) $('#radar-you .gapchip button').click();                                       // Excel and Power BI
  const wish = $('[aria-label="Anything else that matters?"]');
  type(wish, 'No night shifts');
  btn('Fill in what is missing', cardOf()).click();
  type($('[aria-label="Most hours per week"], #radar-you input[max="60"]'), '15');
  ok('the search is completed and says what is new', await waitFor(() => /Filled in\. Check it/.test(cardOf().textContent)) && /Skills: Excel, Power BI/.test(cardOf().textContent) && /monthly cost reports/.test(cardOf().textContent), cardOf().textContent);
  ok('the AI was told the wish', requests.length === 1 && /No night shifts/.test(requests[0].user) && /Jobs: Controlling, Buchhaltung/.test(requests[0].user), requests.length);
  eq('the jobs stay, and what was typed in the meantime too', [chips('job').slice(0, 2), $('#radar-you input[max="60"]').value], [['Controlling', 'Buchhaltung'], '15']);
  btn('Undo', cardOf()).click();
  eq('Undo takes it back', [entries('Skills'), /Filled in/.test(cardOf().textContent)], [['SQL', 'DATEV'], false]);
  btn('Propose everything anew', cardOf()).click();
  ok('proposed anew, the jobs come from the background', await waitFor(() => /Taken out: Buchhaltung/.test(cardOf().textContent)) && chips('job')[1] === 'Financial analyst', cardOf().textContent);
  eq('the place stays', $('[aria-label="Place"]').value, 'Hamburg');
  const { failNext } = await mod('ai/mock.js');
  failNext.search = new Error('The line is dead.');
  btn('Fill in what is missing', cardOf()).click();
  ok('when the AI fails the form stays as it is', await waitFor(() => /could not read your background: The line is dead/.test(toastText())) && chips('job')[1] === 'Financial analyst', toastText());
  btn('Cancel').click();
  await waitFor(() => $$('.job').length);
  eq('nothing is saved before the user says so', [radar.profile.titles, radar.profile.wishes], [before.titles, before.wishes]);

  // ---- from an ad to an application
  await store.saveDraft({ jobText: 'A posting the user pasted and has not analyzed yet, long enough to matter.', country: 'auto', language: 'auto' });
  await main.navigate('radar');
  btn('Create application', card('Werkstudent Controlling')).click();
  ok('an unfinished posting is not thrown away without asking', await waitFor(() => /Replace the unfinished posting/.test(($('.overlay') || {}).textContent || '')));
  await dialogClick('Replace');
  ok('the ad arrives in the composer', await waitFor(() => /This posting comes from the Radar/.test(view()) && $$('#view textarea').some((t) => /^Werkstudent Controlling\nNordlicht Handel GmbH/.test(t.value))), view().slice(0, 300));
  const count = store.state.apps.length;
  btn('Analyze the job').click();
  ok('and becomes an application', await waitFor(() => store.state.apps.length === count + 1 && /How you match/.test(view())));
  const app = await store.getApp(store.state.apps.find((a) => a.id === engine.getJob('ba-A-1').appId).id);
  eq('with the address of the ad and the right country setting', [app.url, app.job.text.includes('Kostenstellen in SAP')], ['https://jobs.example.com/a1', true]);
  await main.navigate('radar');
  btn('Saved 2').click();
  const made = await waitFor(() => card('Werkstudent Controlling'));
  ok('the Radar knows about it', made && /Application: draft/.test(made.textContent) && !!btn('Open application', made), made && made.textContent);

  // ---- the next day
  const same = await engine.search();
  eq('nothing is found twice', [same.added, engine.leftText(same.left).filter((t) => !/word|agency|different|far|kind|online/.test(t))], [0, []]);
  pointAt('day2');
  src.RETRY.ms = 20;
  src.ENDPOINTS.arbeitnow = base + 'day2/down/arbeitnow';
  src.ENDPOINTS.ba = src.ENDPOINTS.ba.replace('day2/', 'day2/once/');
  await main.navigate('memory');
  engine.getJob('ba-A-2').checkedAt = new Date(Date.now() - 3 * 86400000).toISOString();
  const okBefore = radar.profile.run.ok.arbeitnow;
  const both = [engine.search(), engine.search()];
  ok('two searches at once are one', both[0] === both[1]);
  const r2 = await both[0];
  const an = r2.sources.find((s) => s.id === 'arbeitnow');
  ok('a source that fails is named and does not stop the others', /Arbeitnow answered with error 503/.test(an.error) && r2.added === 1, r2);
  ok('a source that stumbles for a moment is asked again and not reported', !r2.sources.find((s) => s.id === 'ba').error, r2.sources);
  eq('and will be asked for the missed days next time', [radar.profile.run.ok.arbeitnow, radar.profile.run.ok.ba > okBefore], [okBefore, true]);
  ok('the menu counts what is new', await waitFor(() => { const b = byText('nav.nav button', 'Radar'); return b && $('.count', b) && $('.count', b).textContent === '1'; }), $('nav.nav').textContent);
  eq('an ad that went offline leaves, a saved one stays and says so', [engine.getJob('ba-A-2'), engine.getJob('gh-acme-energy-11').closed], [null, true]);
  await main.navigate('radar');
  ok('new ads carry a mark', await waitFor(() => /New/.test(($('.chip-accent', card('Werkstudent Reporting & Controlling')) || {}).textContent || '')));
  ok('and count as seen from here on', await waitFor(() => !$('.count', byText('nav.nav button', 'Radar'))));
  ok('the problem is on the screen', /No answer from Arbeitnow/.test(view()));
  btn('Saved 2').click();
  ok('the closed ad is marked', await waitFor(() => /No longer online/.test((card('Working Student Controlling & Planning') || {}).textContent || '')));

  const jobsBefore = radar.jobs.length;
  const stopped = engine.search().catch((e) => e.name);
  engine.stopSearch();
  eq('a stopped search keeps the results', [await stopped, radar.jobs.length, radar.running], ['AbortError', jobsBefore, null]);

  // ---- all of Germany
  pointAt('day1');
  const near = u.clone(radar.profile);
  await engine.updateProfile({ ...near, anywhere: true });
  await asked();
  const wide = await engine.search();
  const logW = (await asked()).map((x) => decodeURIComponent(x));
  ok('somebody who would move is shown jobs from the whole country', !wide.left.place && radar.jobs.some((j) => !j.verdict.near && j.source === 'ba'), [wide.left, radar.jobs.map((j) => j.place)]);
  ok('the boards are asked around the place and without one', logW.some((x) => /was=Controlling&wo=Hamburg/.test(x)) && logW.some((x) => /was=Controlling&(?!wo=)/.test(x)), logW.slice(0, 6));
  const at = (place) => match.judge({ title: 'Controlling', company: 'X', place, kinds: ['student'], text: 'Werkstudent' }, radar.profile).score;
  ok('a job near home ranks higher', at('Hamburg') > at('München') && at('München') > 0, [at('Hamburg'), at('München')]);
  eq('no place at all is enough for a search then', [prof.missing({ ...near, places: [], anywhere: true }), prof.missing({ ...near, places: [], anywhere: false, remote: false })], ['', 'Add a place, or look anywhere in Germany.']);
  await main.navigate('radar');
  ok('the screen says so', /anywhere in Germany/.test($('.topbar').textContent), $('.topbar').textContent);
  await engine.updateProfile(near);
  await engine.search();

  // ---- sources with a key
  pointAt('day1');
  await main.navigate('radar', { edit: true, to: 'sources' });
  const keyField = await waitFor(() => $('#radar-sources input[placeholder="Application key"]'));
  type($('[aria-label="Adzuna application ID"]'), 'id-42');
  type(keyField, 'secret-for-adzuna');
  btn('Save key', keyField.closest('.source')).click();
  ok('a key is stored encrypted and only shown as a hint', await waitFor(() => /Key saved/.test($('#radar-sources').textContent)) && !(await host.store.read('radar.json')).includes('secret-for-adzuna'));
  eq('it belongs to the address of that service', (await host.secrets.info('radar-adzuna')).host, 'api.adzuna.com');
  btn('Save and search').click();
  await waitFor(() => $('.radar-status') && !radar.running && radar.profile.run.report.sources.some((s) => s.id === 'adzuna'), 20000);
  const refused = radar.profile.run.report.sources.find((s) => s.id === 'adzuna');
  ok('and is never sent anywhere else', /missing or was saved for another address/.test(refused.error) && !(await asked()).some((x) => /secret-for/.test(x)), refused);
  await host.secrets.set('radar-adzuna', 'a&b=c', '127.0.0.1');
  await host.secrets.set('radar-jsearch', 'rapid-key', '127.0.0.1');
  const r3 = await engine.search();
  const log3 = await asked();
  ok('the key travels as one encoded value of the address', log3.some((x) => /\/adzuna\/1\?app_id=id-42&app_key=a%26b%3Dc&what=Controlling&where=Hamburg/.test(x)), log3.filter((x) => /adzuna/.test(x)).slice(0, 2));
  ok('or in the header the service asks for', log3.some((x) => /\/jsearch\?.* key=rapid-key$/.test(x)));
  eq('both sources deliver, without the job in Vienna', r3.sources.filter((s) => /adzuna|jsearch/.test(s.id)).map((s) => [s.id, s.found, s.error]).sort(), [['adzuna', 1, ''], ['jsearch', 1, '']]);
  await host.http({ url: base + 'day1/{{secret}}/x?k={{secret}}', secret: 'radar-jsearch' }).catch(() => {});
  ok('a key can only fill in the query, never the path or the host', (await asked()).every((x) => !/rapid-key\/x/.test(x)));
  eq('requests are counted against the free plans', [radar.usage.jsearch[u.isoDate()], radar.usage.adzuna[u.isoDate()] >= 6], [log3.filter((x) => /\/jsearch\?/.test(x)).length, true]);
  radar.usage.adzuna[u.isoDate()] = 120;
  radar.usage.jsearch[u.isoDate()] = 12;
  radar.profile.run.asked = {};
  const r4 = await engine.search();
  ok('and stop at the limit', r4.sources.filter((s) => /used up/.test(s.note)).length === 2 && !(await asked()).some((x) => /adzuna|jsearch/.test(x)), r4.sources);
  await main.navigate('radar');
  const az = await waitFor(() => $$('.job').find((c) => /Speicherstadt/.test(c.textContent)));
  const label = az && $('.adzuna', az);
  ok('Adzuna ads carry the label Adzuna asks for', label && label.textContent === 'Jobs by Adzuna' && label.offsetWidth >= 116 && label.offsetHeight >= 23, label && [label.offsetWidth, label.offsetHeight]);
  ok('an excerpt is called one', /Judged from a short excerpt/.test(az.textContent));
  btn('Create application', az).click();
  ok('and the composer asks for the full ad', await waitFor(() => /only has an excerpt/.test(view()) && !!btn('Open the ad')));
  await store.clearDraft();

  // ---- the limits of the list, by itself, and leaving no trace
  eq('it searches by itself after three hours, and only when wanted', [
    engine.due({ ...radar.profile, run: { last: new Date(Date.now() - 4 * 3600000).toISOString() } }), engine.due({ ...radar.profile, run: { last: new Date().toISOString() } }),
    engine.due({ ...radar.profile, auto: false, run: { last: '' } }), engine.due({ ...radar.profile, on: false, run: { last: '' } }),
    engine.due({ ...radar.profile, run: { last: new Date(Date.now() - 20 * 60000).toISOString(), report: { sources: [{ error: 'offline' }] } } })], [true, false, false, false, true]);
  await engine.load();
  ok('search and results survive a restart', radar.profile.titles[0] === 'Controlling' && radar.jobs.length >= 4 && engine.getJob('ba-A-1').appId === app.id);
  await store.removeApp(app.id);
  await main.navigate('radar');
  eq('deleting the application leaves the ad saved', [engine.getJob('ba-A-1').appId, engine.getJob('ba-A-1').status], ['', 'saved']);
  const names = [];
  for (const name of ['Munique', '20095 Hamburg', 'Hamburg']) { const p3 = u.clone(radar.profile); p3.places = [{ name, km: 30 }]; await engine.updateProfile(p3); names.push(radar.profile.places[0].name); }
  eq('job boards get the German name of a town', names, ['München', '20095 Hamburg', 'Hamburg']);
  $('.topbar [title="More"]').click();
  await menuClick('Delete the Radar');
  await dialogClick('Delete');
  ok('everything can be deleted again', await waitFor(() => /Find jobs with the Radar/.test(view())) && !(await host.store.exists('radar.json')) && !(await host.store.exists('radar-jobs.json')) && !(await host.secrets.info('radar-adzuna')).exists && !(await host.secrets.info('radar-jsearch')).exists);

  // ---- a new search, filled in on the page that asks what the user wants
  btn('Continue').click();
  await waitFor(() => btn('Fill in the search'));
  eq('the town is there from the start', $('[aria-label="Place"]').value, 'Hamburg');
  requests.length = 0;
  btn('Fill in the search').click();
  ok('the fields of a new search are filled in on the spot', await waitFor(() => /Filled in\. Check it/.test(cardOf().textContent)) && /What are you looking for/.test(view()), view().slice(0, 300));
  const wanted = () => [$$('#view .gapchip').map((c) => c.textContent), $$('#view .pick.on').map((c) => c.textContent)];
  eq('jobs, levels and kinds stand in their fields', wanted(), [['Controlling', 'Financial analyst'], ['Entry level (junior, assistant)', 'Experienced (mid-level)', 'Working student']]);
  btn('Undo', cardOf()).click();
  eq('and can be taken back', wanted(), [[], []]);
  btn('Fill in the search').click();
  await waitFor(() => btn('Undo'));
  btn('Continue').click();
  ok('going on needs no second request', await waitFor(() => /Is this right/.test(view())) && requests.length === 2 && chips('you').includes('DATEV') && /Skills: Excel/.test(cardOf().textContent), [requests.length, cardOf().textContent]);
  btn('Back').click();
  const more = await waitFor(() => $('[aria-label="Jobs you want"]'));
  btn('Continue').click();
  ok('nor does going back and on again', await waitFor(() => /Is this right/.test(view())) && requests.length === 2 && !!more, requests.length);
  btn('Back').click();
  const box = await waitFor(() => $('[aria-label="Jobs you want"]'));
  type(box, 'Buchhaltung');
  btn('Continue').click();
  ok('another job does, because its other names are missing', await waitFor(() => /Is this right/.test(view())) && requests.length === 3 && /Jobs: Controlling, Financial analyst, Buchhaltung/.test(requests[2].user), requests.length);
  await main.navigate('memory');
  eq('nothing of it was saved', radar.profile.on, false);
  boards.BOARDS.de.splice(0, boards.BOARDS.de.length, ...realBoards);
  eq('nothing complained that should not have', $$('.toast.bad').map((t) => t.textContent).filter((t) => !/Atlantis|The line is dead/.test(t)), []);
});
