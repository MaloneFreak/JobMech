// JSearch answers only a few questions a day. The Radar spends them on the jobs the user wants, asks for what is new
// since the last time, and says whose turn it was. And no board leaves out a name or a place without saying so.
T.run('23-radar-turns', async () => {
  const { ok, eq, waitFor, $, $$, mod } = T;
  const u = await mod('util.js');
  const host = await mod('host.js');
  const main = await mod('main.js');
  const engine = await mod('radar/engine.js');
  const src = await mod('radar/sources.js');
  const prof = await mod('radar/profile.js');
  const { radar } = engine;

  const base = `http://127.0.0.1:${window.__fakeAiPort}/radar/day1/`;
  const log = `http://127.0.0.1:${window.__fakeAiPort}/radar/log`;
  const questions = async () => [JSON.parse((await host.http({ url: log })).body || '[]')].flat().filter((x) => /\/jsearch\?/.test(x)).map((x) => { const q = new URLSearchParams(/\?(\S+)/.exec(x)[1]); return [q.get('query'), q.get('date_posted')]; });
  const only = (...ids) => Object.fromEntries(Object.keys(src.SOURCES).map((id) => [id, ids.includes(id)]));
  const profile = (country, more) => prof.normalizeProfile({ ...prof.defaultProfile(country), on: true, auto: false, reader: false, sources: only('jsearch'), ...more });
  const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();
  const texts = (list) => list.map((q) => q.text);

  // ---- what there is to ask, and in which order
  const p = profile('de', { titles: ['Pflegefachkraft', 'Altenpfleger'], also: ['Krankenpfleger', 'Nurse', 'Pflegehelfer', 'Heilerziehungspfleger', 'Pflegeberater'], places: [{ name: 'Hamburg', km: 30 }] });
  p.run.since = ago(20);
  eq('the jobs the user wants come first', texts(src.jsearchNext(p, 4)), ['Pflegefachkraft in Hamburg', 'Altenpfleger in Hamburg', 'Krankenpfleger in Hamburg', 'Nurse in Hamburg']);
  const two = { ...p, places: [{ name: 'Hamburg', km: 30 }, { name: 'Bremen', km: 30 }] };
  eq('in every place, before any other name', texts(src.jsearchNext(two, 5)), ['Pflegefachkraft in Hamburg', 'Altenpfleger in Hamburg', 'Pflegefachkraft in Bremen', 'Altenpfleger in Bremen', 'Krankenpfleger in Hamburg']);
  p.run.asked = { 'Pflegefachkraft in Hamburg': ago(1), 'Altenpfleger in Hamburg': ago(2), 'Krankenpfleger in Hamburg': ago(3) };
  eq('later they get two turns of three, and who has waited longest is next', texts(src.jsearchNext(p, 4)), ['Altenpfleger in Hamburg', 'Pflegefachkraft in Hamburg', 'Nurse in Hamburg', 'Pflegehelfer in Hamburg']);
  p.run.asked['Altenpfleger in Hamburg'] = ago(0.01);
  eq('a question that was asked a moment ago rests', texts(src.jsearchNext(p, 2)), ['Pflegefachkraft in Hamburg', 'Nurse in Hamburg']);
  p.run.since = ago(0);
  ok('unless the search was changed since', texts(src.jsearchNext(p, 9)).includes('Altenpfleger in Hamburg'));

  // nobody waits for ever: a month with one search a day
  const many = profile('de', { titles: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'], also: Array.from({ length: 12 }, (_, i) => 'B' + (i + 1)), places: [{ name: 'Hamburg', km: 30 }, { name: 'Bremen', km: 30 }] });
  many.run.since = ago(40);
  const count = {};
  let turn = 0;
  let done = 0;
  for (let day = 30; day > 0; day--) for (const q of src.jsearchNext(many, 6, turn)) { many.run.asked[q.text] = ago(day); count[q.text] = (count[q.text] || 0) + 1; turn++; if (!done && Object.keys(count).length === 36) done = 31 - day; }
  const times = (letter) => Object.entries(count).filter(([t]) => t.startsWith(letter)).map(([, n]) => n);
  ok('with many names every one has its turn, the wanted jobs more often', Object.keys(count).length === 36 && Math.min(...times('A')) > Math.max(...times('B')), count);
  ok('and the days it takes are told about right', Math.abs(src.jsearchRound(many) - done) <= 1, [src.jsearchRound(many), done]);
  eq('two countries share one plan', [src.jsearchRound(p), src.jsearchRound(p, 2)], [2, 5]);
  const br = profile('br', { titles: ['Analista de Compliance'], also: ['Analista de Riscos'], types: ['intern'], course: 'Direito', places: [{ name: 'Belo Horizonte - MG', km: 30 }] });
  eq('in Brazil the internship in the course counts as wanted', src.jsearchQuestions(br).map((q) => [q.term, q.main]), [['Analista de Compliance', true], ['estágio Direito'.toLowerCase(), true], ['Analista de Riscos', false]]);

  // ---- a search
  const real = { ...src.ENDPOINTS };
  src.ENDPOINTS.jsearch = base + 'jsearch';
  const spent = radar.usage.jsearch;
  const used = (n) => { radar.usage.jsearch = { [u.addDays(u.isoDate(), -3)]: n }; };      // requests of the last month
  radar.usage.jsearch = {};
  radar.usage.jsearchTurn = 0;
  await host.secrets.set('radar-jsearch', 'rapid-key', '127.0.0.1');
  await engine.switchCountry('de');
  await engine.remove('de');
  await engine.switchCountry('de');
  used(30);
  await host.secrets.set('radar-jsearch', 'rapid-key', '127.0.0.1');
  await engine.updateProfile(profile('de', { titles: ['Pflegefachkraft', 'Altenpfleger'], also: ['Krankenpfleger', 'Nurse', 'Pflegehelfer', 'Heilerziehungspfleger', 'Pflegeberater'], places: [{ name: 'Hamburg', km: 30 }] }));
  await questions();
  await engine.search();
  const first = await questions();
  eq('the first search asks as much as the day allows, for the ads of a month', [first.length, first[0], first.every((q) => q[1] === 'month')], [6, ['Pflegefachkraft in Hamburg', 'month'], true]);
  eq('and remembers what was asked', Object.keys(radar.profile.run.asked).sort(), first.map((q) => q[0]).sort());
  const none = await engine.search();
  eq('what is left has to wait for the next day', [await questions(), none.sources[0].note], [[], 'Today\'s searches are used up.']);

  const { asked } = radar.profile.run;
  for (const q of Object.keys(asked)) asked[q] = ago(q.startsWith('Pflegefachkraft') ? 1 : 5);
  radar.profile.run.since = ago(20);
  used(30);
  await engine.search();
  const next = Object.fromEntries(await questions());
  eq('from then on it asks for what is new since the last time', [next['Pflegefachkraft in Hamburg'], next['Altenpfleger in Hamburg'], next['Pflegeberater in Hamburg']], ['3days', 'week', 'month']);

  used(30);
  for (const q of Object.keys(asked)) delete asked[q];
  radar.profile.run.asked = {};
  src.ENDPOINTS.jsearch = `http://127.0.0.1:${window.__fakeAiPort}/radar/day1/down/jsearch`;
  const wait = src.RETRY.ms;
  src.RETRY.ms = 0;
  const failed = await engine.search();
  src.RETRY.ms = wait;
  eq('a question without an answer keeps its turn, and only what was sent is counted', [!!failed.sources[0].error, radar.profile.run.asked, radar.usage.jsearch[u.isoDate()]], [true, {}, 1]);
  src.ENDPOINTS.jsearch = base + 'jsearch';

  used(5);
  await questions();
  await engine.search();
  await engine.search();
  eq('who has asked little in the last month gets twice as much out of a day', (await questions()).length, 7);
  used(186);
  radar.profile.run.asked = {};
  await engine.search();
  eq('but never more than the plan has in a month', (await questions()).length, 4);

  // ---- on the screen
  radar.profile.run.asked = {};
  used(30);
  await engine.search();
  await main.navigate('radar');
  const details = await waitFor(() => $$('.radar-status button').find((b) => b.textContent === 'Details'));
  details.click();
  const rows = () => $$('#radar-turns tbody tr').map((r) => $$('td', r).map((c) => c.textContent));
  ok('the details say whose turn it was, and who still waits', rows().length === 2 && /Pflegefachkraft, Altenpfleger/.test(rows()[0][1]) && rows()[1].join() === 'Not yet,Pflegeberater', rows());
  ok('and how long a round takes', /takes about 2 days/.test($('#radar-turns').textContent), $('#radar-turns').textContent);

  // ---- the other boards
  const names = Array.from({ length: 12 }, (_, i) => 'Name ' + (i + 1));
  const wide = profile('de', { titles: ['Eins', 'Zwei'], also: names, places: [{ name: 'Hamburg', km: 30 }] });
  eq('the Arbeitsagentur is asked for every name', src.baQueries(wide).map((q) => q.was), ['Eins', 'Zwei', ...names]);
  const four = src.baQueries({ ...wide, places: ['Hamburg', 'Bremen', 'Kiel', 'Rostock'].map((name) => ({ name, km: 30 })) });
  eq('and with many places in each of them, for the first names', [four.length, new Set(four.map((q) => q.wo)).size, new Set(four.map((q) => q.was)).size], [40, 4, 10]);
  eq('Gupy too', new Set(src.gupyQueries(profile('br', { titles: ['Enfermeiro'], also: ['Motorista', 'Pedreiro', 'Cozinheiro', 'Garçom', 'Vendedor', 'Professor', 'Eletricista', 'Soldador', 'Recepcionista', 'Farmacêutico', 'Contador', 'Advogado'], anywhere: true })).map((q) => q.term)).size, 13);

  Object.assign(src.ENDPOINTS, real);
  await engine.remove('de');
  if (spent) radar.usage.jsearch = spent;
  await main.navigate('compose');
});
