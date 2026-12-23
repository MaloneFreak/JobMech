// The screens in Brazilian Portuguese. run.ps1 changes the language and loads the page again before this suite, because
// the language is settled while the page loads. Suites 01 to 15 are the same screens in English.
T.run('16-portuguese', async () => {
  const { ok, eq, throws, waitFor, $, $$, byText, type, mod, sleep, toastText, dialogClick, menuClick } = T;
  const i18n = await mod('i18n.js');
  const { tr } = i18n;
  const pt = (await mod('i18n/pt.js')).default;
  const store = await mod('store.js');
  const host = await mod('host.js');
  const main = await mod('main.js');
  const util = await mod('util.js');
  const engine = await mod('radar/engine.js');
  const src = await mod('radar/sources.js');
  const boards = await mod('radar/companies.js');
  const { COUNTRIES } = await mod('radar/countries.js');
  const { requests } = await mod('ai/mock.js');
  const { state } = store;
  const { radar } = engine;

  eq('the window runs in Portuguese', [i18n.uiLang(), i18n.locale(), document.documentElement.lang], ['pt', 'pt-BR', 'pt-BR']);
  eq('the language follows the choice, then Windows, then English', [['pt', 'en-US'], ['en', 'pt-BR'], ['', 'pt-BR'], ['', 'pt-PT'], ['', 'de-DE'], ['xx', undefined]].map((x) => i18n.pickLanguage(...x)), ['pt', 'en', 'pt', 'pt', 'en', 'en']);

  // ---- the dictionary against the code
  const files = {};
  const read = async (path) => {
    if (files[path] !== undefined) return;
    files[path] = '';
    const code = files[path] = await (await fetch('/js/' + path)).text();
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
    for (const m of code.matchAll(/(?:from |import\()'(\.{1,2}\/[^']+\.js)'/g)) await read(new URL(dir + m[1], 'http://x/').pathname.slice(1));
  };
  await read('boot.js');
  ok('all modules are looked at', Object.keys(files).length > 35, Object.keys(files).length);
  const plain = (s) => s.replace(/\\(u\{?([0-9a-fA-F]+)\}?|[\s\S])/g, (m, c, hex) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : c === 'n' ? '\n' : c === 't' ? '\t' : c));
  /** The key of a template literal that starts at the backtick in `at`. */
  const template = (code, at) => {
    let key = ''; let n = 0; let i = at + 1;
    while (code[i] !== '`') {
      if (code[i] === '\\') { key += code.slice(i, i + 2); i += 2; continue; }
      if (code.startsWith('${', i)) {
        let depth = 1; i += 2;
        while (depth) {
          const c = code[i];
          if (c === '`') { i = template(code, i).end; continue; }
          if (c === "'" || c === '"') { i++; while (code[i] !== c) i += code[i] === '\\' ? 2 : 1; } else if (c === '{') depth++; else if (c === '}') depth--;
          i++;
        }
        key += `{${n++}}`; continue;
      }
      key += code[i++];
    }
    return { key: plain(key), end: i + 1 };
  };
  const used = new Map();
  for (const [file, code] of Object.entries(files)) {
    if (file === 'i18n.js' || file.startsWith('i18n/')) continue;
    for (const m of code.matchAll(/(?<![\w.])tr\(\s*(['"])((?:(?!\1)[^\\\n]|\\.)*)\1/g)) used.set(plain(m[2]), file);
    for (const m of code.matchAll(/(?<![\w.])tr`/g)) used.set(template(code, m.index + 2).key, file);
    for (const m of code.matchAll(/(?<![\w.])plural\(.*?(?<=, )'([^']*\{0\}[^']*)', '([^']*\{0\}[^']*)'/g)) { used.set(m[1], file); used.set(m[2], file); }
  }
  ok('the texts of the code are found', used.size > 850, used.size);
  eq('every text of the code has a translation', [...used].filter(([k]) => !Object.hasOwn(pt, k)).map((x) => x.reverse().join(': ')), []);
  const { COUNTRIES: MARKETS, family, paper, PHOTO_TEXT } = await mod('countries.js');
  const { LANGS } = await mod('doclang.js');
  const { LANGUAGES } = await mod('radar/profile.js');
  const data = [...MARKETS.flatMap((c) => [c.name, ...c.rules, family(c.code).label, paper(c.code).label]), ...Object.values(PHOTO_TEXT), ...LANGS.map((l) => l.name), ...LANGUAGES.map((l) => l[1] || l.name || l)];
  eq('countries, their rules and languages have one too', [...new Set(data)].filter((k) => k !== 'Portugal' && !Object.hasOwn(pt, k)), []);
  const marks = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
  eq('no translation loses or invents a placeholder', Object.entries(pt).filter(([k, v]) => marks(k) !== marks(v)).map((x) => x[0]), []);
  const edges = (s) => JSON.stringify([/^\s*/.exec(s)[0], /\s*$/.exec(s)[0]]);
  eq('blanks and line ends at the edges are kept, so that parts still fit together', Object.entries(pt).filter(([k, v]) => edges(k) !== edges(v)).map((x) => x[0]), []);
  eq('no translation is empty or shows the mark for a second meaning', Object.entries(pt).filter(([, v]) => !v.trim() || v.includes('||')).map((x) => x[0]), []);
  eq('no dash that the app itself would flag', Object.entries(pt).filter(([k, v]) => /[‒–—]/.test(v) && !/[‒–—]/.test(k)).map((x) => x[1]), []);
  eq('two meanings of one word', [i18n.tr('Saved'), i18n.tr('Saved||ad')], ['Salvo', 'Salva']);

  // ---- every screen: nothing in English, nothing cut off
  const ENGLISH = /(?<![\p{L}\/@.])(the|and|your|you|with|of|to|are|is|not|this|that|from|have|has|will|when|what|which|add|save|open|search|job|jobs|more|delete|cancel|close|back|edit|show|hide|saved|copy|new|be|at|by|an|letter|settings|answer|choose|paste)(?![\p{L}.@\/])/iu;
  const squash = (s) => String(s).toLowerCase().replace(/[\s"'“”\\.,:;…·]+/g, '');
  let own = '';
  const english = []; const cut = []; let screens = 0;
  const remember = async (...extra) => { own = squash(JSON.stringify([state.profile, state.memory, state.apps, radar.jobs, ...extra])); };
  /** Looks at everything on screen now. What comes from the user, the posting or the AI may be in any language. */
  const look = (name, root = document.body) => {
    screens++;
    const say = (text) => {
      const t = text.trim();
      if (!t || !/[a-z]{2}/i.test(t)) return;
      if ((ENGLISH.test(t) || (Object.hasOwn(pt, t) && pt[t] !== t)) && !own.includes(squash(t))) english.push(name + ': ' + t.slice(0, 120));
    };
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = walk.currentNode; n; n = walk.nextNode()) {
      const el = n.nodeType === 3 ? n.parentElement : n;
      if (!el || el.closest('script, style, textarea, .sheet-wrap, .mono, .langs') || (n.nodeType === 3 && el.closest('.livetext'))) continue;
      if (n.nodeType === 3) say(n.nodeValue);
      else {
        for (const a of ['title', 'placeholder', 'aria-label', 'alt']) if (el.hasAttribute(a)) say(el.getAttribute(a));
        if (el.matches('.btn, .tabs button, .seg button, .chip, .nav button, .mi, .status-pill') && el.offsetParent) {
          const r = el.getBoundingClientRect();
          if (el.scrollWidth > el.clientWidth + 1 || (r.width && r.right > innerWidth + 1)) cut.push(`${name}: ${el.textContent.trim().slice(0, 60)} (${el.scrollWidth} in ${el.clientWidth})`);
        }
      }
    }
  };
  const view = () => $('#view').textContent;
  const btn = (label, r = document) => $$('button', r).find((b) => b.offsetParent && b.textContent.trim() === label) || null;
  const ui = await mod('ui.js');
  const closeAll = async () => { ui.closeMenu(); for (const o of $$('.overlay')) o.remove(); await sleep(30); };

  $$('.onb').forEach((x) => x.remove());
  Object.assign(state.settings, { onboarded: true });
  state.settings.ai.provider = 'mock';
  state.settings.ai.models.mock = 'mock-writer';
  await store.saveSettings();
  state.memory.story = FIX.story;
  await store.saveMemory();
  Object.assign(state.profile, { fullName: 'Lena Brandt', languages: 'German (native), English (C1)' });
  await store.saveProfile();
  await store.clearDraft();
  await remember(FIX);

  // the first-run guide
  const guide = (await mod('views/onboarding.js')).run({ refreshAi() {} });
  ok('the guide offers both languages on its first page', await waitFor(() => $('.onb .onb-lang') && /English/.test($('.onb-lang').textContent) && /Português/.test($('.onb-lang').textContent)));
  look('guide 1');
  const middle = (el) => { const r = el.getBoundingClientRect(); return Math.round(r.top + r.height / 2); };
  eq('its buttons share one line, also in the smallest window', new Set($$('.onb-foot button').map(middle)).size, 1);
  btn(tr('I already have JobMech data')).click();
  await waitFor(() => $('.overlay'));
  look('bring data over');
  await closeAll();
  for (const n of [2, 3]) { btn(tr('Continue'), $('.onb-foot')).click(); await sleep(250); look('guide ' + n); }
  btn(tr('Skip for now'), $('.onb-foot')).click();
  await guide;

  // an application from the posting to the studio
  await main.navigate('compose', { fresh: true });
  await waitFor(() => $('.compose'));
  look('new application');
  btn(tr('Analyze the job')).click();
  ok('an empty posting is refused in Portuguese', await waitFor(() => /Cole o anúncio completo/.test(toastText())), toastText());
  requests.length = 0;
  type($$('.compose textarea')[1], FIX.job);
  btn(tr('Analyze the job')).click();
  ok('the analysis works as in English', await waitFor(() => $('.tailor')), toastText());
  const id = state.apps[0].id;
  await remember(FIX, await store.getApp(id));
  look('questions');
  eq('country and language are shown in Portuguese, and stored as codes', [$$('.tailor option').some((o) => o.textContent === 'Alemanha' && o.selected), (await store.getApp(id)).country, (await store.getApp(id)).language], [true, 'DE', 'de']);
  btn(tr('Write my CV and cover letter')).click();
  await waitFor(() => $$('.overlay .gs').length === 4);
  look('writing');
  ok('the documents are written', await waitFor(() => window.__studio && $('.studio .sheet-wrap') && !$('.overlay'), 30000), ($('.overlay') || { textContent: '' }).textContent.slice(0, 300));
  const app = await store.getApp(id);
  ok('the documents keep the language of the job', /Kostenstellen/.test(app.cv.summary + JSON.stringify(app.cv.experience)) && /Sehr geehrte/.test(app.letter.salutation), app.letter.salutation);
  const sent = JSON.stringify(requests);
  ok('the AI writes what only the user reads in Portuguese', (sent.match(/in Brazilian Portuguese/g) || []).length >= 3 && !/\$\{userLanguage/.test(sent), (sent.match(/in Brazilian Portuguese/g) || []).length);
  await remember(FIX, app);
  await sleep(300);
  for (const tab of ['Revisão', 'Ajustes', 'Visual', 'Vaga', 'Entrevista']) {
    const b = byText('.inspector .tabs button', tab);
    if (!ok('the studio has the tab ' + tab, !!b, $$('.inspector .tabs button').map((x) => x.textContent))) continue;
    b.click(); await sleep(150); look('studio, ' + tab);
  }
  btn(tr('Prepare me for the interview')).click();
  ok('the interview can be prepared', await waitFor(() => btn(tr('Copy all')), 20000), $('.inspector').textContent.slice(0, 300));
  await remember(FIX, await store.getApp(id));
  look('interview');
  const { interviewText } = await mod('ai/pipeline.js');
  ok('the copied notes have Portuguese headings', /FALE SOBRE VOCÊ/.test(interviewText(await store.getApp(id))) && !/LIKELY QUESTIONS/.test(interviewText(await store.getApp(id))));
  byText('.inspector .seg button', 'Mensagens').click(); await sleep(60);
  for (const kind of ['Pedir retorno', 'Cobrar', 'Agradecer']) {
    const b = byText('.inspector .seg button', kind);
    if (!ok('a message of the kind ' + kind, !!b)) continue;
    b.click(); await sleep(60); look('message, ' + kind);
  }
  btn(tr('Write the message')).click();
  ok('a thank-you without notes asks for them first', await waitFor(() => /Clique de novo/.test(toastText())), toastText());
  look('message without notes');
  btn(tr('Write the message')).click();
  ok('a message is written', await waitFor(() => btn(tr('Copy')), 20000), $('.inspector').textContent.slice(0, 300));
  await remember(FIX, await store.getApp(id));
  look('message written');
  for (const label of ['Baixar', 'Mais']) {
    const b = $$('.studio button, #view button').find((x) => x.offsetParent && (x.textContent.trim() === label || x.title === label));
    if (!ok(`the studio has the menu ${label}`, !!b)) continue;
    b.click(); await sleep(60); look('menu ' + label); await closeAll();
  }

  // the list of applications
  await main.navigate('applications');
  await waitFor(() => $('.table tbody tr'));
  look('applications');
  $('.table .status-pill').click(); await sleep(60);
  eq('the stages of an application', $$('.menu .mi').map((m) => m.textContent.trim()), ['Rascunho', 'Pronta para enviar', 'Enviada', 'Entrevista', 'Proposta', 'Recusada']);
  await closeAll();
  $('.table button[title="Mais"]').click(); await sleep(60); look('application menu');
  byText('.menu .mi', 'Excluir').click(); await waitFor(() => $('.overlay')); look('delete application');
  await dialogClick('Cancelar');
  await closeAll();

  // dates, response rate, trash
  const day = (n) => util.addDays(util.isoDate(), n);
  const extra = [];
  for (const [status, dates] of [['applied', { followUpAt: day(-2) }], ['interview', { interviewAt: day(1) + 'T14:00' }], ['interview', { interviewAt: day(-1) + 'T10:00' }]]) {
    const a = Object.assign(util.clone(await store.getApp(id)), { id: util.uid('app'), messages: {} });
    store.moveTo(a, 'applied', day(-9));
    if (status !== 'applied') store.moveTo(a, status, day(-3));
    await store.saveApp(Object.assign(a, dates));
    extra.push(a.id);
  }
  await main.navigate('applications');
  await waitFor(() => $('.soon'));
  btn(tr('Response rate')).click();
  await waitFor(() => $('.table.rates'));
  look('applications with dates');
  btn('Por tipo de vaga').click(); await sleep(60); look('response rate by kind of job');
  for (const kind of ['followup', 'interview', 'thanks']) {
    const pill = $('.table .step-pill.' + kind);
    if (!ok('a step of the kind ' + kind, !!pill, $('.table').textContent.slice(0, 400))) continue;
    pill.click(); await sleep(60); look('step, ' + kind); await closeAll();
  }
  $('.table button[title="Mais"]').click();
  await menuClick('Entrevista e lembrete');
  await waitFor(() => $('.overlay')); look('dates'); await closeAll();
  for (const x of extra) await store.removeApp(x);
  await remember(FIX, await store.listTrash());
  btn(tr('Trash')).click(); await waitFor(() => $('.overlay .soon-row')); look('trash'); await closeAll();
  await store.emptyTrash();
  btn(tr('Trash')).click(); await waitFor(() => $('.overlay')); await sleep(60); look('empty trash'); await closeAll();

  // memory and settings, tab by tab
  state.memory.facts.push({ id: 'f_hand', label: 'Added by hand', date: '2026-01-02', fact: 'Zwei neue Kolleginnen eingearbeitet.', q: '', a: '' });
  await store.saveMemory();
  for (const [name, tabs] of [['memory', ['profile', 'story', 'facts', 'style', 'file']], ['settings', ['ai', 'local', 'docs', 'look', 'alerts', 'data']]]) {
    for (const tab of tabs) {
      await main.navigate(name, { tab }); await sleep(tab === 'local' ? 1500 : 250);
      await remember(FIX, await store.getApp(id));
      own = own.split('addedbyhand').join('');
      look(`${name}, ${tab}`);
      if (tab === 'facts') ok('a fact added while the app was in English is labelled in Portuguese', /Adicionado à mão · 2026-01-02/.test(view()), view().slice(0, 600));
    }
  }
  btn(tr('Go back to a day')).click();
  await waitFor(() => $('.overlay')); await sleep(60); look('go back to a day'); await closeAll();
  const real = state.settings.ai.provider;
  const address = state.settings.ai.endpoints.ollama;
  state.settings.ai.endpoints.ollama = `http://127.0.0.1:${window.__fakeAiPort}`;       // no provider on the internet is asked for its models
  for (const p of ['anthropic', 'custom', 'ollama']) {
    state.settings.ai.provider = p;
    await main.navigate('settings', { tab: 'ai' }); await sleep(250); look('engine ' + p);
  }
  ok('the models are counted in Portuguese', await waitFor(() => /modelos disponíveis/.test(view()), 5000), view().slice(0, 900));
  look('engine with models');
  state.settings.ai.provider = real;
  state.settings.ai.endpoints.ollama = address;
  await store.saveSettings();
  await main.navigate('settings', { tab: 'look' });
  await waitFor(() => $('.seg'));
  eq('the language can be changed under Appearance', $$('.seg').map((s) => $$('button', s).map((b) => b.textContent.trim()).join('/'))[0], 'English/Português (Brasil)');

  // ---- the Radar
  for (const c of ['de', 'br']) await engine.remove(c);
  const realBoards = { de: boards.BOARDS.de.slice(), br: boards.BOARDS.br.slice() };
  const base = `http://127.0.0.1:${window.__fakeAiPort}/radar/day1/`;
  Object.assign(src.ENDPOINTS, { ba: base + 'ba', arbeitnow: base + 'arbeitnow', adzuna: base + 'adzuna', jsearch: base + 'jsearch', greenhouse: base + 'greenhouse', personio: base + 'personio/{slug}' });
  boards.BOARDS.de.splice(0, realBoards.de.length, { system: 'greenhouse', slug: 'acme-energy' }, { system: 'greenhouse', slug: 'not-there' });
  try {
    await main.navigate('radar');
    await waitFor(() => $('.pick'));
    eq('the countries of the Radar', $$('.pick').map((b) => b.textContent.trim()).slice(0, 2).sort(), ['Alemanha', 'Brasil']);
    btn('Alemanha').click(); await sleep(200);
    look('Radar set-up 1');
    btn(tr('Continue')).click();
    const titles = await waitFor(() => $('[aria-label="' + tr('Jobs you want') + '"]'));
    look('Radar set-up 2');
    titles.value = 'Controlling, Buchhaltung';
    titles.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    btn(tr('Working student')).click();
    type($('[aria-label="' + tr('Place') + '"]'), 'Hamburg');
    btn(tr('Continue')).click();
    ok('the AI fills in the search', await waitFor(() => /Está certo assim/.test(view())), view().slice(0, 300));
    await remember(FIX, $$('#view .gapchip, #radar-filled .why').map((c) => c.textContent), ['Controlling, Buchhaltung']);
    look('Radar set-up 3');
    btn(tr('Start the Radar')).click();
    ok('the search runs', await waitFor(() => $$('.job').length >= 2 && !radar.running, 30000), view().slice(0, 500));
    await remember(FIX, radar.jobs, radar.profile);
    look('Radar');
    btn(tr('Details')).click(); await sleep(60); look('Radar, details');
    ok('the report counts in Portuguese', /Ficaram de fora: /.test(view()) && /de outra área/.test(view()), view().slice(0, 700));
    ok('a source that does not answer is named in Portuguese', /Sem resposta de not-there\./.test(view()), view().slice(0, 700));
    const reasons = () => radar.jobs.flatMap((j) => j.verdict.reasons.map((r) => r.text));
    ok('the reasons are in Portuguese', reasons().length > 3 && reasons().some((t) => /Exatamente a vaga que você pediu|Combina com/.test(t)), reasons());
    $('.job button[title="Mais"]').click(); await sleep(60); look('Radar, menu of a job'); await closeAll();
    for (const [i, name] of [[1, 'Salvas'], [2, 'Escondidas']]) { const b = $$('#view .seg button, #view .tabs button').find((x) => x.textContent.trim().startsWith(name)); if (ok('the list ' + name, !!b, i)) { b.click(); await sleep(60); look('Radar, ' + name); } }

    // verdicts are stored as sentences: they follow the language
    const file = 'radar-jobs.json';
    const saved = await host.store.readJson(file);
    eq('the language is stored with them', saved && saved.lang, 'pt');
    saved.lang = 'en';
    for (const j of saved.jobs) j.verdict.reasons = [{ kind: 'good', text: 'Exactly the job you named' }];
    await host.store.writeJson(file, saved);
    await engine.load();
    ok('jobs judged in English are judged again', reasons().length > 3 && !reasons().includes('Exactly the job you named'), reasons());

    await main.navigate('radar', { edit: true }); await sleep(250); look('Radar, edit search');
    await main.navigate('radar'); await sleep(100);
    eq('sentences around a country', [COUNTRIES.de.in, COUNTRIES.br.in, COUNTRIES.br.all], ['na Alemanha', 'no Brasil', 'o Brasil inteiro']);
    await throws('an unknown place', async () => { const p = util.clone(radar.profile); p.places = [{ name: 'Atlantis', km: 30 }]; await engine.updateProfile(p); }, /não conhece o lugar "Atlantis"/);
  } finally {
    for (const c of ['de', 'br']) { boards.BOARDS[c].splice(0, boards.BOARDS[c].length, ...realBoards[c]); await engine.remove(c); }
  }

  ok('every screen was looked at', screens >= 50, screens);
  eq('no English is left on any screen', [...new Set(english)], []);
  eq('every button has room for its text', [...new Set(cut)], []);
  eq('no text was asked for that has no translation', [...i18n.missing], []);

  // ---- the memory file: headings and labels stay as they are, so that any copy of JobMech can read it
  state.memory.gaps = ['Sem experiência com SAP'];
  await store.saveMemory();
  const md = await host.store.read('memory.md');
  await store.reloadMemory();
  ok('memory.md keeps its layout', md.startsWith('# JobMech memory\n\n> O JobMech lê este arquivo') && ['Profile', 'Career story', 'Verified facts', 'Known gaps'].every((s) => md.includes(`\n## ${s}\n`)), md.slice(0, 500));
  eq('and is read back in full', [state.memory.story.trim(), state.memory.gaps], [FIX.story.trim(), ['Sem experiência com SAP']]);

  // ---- numbers, dates, messages from JobMech.exe
  eq('numbers and dates are written the Brazilian way', [(12345.5).toLocaleString(i18n.locale()), util.shortDate('2026-03-05')], ['12.345,5', '5 de mar. de 2026']);
  eq('names inside a sentence', [i18n.inline(i18n.tr('German')), i18n.tr`${3} pages`, i18n.tr`${1} page`], ['alemão', '3 páginas', '1 página']);
  await throws('a file that is gone', () => host.fs.open(state.info.dataDir + '\\exports\\nothing.pdf'), /não está mais lá|só abre documentos/);
  await throws('a server that does not answer', () => host.http({ url: 'http://127.0.0.1:9/', timeoutMs: 8000 }), /Nada responde em|Não foi possível/);
  eq('messages with a name inside', [i18n.fromHost('"CV.pdf" is open in another program. Close it and save again.'), i18n.fromHost('Could not reach api.groq.com. Check your internet connection.'), i18n.fromHost('The daily backup could not be written: x'), i18n.fromHost('Something nobody knows')],
    ['"CV.pdf" está aberto em outro programa. Feche-o e salve de novo.', 'Não foi possível acessar api.groq.com. Confira sua conexão com a internet.', 'Não foi possível gravar a cópia diária: x', 'Something nobody knows']);
  const { describeHttpError } = await mod('ai/providers.js');
  ok('answers of an AI service', /recusou a chave de API/.test(describeHttpError(401, '', 'Groq')) && /Espere um minuto/.test(describeHttpError(429, '', 'Groq')), describeHttpError(401, '', 'Groq'));
  await main.navigate('applications');
});
