// The writing sample: what is read from it, what the AI is told, and what must never come out of it.
T.run('13-writing-style', async () => {
  const { ok, eq, waitFor, $, $$, byText, type, mod, sleep, toastText } = T;
  const store = await mod('store.js');
  const host = await mod('host.js');
  const main = await mod('main.js');
  const st = await mod('style.js');
  const hz = await mod('humanizer.js');
  const ctx = await mod('ai/context.js');
  const prompts = await mod('ai/prompts.js');
  const pipe = await mod('ai/pipeline.js');
  const { requests } = await mod('ai/mock.js');
  const u = await mod('util.js');
  const id = store.state.apps[0].id;
  const sub = async (label) => { byText('.subnav button', label).click(); await sleep(80); };

  const EN = [
    'I kept the club accounts for two years, mostly on Sunday evenings. Nobody else wanted the job, so I learned it by doing it badly first. The treasurer before me had left a shoebox of receipts and a spreadsheet that did not add up.',
    'So I started again from the bank statements. It took three weekends. By the end we knew what every tournament cost, and we stopped renting the second court because hardly anyone used it.',
    'I would do it again, but I would ask for help sooner. Write to me at coach@example.com or call +49 170 5550199 if you want the template. The club still uses it, which I am quietly proud of, and the new treasurer has already changed half of it.',
  ];
  const DE = [
    'Ich habe die Kasse des Vereins zwei Jahre lang geführt, meistens am Sonntagabend. Niemand sonst wollte die Aufgabe, also habe ich sie gelernt, indem ich sie zuerst schlecht gemacht habe.',
    'Dann habe ich mit den Kontoauszügen von vorn angefangen, und das hat drei Wochenenden gedauert. Am Ende wussten wir, was jedes Turnier kostet, und wir haben den zweiten Platz nicht mehr gemietet, weil ihn kaum jemand genutzt hat.',
    'Ich würde es wieder machen, aber ich würde früher um Hilfe bitten. Die Vorlage nutzt der Verein noch immer, und die neue Kassenwartin hat sie schon zur Hälfte umgebaut.',
  ];

  // ---- reading a text
  const letter = ['Alex Example', 'Sample Street 5 | 20095 Hamburg', '', 'Dear Ms Smith,', '', ...EN, '', '- Excel', '- Power BI', '', 'Kind regards'].join('\n');
  const stats = st.styleStats(letter);
  ok('only running text counts, not the address, the greeting or the list', stats.enough && stats.sentences === 8 && stats.perSentence >= 12 && stats.perSentence <= 17, stats);
  const cvText = 'Alex Example\nWORK EXPERIENCE\nAnalyst, Example AG\n- Monthly reports in Excel\n- Invoices checked\nEDUCATION\nB.Sc. Economics\nSKILLS\nExcel, SQL, SAP';
  eq('a CV made of headings and bullets is not enough to learn from', [st.styleStats(cvText).words, st.styleStats(cvText).enough], [0, false]);
  const all = st.styleExcerpt(letter);
  ok('sentences with contact details never leave the computer', !/@|5550199/.test(all) && all.includes('The club still uses it'), all.slice(-260));
  const wrapped = 'The committee asked for one number per tournament, and it took me a while to under-\nstand why. They had to defend the budget in front of people who had never seen the\naccounts. One number was all they could carry into that room.';
  eq('lines broken by a PDF are put together again', st.styleExcerpt(wrapped), 'The committee asked for one number per tournament, and it took me a while to understand why. They had to defend the budget in front of people who had never seen the accounts. One number was all they could carry into that room.');
  eq('abbreviations do not end a sentence', st.styleStats('Ich habe z. B. mit Dr. Meier und Frau Prof. Schulz an der Auswertung gearbeitet. Das war gut.').sentences, 2);
  eq('languages are told apart', [st.guessLang(EN[0]), st.guessLang(DE[0]), st.guessLang('Eu cuidei das contas do clube por dois anos, quase sempre aos domingos, e não foi fácil para mim.'), st.guessLang('12 34 56')], ['en', 'de', 'pt', '']);
  const both = [...EN, ...DE].join('\n\n');
  eq('passages in the language of the document are preferred', [st.styleExcerpt(both, { lang: 'de' }), st.styleExcerpt(both, { lang: 'en' }).startsWith('I kept the club')], [DE.join('\n\n'), true]);
  eq('without any in that language the others are used', st.styleExcerpt(DE.join('\n'), { lang: 'fr' }), DE.join('\n\n'));
  const long = Array.from({ length: 60 }, (_, i) => `Paragraph ${i} starts here and says something short. ${EN[1]}`).join('\n\n');
  const cut = st.styleExcerpt(long, { maxTokens: 400 });
  ok('a long text is cut to size, with a stretch from the start and one from the middle', ctx.estimateTokens(cut) <= 400 && cut.startsWith('Paragraph 0 ') && cut.includes('Paragraph 30 ') && /[.!?]$/.test(cut), [ctx.estimateTokens(cut), cut.slice(0, 80)]);

  // ---- the screen
  await store.saveSample('');
  await main.navigate('memory', { tab: 'style' });
  ok('the tab explains itself while it is empty', await waitFor(() => /Nothing here yet/.test($('.split-body').textContent)));
  const box = $('.split-body textarea');
  type(box, 'Too short to show anything. Really.');
  ok('a text that is too short says so', await waitFor(() => /Not enough to go by yet/.test($('.split-body').textContent)));
  eq('and is not used', store.activeSample(), '');
  type(box, letter);
  ok('a real text is accepted and measured', await waitFor(() => /New documents will follow your style/.test($('.split-body').textContent) && /words, about 1\d per sentence/.test($('.split-body').textContent)), $('.split-body').textContent.slice(0, 600));
  eq('it is saved as a file of its own', (await host.store.read('writing-sample.md')).trim(), letter.trim());
  ok('memory.md does not hold it', !(await host.store.read('memory.md')).includes('club accounts'));
  ok('the passages for the AI can be looked at', $('.passages').textContent === all, $('.passages').textContent.slice(0, 200));
  await sub('Profile');
  await sub('Writing style');
  eq('the text is still there when coming back', $('.split-body textarea').value, letter.trim());

  // ---- what the AI is told, at every step
  const app = await store.getApp(id);
  const last = (task) => requests.filter((r) => r.task === task).pop();
  const inSystem = (r) => r.system.includes('HOW THE CANDIDATE WRITES') && r.system.includes('Nobody else wanted the job');
  await pipe.generateDocuments(app, {});
  ok('the CV and the letter are written with the sample at hand', inSystem(last('cv')) && inSystem(last('letter')));
  ok('the editing pass measures the text against it', last('edit').user.includes('Nobody else wanted the job') && last('edit').user.includes('does not sound like the person in the sample'));
  ok('the sample is kept apart from the facts', [last('cv'), last('letter')].every((r) => !r.user.includes('club accounts') && r.system.includes('take no fact, name, number, event or motive from it')) && !store.memoryForAi().includes('club accounts'));
  ok('the language of the document wins over the language of the sample', last('letter').system.includes('Carry over the habits, not the words, and write correct, natural German.'));
  ok('dashes and stock phrases stay banned', last('letter').system.includes('the ban on dashes and stock phrases'));
  await pipe.refine(app, 'letter', 'Shorter please', {});
  ok('a change on request keeps the style', inSystem(last('refine-letter')));

  // ---- switched off
  store.state.settings.ai.matchStyle = false;
  await pipe.generateDocuments(app, {});
  ok('switched off, nothing of it is sent', ['cv', 'letter', 'edit'].every((t) => !/club accounts|HOW THE CANDIDATE WRITES|person in the sample/.test(last(t).system + last(t).user)));
  store.state.settings.ai.matchStyle = true;
  eq('no empty block is left behind without a sample', prompts.sampleBlock(app, null), '');

  // ---- small models: the sample shrinks with the budget and the whole request still fits
  const keep = JSON.parse(JSON.stringify(store.state.memory));
  const client = await mod('ai/client.js');
  try {
    store.state.memory.story = Array.from({ length: 160 }, (_, i) => `Project ${i}: built report number ${i} for ${i * 3} users at Hansa Freight in 2025 with Excel and SQL.`).join('\n');
    await store.saveSample(long);
    client.noteLimit(client.activeConfig(), 8000);
    await pipe.generateDocuments(app, {});
    const sizes = ['cv', 'letter', 'edit'].map((t) => ctx.estimateTokens(last(t).system) + ctx.estimateTokens(last(t).user));
    const room = ['cv', 'letter', 'edit-letter'].map((t) => ctx.budgetFor(client.activeConfig(), 8000, t).maxInput);
    ok('with an 8,000 token limit every request stays inside its budget', sizes.every((n, i) => n <= room[i]), { sizes, room });
    ok('and the sample is still part of it', last('cv').system.includes('Paragraph 0 starts here'));
  } finally {
    client.resetRateState();
    Object.assign(store.state.memory, keep);
    pipe.clearDigestCache();
    await host.store.remove('story-digest.json').catch(() => {});
  }

  // ---- wording that was copied instead of learned
  await store.saveSample(letter);
  const c = u.clone(await store.getApp(id));
  const find = (a, material = store.memoryForAi()) => hz.assess(a, hz.sourcesFor(a, material, store.state.sample)).flags.filter((f) => f.kind === 'copied');
  eq('documents in their own words raise nothing', find(c).length, 0);
  c.letter.paragraphs[1] = 'In my club, by the end we knew what every tournament cost. That helped.';
  eq('a passage lifted from the sample is pointed out', find(c).map((f) => [f.path, f.match]), [['letter.paragraphs.1', 'by the end we knew what every tournament cost']]);
  eq('unless the same words are in the career story', find(c, store.memoryForAi() + '\n' + EN[1]).length, 0);
  const n = u.clone(c);
  n.letter.paragraphs[1] = 'I looked after 4711 receipts.';
  ok('a number from the sample is not a verified fact', hz.assess(n, hz.sourcesFor(n, store.memoryForAi(), 'We had 4711 receipts in that shoebox.')).flags.some((f) => f.kind === 'number' && f.match === '4711'));

  // ---- the other screens know about it
  await main.navigate('studio', { id });
  byText('.inspector .tabs button', 'Review').click();
  ok('the review tab says the sample is followed', await waitFor(() => /Follows your writing sample/.test($('.inspector .insp-body').textContent)));
  await store.saveSample('');
  eq('clearing the text removes the file', await host.store.exists('writing-sample.md'), false);
  await main.navigate('studio', { id });
  byText('.inspector .tabs button', 'Review').click();
  const link = await waitFor(() => byText('.inspector .linklike', 'Add a text you wrote'));
  ok('without one the review tab offers to add it', !!link);
  link.click();
  ok('and leads to the right place', await waitFor(() => $('.subnav button.on') && /Writing style/.test($('.subnav button.on').textContent)));
  eq('nothing complained along the way', $$('.toast.bad').map((t) => t.textContent), []);
});
