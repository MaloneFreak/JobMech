// What the user typed stays, and a click does what it says, also when the screen is drawn again at that very moment.
// And the Radar comes back to what it could not read.
T.run('22-nothing-lost', async () => {
  const { ok, eq, throws, waitFor, $, $$, byText, type, mod, sleep, toastText, dialogClick } = T;
  const store = await mod('store.js');
  const host = await mod('host.js');
  const main = await mod('main.js');
  const util = await mod('util.js');
  const { extractText } = await mod('extract.js');
  const engine = await mod('radar/engine.js');
  const src = await mod('radar/sources.js');
  const prof = await mod('radar/profile.js');
  const { state } = store;
  const clearToasts = () => $$('.toast').forEach((t) => t.remove());
  const button = (label, r = $('#view')) => $$('button', r).find((b) => b.textContent.trim() === label) || null;

  // A click with everything a mouse does: press, the field in use is left, release, click. When the element was replaced
  // in between, there is no click, just like in real life.
  const leave = () => {
    const el = document.activeElement;
    if (!el || el === document.body) return;
    if (/^(?:INPUT|TEXTAREA)$/.test(el.tagName)) el.dispatchEvent(new Event('change', { bubbles: true }));       // a value set by a script counts as untouched
    let told = false;
    const heard = () => { told = true; };
    el.addEventListener('focusout', heard, { once: true });
    el.blur();
    if (told) return;                                   // a window in the background sends no such events
    el.removeEventListener('focusout', heard);
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  };
  const click = async (el) => {
    const mouse = (what, target = el) => target.dispatchEvent(new MouseEvent(what, { bubbles: true, cancelable: true }));
    mouse('mousedown');
    leave();
    if (el.isContentEditable || /^(?:INPUT|TEXTAREA)$/.test(el.tagName)) el.focus();
    await sleep(40);
    const there = el.isConnected;
    mouse('mouseup', there ? el : document.body);
    if (there) el.click();
    await sleep(80);
    return there;
  };

  $$('.onb').forEach((x) => x.remove());
  Object.assign(state.settings, { onboarded: true });
  state.settings.memory.autoSave = true;
  state.settings.ai.provider = 'mock';
  state.settings.ai.models.mock = 'mock-writer';
  await store.saveSettings();
  await store.clearDraft();
  await store.clearStoryDraft();
  state.memory.story = FIX.story;
  await store.saveMemory();

  // ---- the background next to the posting
  const boxes = () => $$('.compose textarea');
  await main.navigate('compose');
  type(boxes()[0], FIX.story + '\nUnsaved line.');
  type(boxes()[1], FIX.job);
  await main.navigate('settings');
  await main.navigate('compose');
  ok('a background that is not in memory yet survives leaving the screen', boxes()[0].value.endsWith('Unsaved line.') && /Not saved yet/.test($('.compose').textContent));
  eq('and memory is left alone until the user saves', state.memory.story, FIX.story);
  await main.navigate('compose', { fresh: true });
  ok('a new application starts without the old posting, but with that text', boxes()[1].value === '' && boxes()[0].value.endsWith('Unsaved line.'));
  const back = $$('.toast .act').find((b) => b.textContent === 'Bring it back');
  if (back) back.click();
  ok('a posting that was cleared can be brought back', await waitFor(() => boxes()[1] && boxes()[1].value === FIX.job, 3000));
  await main.navigate('settings');
  state.memory.story = FIX.story + '\nAdded elsewhere.';
  await store.saveMemory();
  await main.navigate('compose');
  ok('when memory grew in the meantime, both are there', /Added elsewhere\.\s+Unsaved line\.$/.test(boxes()[0].value), boxes()[0].value.slice(-80));
  await main.navigate('settings');
  state.memory.story = FIX.story;
  await store.saveMemory();
  await store.saveStoryDraft({ story: 'Written from scratch.', base: 'An older story.' });
  clearToasts();
  await main.navigate('compose');
  ok('text that fits neither version is offered, not forced', boxes()[0].value === FIX.story && /was never saved/.test(toastText()), toastText());
  const use = $$('.toast .act').find((b) => b.textContent === 'Use my text');
  if (use) use.click();
  eq('and one click brings it', boxes()[0].value, 'Written from scratch.');
  type(boxes()[0], FIX.story + '\nKept for good.');
  button('Save to memory').click();
  ok('saved to memory, the copy goes', await waitFor(async () => state.memory.story.endsWith('Kept for good.') && !(await host.store.exists('story-draft.json')), 3000));

  // ---- a double click starts one thing, not two
  const before = state.apps.length;
  const go = button('Analyze the job');
  go.click(); go.click();
  ok('a double click makes one application', await waitFor(() => $('.tailor'), 15000) && (await sleep(500), state.apps.length === before + 1), state.apps.length - before);

  // ---- back to step 1
  const made = state.apps[0].id;
  const again = () => ($('#compose-again') || {}).textContent || '';
  button('Back').click();
  ok('an analyzed posting can be looked at again without a new analysis', await waitFor(() => /already analyzed/.test(again()), 3000), again());
  button('Continue without a new analysis').click();
  ok('and step 2 is one click away', await waitFor(() => $('.tailor'), 3000));
  button('Back').click();
  await waitFor(() => /already analyzed/.test(again()), 3000);
  const land = () => $$('.compose select')[0];
  type(boxes()[1], FIX.job + '\nHours: 20 per week.');
  land().value = 'AT';
  land().dispatchEvent(new Event('change', { bubbles: true }));
  ok('a changed posting says that it needs a new analysis', /counts once you analyze the job again/.test(again()), again());
  await main.navigate('settings');
  await main.navigate('compose', { id: made });
  eq('leaving keeps the change, and the application as it was', [boxes()[1].value.endsWith('Hours: 20 per week.'), land().value, (await store.getApp(made)).job.text === FIX.job.trim()], [true, 'AT', true]);
  button('Undo the change').click();
  eq('it can be undone', [boxes()[1].value === FIX.job.trim(), land().value, /already analyzed/.test(again())], [true, 'auto', true]);
  await main.navigate('settings');
  await main.navigate('compose', { id: made });
  ok('then the application opens in step 2 as before', !!$('.tailor') && !(await store.getApp(made)).job.edited);
  button('Back').click();
  await waitFor(() => /already analyzed/.test(again()), 3000);
  type(boxes()[1], FIX.job + '\nHours: 30 per week.');
  button('Analyze the job').click();
  ok('with the new analysis the change belongs to the application', await waitFor(() => $('.tailor'), 15000) && /30 per week/.test((await store.getApp(made)).job.text) && !(await store.getApp(made)).job.edited);

  // ---- the studio
  const app = store.newApp();
  Object.assign(app, {
    title: 'Analyst', company: 'Nordwind', country: 'DE', language: 'de', job: { text: 'x', analysis: null },
    cv: { headline: 'Analystin', summary: '', experience: [{ role: 'Werkstudentin', company: 'Hansa', location: '', period: 'seit 10/2024', bullets: ['Berichte erstellt', 'Rechnungen geprüft', 'Vorlage gebaut'] }], education: [], skills: [], languages: [], certifications: [], projects: [], extras: [] },
    letter: { recipient: ['Nordwind'], subject: 'Bewerbung', salutation: 'Guten Tag,', paragraphs: ['Ein Absatz.'], closing: 'Mit freundlichen Grüßen', enclosures: '' },
  });
  await store.saveApp(app);
  await main.navigate('studio', { id: app.id });
  const st = await waitFor(() => window.__studio);
  const line = (n) => $(`[data-edit="cv.experience.0.bullets.${n}"]`);
  const bullets = () => st.app.cv.experience[0].bullets;
  const tab = (name) => byText('.inspector .tabs button', name);
  await click(line(0));
  line(0).textContent = 'Berichte neu erstellt';
  const hit = await click(line(2));
  eq('a click on the next line is not lost while the last one is saved', [hit, bullets()[0], document.activeElement === line(2)], [true, 'Berichte neu erstellt', true]);
  line(2).textContent = 'Vorlage neu gebaut';
  const tabHit = await click(tab('Design'));
  eq('nor one on a tab', [tabHit, bullets()[2], $('.inspector .tabs button.on').textContent], [true, 'Vorlage neu gebaut', 'Design']);
  await click(line(0));
  line(0).textContent = 'Berichte ganz neu erstellt';
  await click($$('.swatch')[3]);
  ok('nor one on a colour', $$('.swatch')[3].classList.contains('on') && bullets()[0] === 'Berichte ganz neu erstellt', bullets());
  await click(line(0));
  line(0).textContent = '';
  await click(line(2));
  line(1).textContent += '!';
  leave();
  await sleep(60);
  eq('when an emptied line goes, the next one is still the right one', bullets(), ['Rechnungen geprüft', 'Vorlage neu gebaut!']);
  await click(line(0));
  line(0).textContent = 'Rechnungen gepr';
  getSelection().collapse(line(0).firstChild, 10);
  st.refresh();
  eq('a page that is drawn again in the middle of typing keeps the text and the cursor', [line(0).textContent, document.activeElement === line(0), getSelection().anchorOffset], ['Rechnungen gepr', true, 10]);
  leave();
  await sleep(60);
  eq('and the line counts once it is left', bullets()[0], 'Rechnungen gepr');
  await click(tab('Job'));
  const title = $$('.insp-body input').find((i) => i.value === 'Analyst');
  title.focus();
  title.value = 'Senior Analyst';
  const opened = await click($('.studio-bar .btn-accent'));
  ok('Download answers to the first click after the title was changed', opened && !!$('.menu') && st.app.title === 'Senior Analyst');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  const talk = $('.insp-body input[type="datetime-local"]');
  talk.value = '0202-03-15T10:30';
  talk.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(40);
  eq('a year that is still being typed changes nothing', [talk.isConnected, st.app.interviewAt, st.app.status], [true, '', 'draft']);

  // ---- the list on the left
  for (let i = 0; i < 25; i++) await store.saveApp(Object.assign(store.newApp(), { title: 'Filler ' + i }));
  await main.navigate('memory', { tab: 'file' });
  const search = () => $('.side-search input');
  search().focus();
  search().value = 'Filler';
  search().dispatchEvent(new Event('input', { bubbles: true }));
  $('.app-list').scrollTop = 200;
  const scrolled = $('.app-list').scrollTop;
  await store.saveSettings();
  eq('the list stays where it was scrolled to, and the search keeps the keyboard', [scrolled > 0, $('.app-list').scrollTop, document.activeElement === search()], [true, scrolled, true]);
  search().value = '';
  search().dispatchEvent(new Event('input', { bubbles: true }));
  for (const a of state.apps.filter((x) => /^Filler /.test(x.title))) { await store.removeApp(a.id); await store.emptyTrash(a.id); }

  // ---- memory.md as text
  const raw = () => $('.split-body textarea');
  const whole = raw().value;
  clearToasts();
  type(raw(), whole.replace('## Career story', '# Career story'));
  button('Save changes').click();
  await dialogClick('Save');
  ok('a text without one of its headings is not saved', await waitFor(() => /## Career story/.test(toastText()), 3000) && (await host.store.read('memory.md')).includes('Kept for good.'), toastText());
  type(raw(), whole.replace('Kept for good.', 'Changed as text.'));
  byText('.subnav button', 'Profile').click();
  ok('leaving with unsaved text asks', await dialogClick('Save'));
  ok('and saves it', await waitFor(() => /Changed as text\.$/.test(state.memory.story) && $('.subnav .on').textContent === 'Profile', 3000), state.memory.story.slice(-40));
  eq('nothing is left to ask about at the end', util.unsaved.size, 0);
  const broken = whole.replace('## Career story', 'Career story');
  await host.store.write('memory.md', broken);
  await store.reloadMemory();
  const copy = host.damaged.get('memory.md');
  ok('a heading that went missing in another program costs nothing: the file is kept as a copy', copy && (await host.store.read(copy)) === broken, copy);
  host.damaged.delete('memory.md');
  await host.store.write('memory.md', whole);
  await store.reloadMemory();
  store.addFacts('Test', [{ fact: 'A fact to keep' }]);
  await store.saveMemory();
  await main.navigate('memory', { tab: 'facts' });
  $('.btn', byText('.fact', 'A fact to keep')).click();
  await waitFor(() => $('.overlay textarea'));
  $('.overlay textarea').value = '  ';
  await dialogClick('Save');
  ok('an emptied fact stays as it was', state.memory.facts.some((f) => f.fact === 'A fact to keep'));

  // ---- attached files
  const read = async (name, data) => (await extractText(new File([data], name))).text;
  eq('text files of older Windows programs keep their umlauts', [await read('a.txt', new Uint8Array([0x47, 0x72, 0xfc, 0xdf, 0x65])), await read('b.txt', 'Grüße'), await read('c.txt', new Uint8Array([0xff, 0xfe, 0xfc, 0x00]))], ['Grüße', 'Grüße', 'ü']);
  const box = '<w:txbxContent><w:p><w:r><w:t>Line one</w:t></w:r></w:p><w:p><w:r><w:t>Line two</w:t></w:r></w:p></w:txbxContent>';
  const word = `<w:document xmlns:w="w" xmlns:mc="mc"><w:body><w:p><w:r><w:t>Before</w:t></w:r><w:r><mc:AlternateContent><mc:Choice>${box}</mc:Choice><mc:Fallback>${box}</mc:Fallback></mc:AlternateContent></w:r></w:p></w:body></w:document>`;
  eq('a text box in Word is read once, line by line', await read('cv.docx', await util.zip([{ name: 'word/document.xml', data: word }])), 'Before\nLine one\nLine two');
  await throws('a PDF that is none is explained in plain words', () => read('cv.pdf', 'not a PDF'), /This PDF is damaged/);

  // ---- the Radar
  const { radar } = engine;
  const base = `http://127.0.0.1:${window.__fakeAiPort}/radar/`;
  const real = src.ENDPOINTS.ba;
  const wait = src.RETRY.ms;
  src.RETRY.ms = 0;
  let baBase = () => base + 'day1/ba';
  Object.defineProperty(src.ENDPOINTS, 'ba', { get: () => baBase(), configurable: true, enumerable: true });
  await engine.switchCountry('de');
  await engine.remove('de');
  await engine.switchCountry('de');

  // setting it up for the first time
  const crumbs = () => ($('.steps .step.on') || {}).textContent || '';
  const chips = () => $$('.gapchip').map((c) => c.textContent);
  await main.navigate('radar', { country: 'de' });
  type($('#view textarea'), state.memory.story + ' Typed in the Radar.');
  await main.navigate('settings');
  await main.navigate('radar');
  ok('a background typed while the Radar is set up survives leaving', $('#view textarea').value.endsWith('Typed in the Radar.') && !/Typed in the Radar/.test(state.memory.story));
  type($('#view textarea'), state.memory.story);
  button('Continue').click();
  await waitFor(() => /What you want/.test(crumbs()));
  type($('#view input[aria-label="Jobs you want"]'), 'Controlling, Buchhal');
  type($('#view textarea'), 'No night shifts.');
  await main.navigate('settings');
  await main.navigate('radar');
  eq('so do the wishes, with the word that was still being typed', [/What you want/.test(crumbs()), chips(), $('#view textarea').value], [true, ['Controlling', 'Buchhal'], 'No night shifts.']);
  button('Continue').click();
  await waitFor(() => /Check/.test(crumbs()), 15000);
  type($('#view input[aria-label="Employers to avoid"]'), 'Hansa Kontor');
  await sleep(700);
  ok('it is kept while the window is open too', JSON.stringify(await host.store.readJson('radar-draft-de.json')).includes('Hansa Kontor'));
  await main.navigate('applications');
  await main.navigate('radar');
  ok('and so is the last step, with what the AI filled in', /Check/.test(crumbs()) && chips().includes('Hansa Kontor') && !!$('#radar-filled') && !radar.profile.on, [crumbs(), chips()]);
  button('Back').click();
  button('Back').click();
  ok('all three steps can be walked back', await waitFor(() => /Your CV/.test(crumbs())));
  await main.navigate('settings');
  await engine.remove('de');
  await engine.switchCountry('de');
  eq('deleting the Radar deletes that too', await host.store.exists('radar-draft-de.json'), false);

  const sources = Object.fromEntries(Object.keys(src.SOURCES).map((id) => [id, id === 'ba']));
  const p = prof.normalizeProfile({ ...prof.defaultProfile('de'), titles: ['Controlling', 'Buchhaltung'], types: ['student'], places: [{ name: 'Hamburg', km: 30 }], on: true, auto: false, reader: false, sources });
  await engine.updateProfile(p);

  // changing it later
  const overlay = () => $('.overlay');
  const edit = async () => { await main.navigate('radar', { edit: true }); return $('#view input[aria-label="Skills"]'); };
  const answer = async (label) => { const gone = main.navigate('settings'); const asked = !!(await waitFor(overlay, 1500)); if (asked) await dialogClick(label); await gone; return asked; };
  await edit();
  eq('an edit without a change is left without a question', await answer('Save'), false);
  type(await edit(), 'Excel');
  const gone = main.navigate('settings');
  await waitFor(overlay);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await sleep(60);
  ok('one with a change asks, and Escape is no answer', !!overlay() && /Save your changes to the search in Germany/.test(overlay().textContent));
  await dialogClick('Save');
  await gone;
  eq('Save saves', radar.profile.skills, ['Excel']);
  type(await edit(), 'SAP');
  eq('Discard discards', [await answer('Discard'), radar.profile.skills], [true, ['Excel']]);
  type(await edit(), 'DATEV');
  for (let i = 0; i < 2; i++) $('#radar-job .gapchip button').click();
  clearToasts();
  await answer('Save');
  ok('changes that cannot be saved yet are kept', /Add at least one job you want/.test(toastText()) && /kept under Edit search/.test(toastText()) && radar.profile.titles.length === 2, toastText());
  clearToasts();
  await edit();
  ok('and are there again', /not saved yet/.test($('#view').textContent) && $$('.gapchip', $('#radar-you')).map((c) => c.textContent).join() === 'Excel,DATEV', $$('.gapchip').map((c) => c.textContent));
  button('Cancel').click();
  await waitFor(() => button('Search now'));
  eq('Cancel means it: no question, and nothing is kept', [!!overlay(), radar.profile.skills, await host.store.exists('radar-draft-de.json')], [false, ['Excel'], false]);
  await main.navigate('settings');
  eq('nothing is left to ask about', util.unsaved.size, 0);
  await engine.updateProfile(p);
  let n = 0;
  baBase = () => base + (n++ === 0 ? 'day1/down/ba' : 'day1/ba');
  src.RETRY.perMinute = 0;                                         // the question that fails is not asked a second time
  const first = await engine.search();
  const ba = first.sources.find((s) => s.id === 'ba');
  ok('a source that answered only a part says so', !ba.error && ba.found > 0 && /stayed without an answer/.test(ba.note), ba);
  ok('and is asked for the same days again', !radar.profile.run.ok.ba, radar.profile.run.ok);
  await engine.search();
  ok('until it has answered everything', !!radar.profile.run.ok.ba);

  await engine.updateProfile({ ...radar.profile, titles: ['Controlling'] });      // starts over
  radar.jobs = [];
  baBase = () => base + 'day1/ba';
  const down = engine.subscribe((what) => { if (what === 'progress' && /Arbeitsagentur done/.test(radar.progress)) baBase = () => base + 'day1/down/ba'; });
  await engine.search();
  down();
  const bare = radar.jobs.filter((j) => j.missed).map((j) => j.id);
  ok('an ad whose text did not arrive is listed all the same', bare.length > 0 && radar.jobs.every((j) => !j.text), radar.jobs.map((j) => [j.id, j.missed]));
  baBase = () => base + 'day1/ba';
  await engine.search();
  ok('and gets its text with the next search', radar.jobs.length > 0 && radar.jobs.every((j) => j.text && !j.missed), radar.jobs.map((j) => [j.id, j.text.length, j.missed]));

  const waiting = Array.from({ length: 12 }, (_, i) => ({ id: 'ba-Q-' + i, source: 'ba', title: 'Werkstudent Controlling', company: 'Queue ' + i, place: '20457 Hamburg', points: [], remote: false, kinds: ['student'], jobs: [], agency: false, url: '', posted: new Date().toISOString(), text: '', excerpt: false, detail: { system: 'ba', ref: 'Q-' + i } }));
  radar.queue = waiting;
  const stop = engine.subscribe((what) => { if (what === 'progress' && /^Reading ads/.test(radar.progress)) engine.stopSearch(); });
  await engine.search().catch(() => {});
  stop();
  eq('ads that were waiting to be read are still waiting after a search was stopped', radar.queue.length, 12);

  await engine.remove('de');
  delete src.ENDPOINTS.ba;
  src.ENDPOINTS.ba = real;
  Object.assign(src.RETRY, { ms: wait, perMinute: 3 });
  await store.removeApp(app.id);
  await main.navigate('compose');
  clearToasts();
});
