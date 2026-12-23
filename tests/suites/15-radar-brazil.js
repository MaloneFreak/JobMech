// The Radar in Brazil: reading Portuguese adverts, Gupy's server for candidates, and two countries side by side.
// The job boards are tests/fake-ai.ps1 with the made-up adverts in tests/fixtures/radar.
T.run('15-radar-brazil', async () => {
  const { ok, eq, waitFor, $, $$, type, mod, toastText, dialogClick, menuClick } = T;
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
  const { COUNTRIES, CODES } = await mod('radar/countries.js');
  const { country } = await mod('countries.js');
  const { requests } = await mod('ai/mock.js');
  const { radar } = engine;
  const base = `http://127.0.0.1:${window.__fakeAiPort}/radar/`;
  const pointAt = (day) => Object.assign(src.ENDPOINTS, {
    ba: base + day + '/ba', arbeitnow: base + day + '/arbeitnow', gupy: base + day + '/gupy', adzuna: base + day + '/adzuna/{country}', jsearch: base + day + '/jsearch', greenhouse: base + day + '/greenhouse',
  });
  const asked = async () => { const v = JSON.parse((await host.http({ url: base + 'log' })).body || '[]'); return Array.isArray(v) ? v : [v]; };
  const view = () => $('#view').textContent;
  const btn = (label, r = $('#view')) => $$('button', r).find((b) => !b.classList.contains('hidden') && b.textContent.trim() === label) || null;
  const card = (title) => $$('.job').find((c) => $('.h2', c).textContent === title) || null;
  /** Compares a table of cases and names only those that went wrong. */
  const table = (name, rows, fn) => { const bad = rows.map((r) => [r[0], fn(...r.slice(0, -1)), r[r.length - 1]]).filter((r) => r[1] !== r[2]); eq(name, bad, []); };

  // ---- every country is complete
  eq('each country has all its parts', CODES.filter((c) => { const x = COUNTRIES[c]; return !(country(x.market).code === x.market && x.sources.every((s) => src.SOURCES[s] && src.READ[s]) && x.types.length && places.townNames(3, c).length === 3 && boards.BOARDS[c].length); }), []);

  // ---- titles
  const cover = (a, b) => { const c = match.titleCoverage(a, b, 'br'); return c >= 0.88 ? 'yes' : c >= 0.5 ? 'partly' : 'no'; };
  table('a wanted job is found under its other forms', [
    ['Enfermeira', 'Enfermeiro(a) Assistencial - UTI', 'yes'], ['Desenvolvedor Java', 'Desenvolvedora Java Pleno', 'yes'], ['Vendedor', 'Consultor de Vendas', 'yes'], ['Contador', 'Analista Contábil', 'yes'], ['Engenheiro civil', 'Engenheiro(a) Civil Sênior', 'yes'],
    ['Administração', 'Estágio em Administração', 'yes'], ['Marketing', 'Estagiário(a) de Marketing Digital', 'yes'], ['Advogado', 'Advocacia Trabalhista', 'yes'], ['Auxiliar administrativo', 'Assistente Administrativo', 'partly'],
    ['Analista financeiro', 'Analista de Marketing', 'no'], ['Técnico de enfermagem', 'Enfermeiro', 'no'], ['Java', 'JavaScript Developer', 'no'], ['Contador', 'Controller', 'no']], cover);

  // ---- languages, education
  const level = (s, code) => { const n = match.languageNeed(text.withoutWishes(s), code); return n ? n.rank : null; };
  table('the level asked for is read in Portuguese', [
    ['Inglês fluente (obrigatório)', 'en', 5], ['Inglês avançado para conversação e escrita', 'en', 5], ['Inglês intermediário', 'en', 3], ['Inglês - nível intermediário ou avançado.', 'en', 3], ['Inglês técnico para leitura', 'en', 3], ['Conhecimento básico em inglês', 'en', 2],
    ['Inglês e espanhol fluentes', 'es', 5], ['Inglês fluente e espanhol intermediário', 'es', 3], ['Boa comunicação em português', 'pt', 4], ['Não é necessário inglês', 'en', 0], ['Inglês será um diferencial', 'en', null], ['Desejável inglês intermediário', 'en', null],
    ['Diferenciais:\nInglês avançado\nPower BI', 'en', null], ['Diferenciais: Inglês e espanhol intermediários', 'es', null], ['Requisitos desejáveis\nInglês fluente\nRequisitos obrigatórios\nEspanhol fluente', 'es', 5], ['Reembolso para idiomas (inglês ou espanhol);', 'en', null], ['Oferecemos bolsas de inglês e cursos', 'en', null]], level);
  table('and so is the education', [
    ['Ensino superior completo em Administração, Economia ou áreas afins', 4], ['Ensino médio completo', 1], ['Cursando superior em Engenharia', 3], ['Superior completo ou cursando em Contabilidade', 3], ['Técnico em Enfermagem completo com Coren ativo', 2],
    ['Graduação completa em Enfermagem; Pós-graduação em UTI', 5], ['Formação superior completa. Desejável MBA', 4], ['Pós-graduação será um diferencial', 0], ['Estar matriculado no curso de Direito, a partir do 5º período', 3]], (s) => { const n = match.educationNeed(text.withoutWishes(s)); return n ? n.rank : 0; });

  // ---- places
  table('places are understood, also when several towns share a name', [
    ['Belo Horizonte - MG', 'Belo Horizonte-MG here sure'], ['São Paulo, São Paulo, Brazil', 'São Paulo-SP here sure'], ['Campinas, São Paulo', 'Campinas-SP here sure'], ['Santa Luzia - PB', 'Santa Luzia-PB here sure'], ['Embu-Guaçu, SP', 'Embu-Guaçu-SP here sure'], ['Curitiba | On-site', 'Curitiba-PR here sure'],
    ['Sao Paulo or Rio de Janeiro', 'São Paulo-SP+Rio de Janeiro-RJ here sure'], ['Minas Gerais, Brasil', 'MG here sure'], ['Remoto, Brasil', ' here sure remote'], ['LATAM (Remote)', ' here sure remote'], ['Buenos Aires', 'Buenos Aires-PE here'], ['Buenos Aires, Argentina', ''], ['New York, NY', ''], ['Colombo, Sri Lanka', '']],
  (s) => { const r = places.readPlace(s, 'br'); return [[...r.towns.map((t) => `${t.name}-${t.state}`), ...r.states].join('+') + (r.here ? ' here' : ''), r.sure ? 'sure' : '', r.remote ? 'remote' : ''].filter(Boolean).join(' '); });
  const km = Math.round(places.distanceKm(places.findTown('Belo Horizonte', 'br'), places.findTown('Rio de Janeiro', 'br')));
  ok('distances are right', km > 325 && km < 355, km);
  eq('lines that a feed glued together are taken apart, names with a capital inside are not', text.unglue('Responsabilidades e atribuiçõesGarantir a qualidadeAtuar com JavaScript no iFood;Coren ativo;- Boa escrita'), 'Responsabilidades e atribuições\nGarantir a qualidade\nAtuar com JavaScript no iFood;\nCoren ativo;\n- Boa escrita');

  // ---- the verdict
  const nurse = { country: 'br', titles: ['Enfermeiro'], types: ['full'], years: 0, places: [{ name: 'Belo Horizonte - MG', km: 30, lat: -19.92, lon: -43.94 }] };
  const judge = (job, p = {}) => match.judge({ title: 'Enfermeiro', company: 'X', place: 'Belo Horizonte - MG', text: '', kinds: ['full'], ...job }, prof.normalizeProfile({ ...nurse, ...p }));
  const left = (job, p, want) => [JSON.stringify([job, p || {}]), job, p, want];
  table('what does not fit is left out for the right reason', [
    left({ title: 'Banco de Talentos - Enfermeiro' }, {}, 'pool'), left({ title: 'Enfermeiro (PCD)' }, {}, 'pcd'), left({ title: 'Enfermeiro (PCD)' }, { pcd: true }, ''), left({ title: 'Enfermeiro (vaga também para PcD)' }, {}, ''),
    left({ text: 'Vaga exclusiva para PCD e reabilitados do INSS.' }, {}, 'pcd'), left({ text: 'Auxílio Inclusão - exclusivo para PcD.' }, {}, ''), left({ text: 'Todas as nossas vagas são elegíveis para pessoas com deficiência.' }, {}, ''),
    left({ place: 'Montes Claros - MG' }, {}, 'place'), left({ place: 'Montes Claros - MG' }, { anywhere: true }, ''), left({ place: 'Bahia, Brasil' }, {}, 'place'), left({ place: 'Minas Gerais, Brasil' }, {}, ''), left({ place: 'Contagem - MG' }, {}, ''),
    left({ place: 'Campinas, São Paulo' }, { places: [{ name: 'São Paulo - SP', km: 30, lat: -23.55, lon: -46.63 }] }, 'place'), left({ place: 'Remoto, Brasil', remote: true }, {}, 'place'), left({ place: 'Remoto, Brasil', remote: true }, { remote: true }, ''),
    left({ title: 'Estágio Enfermeiro', kinds: ['intern'] }, {}, 'type'), left({ company: 'Luandre RH' }, { never: { agencies: true } }, 'agency')], (_, job, p) => judge(job, p).out);
  const notes = (s, p) => judge({ text: s }, p).reasons.filter((r) => r.kind !== 'good').map((r) => r.text).join('; ');
  const pt = { languages: [{ code: 'pt', level: 'native' }] };
  table('conditions are read from the sentences of the ad', [
    ['Experiência mínima de 5 anos em UTI.', {}, 'Asks for about 5 years of experience'], ['Mínimo de 1 ano de experiência na função.', {}, 'Asks for about 1 year of experience'], ['Experiência de 2 a 4 anos em planejamento.', {}, 'Asks for about 2 years of experience'],
    ['Somos uma empresa com mais de 20 anos de experiência no mercado.', {}, ''], ['Jornada de 44h semanais.', { maxHours: 30 }, '44 hours a week, your limit is 30'], ['Carga horária: 6 horas por dia', { maxHours: 20 }, '30 hours a week, your limit is 20'],
    ['Vale alimentação para jornada acima de 6 horas diárias.', { maxHours: 20 }, ''], ['Ensino superior completo.', { education: 'tecnico' }, 'Asks for more education than you have'], ['Ensino superior completo.', { education: 'cursando' }, 'Asks for a finished degree'],
    ['Inglês ou espanhol fluente.', pt, 'Asks for more English than you have'], ['Espanhol ou inglês fluente.', { languages: [...pt.languages, { code: 'en', level: 'C1' }] }, ''], ['Vaga afirmativa para mulheres.', {}, 'Reserved for a group of people: check whether that includes you'],
    ['Candidate-se em vagas sinalizadas como exclusivas ou não para pessoas com deficiência.', {}, '']], notes);

  // ---- a Radar from before there were countries
  pointAt('day1');
  const real = u.clone(boards.BOARDS);
  boards.BOARDS.de.splice(0, 99, { system: 'greenhouse', slug: 'acme-energy' });
  boards.BOARDS.br.splice(0, 99, { system: 'greenhouse', slug: 'acme-brasil' });
  await host.store.writeJson('radar.json', { v: 1, on: true, auto: false, titles: ['Controlling'], types: ['student'], places: [{ name: 'Hamburg', km: 30, lat: 53.55, lon: 10 }], languages: [{ code: 'de', level: 'C1' }, { code: 'pt', level: 'native' }], skills: ['Excel'], years: 2,
    sources: { ba: true, arbeitnow: false, companies: false, adzunaId: 'id-42' }, run: { last: '', usage: { jsearch: { [u.isoDate()]: 3 } } } });
  await engine.load();
  eq('its search goes on as the one for Germany', [radar.country, radar.profile.on, radar.profile.titles, radar.profile.sources.arbeitnow, radar.usage.jsearch[u.isoDate()], radar.all.br.profile.on], ['de', true, ['Controlling'], false, 3, false]);
  await engine.search();
  const german = radar.jobs.map((j) => j.id).sort();
  ok('and finds jobs as before', german.length > 0, german);

  // ---- set-up of the second country
  await store.clearDraft();
  await main.navigate('radar');
  btn('Brazil').click();
  ok('the other country is one click away and starts with its set-up', await waitFor(() => /Where do you want to work/.test(view()) && !!btn('Back to Germany') && $('.pick.on').textContent === 'Brazil'));
  btn('Continue').click();
  const titles = await waitFor(() => $('[aria-label="Jobs you want"]'));
  titles.value = 'Enfermeira';
  btn('Employee (CLT)').click();
  type($('[aria-label="Place"]'), 'Xyzlândia');
  btn('Continue').click();
  ok('the AI completes the search', await waitFor(() => /Is this right/.test(view())));
  const chips = (section) => $$(`#radar-${section} .gapchip`).map((c) => c.textContent);
  /** The entries of one field, by its name. */
  const entries = (label) => $$('.gapchip', $(`[aria-label="${label}"]`).parentElement).map((c) => c.textContent);
  eq('with Portuguese names for the job, and what Germany already knows about the person', [chips('job'), entries('Skills'), $$('[aria-label="Language"]').map((s) => s.value)], [['Enfermeira', 'Enfermeiro', 'Enfermeiro assistencial', 'Registered nurse'], ['Excel', 'Curativos'], ['de', 'pt', 'en', 'es']]);
  eq('with the course she takes and what she does not have', [$('[aria-label="Course"]').value, entries('What you do not have')], ['Enfermagem', ['CNH']]);
  const ask = requests.filter((r) => r.task === 'search').pop();
  ok('the AI is asked about Brazil', /job search in Brazil/.test(ask.system) && /Brazilian job boards/.test(ask.user) && /"education"/.test(ask.user) && !/German/.test(ask.system + ask.user.split('TASK')[1]), ask.user.split('TASK')[1]);
  eq('the form asks what matters there', [$('[aria-label="Education"]').value, /reserved for people with disabilities/.test(view()), /visa or work permit/.test(view()), /Arbeitsagentur/.test(view()), /Gupy/.test(view())], ['superior', true, false, false, true]);
  btn('Start the Radar').click();
  ok('a place nobody knows is reported with a hint', await waitFor(() => /does not know the place "Xyzlândia".*city and its state/.test(toastText())), toastText());
  type($('[aria-label="Place"]'), 'belo horizonte');
  const english = $('[aria-label="Level"]', $$('[aria-label="Language"]').find((s) => s.value === 'en').closest('.row'));
  eq('her own details outrank what the AI makes of her English', english.value, 'C1');
  english.value = 'B1';
  english.dispatchEvent(new Event('change', { bubbles: true }));
  await asked();
  btn('Start the Radar').click();
  ok('the first search runs', await waitFor(() => $$('.job').length === 2 && radar.jobs.length === 3 && !radar.running, 20000), view().slice(0, 500));

  // ---- what it found
  eq('the place gets its state', radar.profile.places.map((p) => p.name), ['Belo Horizonte - MG']);
  eq('the jobs that fit are kept, the same job from two sources once', radar.jobs.map((j) => j.id).sort(), ['gh-acme-brasil-21', 'gu-102', 'gu-110']);
  eq('everything else is counted with its reason', Object.entries(radar.profile.run.report.left).sort(), [['pcd', 1], ['place', 1], ['pool', 1], ['title', 1], ['type', 1], ['word', 1]]);
  const twin = engine.getJob('gh-acme-brasil-21');
  eq('the twin brings along what only it knew', [twin.salary, twin.more.map((m) => m.source), !!twin.until], ['R$ 4.079,61/mês', ['gupy'], true]);
  const work = engine.getJob('gu-102');
  eq('an employer who never named its page is called by its address, a confidential one is not named', [work.company, engine.getJob('gu-110').company], ['metalurgica-modelo', '']);
  ok('what asks for too much says why, in the words of the ad', work.verdict.score < twin.verdict.score && work.verdict.reasons.some((r) => /6 years/.test(r.text) && /6 anos/.test(r.quote)) && work.verdict.reasons.some((r) => /more English/.test(r.text)) && !work.verdict.reasons.some((r) => /Spanish/.test(r.text)), work.verdict);
  ok('nothing inside an ad can run', window.__radarHacked === undefined && !/[<>]/.test(engine.getJob('gu-110').text));
  const c1 = card('Enfermeiro Assistencial UTI');
  ok('the card shows pay, deadline and kind of job', c1 && /R\$ 4\.079,61\/mês/.test(c1.textContent) && /Apply by \d/.test(c1.textContent) && /Employee \(CLT\)/.test(c1.textContent) && /also on Gupy/.test(c1.textContent), c1 && c1.textContent);
  const log = (await asked()).filter((x) => /\/gupy /.test(x));
  // one question for each name of the job, several at a time, so they arrive in any order
  const q = log.map((x) => JSON.parse(x.slice(x.indexOf('{'))).params).find((x) => x.arguments.term === 'Enfermeira') || { arguments: {} };
  eq('Gupy is asked for the job, the towns around and the kind of job', [q.name, q.arguments.term, /^Belo Horizonte,.*Contagem/.test(q.arguments.city), /Rio de Janeiro/.test(q.arguments.city), /vacancy_type_effective/.test(q.arguments.jobTypes), /internship/.test(q.arguments.jobTypes)], ['search_jobs', 'Enfermeira', true, false, true, false]);
  ok('and learns nothing about the person', !log.some((x) => /lena|brandt|excel|curativos|superior|vendas/i.test(x)), log[0]);

  // ---- two countries side by side
  eq('Germany has kept its own list', radar.all.de.jobs.map((j) => j.id).sort(), german);
  radar.all.de.profile.run.visited = '2020-01-01T00:00:00.000Z';
  eq('new matches are counted for each country and together', [engine.unseen('de') > 0, engine.unseen()], [true, engine.unseen('de') + engine.unseen('br')]);
  await main.navigate('radar');
  const n = engine.unseen('de');
  btn(`Germany ${n} new`).click();
  ok('the switch shows them and leads there', await waitFor(() => radar.country === 'de' && /Controlling/.test($('.topbar').textContent) && !!btn('Brazil')), $('.topbar').textContent);
  const both = await Promise.all([engine.search({ country: 'de' }), engine.search({ country: 'br' })]);
  eq('searches in two countries run one after the other', [both.map((r) => r.sources.map((s) => s.id).sort()), radar.running], [[['ba'], ['companies', 'gupy']], null]);
  await engine.load();
  eq('both survive a restart', [radar.country, engine.active(), radar.all.br.jobs.length, radar.all.de.jobs.length], ['de', ['de', 'br'], 3, german.length]);

  // ---- an application for Brazil
  await main.navigate('radar', { country: 'br' });
  await store.clearDraft();
  btn('Create application', await waitFor(() => card('Enfermeiro Assistencial UTI'))).click();
  ok('the composer opens with the ad', await waitFor(() => /This posting comes from the Radar/.test(view()) && !!btn('Analyze the job')), view().slice(0, 300));
  const count = store.state.apps.length;
  btn('Analyze the job').click();
  ok('the ad becomes an application', await waitFor(() => store.state.apps.length === count + 1 && /How you match/.test(view())));
  const app = await store.getApp(store.state.apps.find((a) => a.id === engine.getJob('gh-acme-brasil-21').appId).id);
  eq('for the Brazilian market', app.country, 'BR');

  // ---- all of Brazil
  await engine.updateProfile({ ...u.clone(radar.profile), anywhere: true, sources: { ...radar.profile.sources, adzuna: true } });
  await host.secrets.set('radar-adzuna', 'k', '127.0.0.1');
  await asked();
  const wide = await engine.search();
  const logW = await asked();
  ok('somebody who would move is shown jobs from every state', !!engine.getJob('gu-103') && engine.getJob('gu-103').verdict.score < engine.getJob('gh-acme-brasil-21').verdict.score, wide.left);
  ok('and Gupy is asked without a place', logW.some((x) => /\/gupy /.test(x)) && !logW.some((x) => /"city"/.test(x)));
  ok('Adzuna is asked for Brazil, with the account that both countries share', logW.some((x) => /\/adzuna\/br\/1\?app_id=id-42&app_key=k&what=Enfermeira&where=Belo%20Horizonte&/.test(x)) && !!engine.getJob('az-9001'), logW.filter((x) => /adzuna/.test(x)).slice(0, 2));

  // ---- an ad that went offline
  engine.getJob('gu-102').checkedAt = engine.getJob('gu-103').checkedAt = new Date(Date.now() - 3 * 86400000).toISOString();
  await engine.search();
  eq('an ad that Gupy no longer knows leaves the list', engine.getJob('gu-103'), null);

  // ---- leaving
  await store.removeApp(app.id);
  await main.navigate('radar', { country: 'br' });
  $('.topbar [title="More"]').click();
  await menuClick('Delete the search in Brazil');
  await dialogClick('Delete');
  ok('one country can go while the other stays', await waitFor(() => radar.country === 'de' && /Controlling/.test($('.topbar').textContent)) && !(await host.store.exists('radar-jobs-br.json')) && (await host.store.exists('radar-jobs.json')) && (await host.secrets.info('radar-adzuna')).exists, [radar.country, view().slice(0, 200)]);
  await engine.remove();
  eq('with the last one everything is gone', [await host.store.exists('radar.json'), await host.store.exists('radar-jobs.json'), (await host.secrets.info('radar-adzuna')).exists, engine.active()], [false, false, false, []]);
  for (const c of CODES) boards.BOARDS[c].splice(0, 99, ...real[c]);
  eq('nothing complained that should not have', $$('.toast.bad').map((t) => t.textContent).filter((t) => !/Xyzlândia/.test(t)), []);
});
