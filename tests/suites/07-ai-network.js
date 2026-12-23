// The real network path, against the local stand-in provider (tests\fake-ai.ps1): model lists,
// streaming, the key that only the host knows, retries, errors and cancelling.
T.run('07-ai-network', async () => {
  const { ok, eq, throws, mod, sleep, waitFor, byText } = T;
  const store = await mod('store.js');
  const host = await mod('host.js');
  const client = await mod('ai/client.js');
  const prov = await mod('ai/providers.js');
  const port = window.__fakeAiPort;
  if (!port) { ok('the stand-in provider port is known', false, 'run this suite through tests\\run.ps1'); return; }
  const s = store.state.settings;
  const keep = JSON.parse(JSON.stringify(s.ai));
  const use = async (id, model) => { s.ai.provider = id; s.ai.models[id] = model; await store.saveSettings(); };

  let bases = null;
  const wait = { ...client.patience };
  try {
    s.ai.endpoints.custom = `http://127.0.0.1:${port}/v1`;
    s.ai.endpoints.ollama = `http://127.0.0.1:${port}`;
    await use('custom', 'fake-small');

    // ---- without a key
    eq('an optional key is not required to be ready', (await client.readiness()).ok, true);
    await throws('the model list reports a rejected key in plain words', () => prov.listModels('custom', s, false), /rejected the API key/);
    const anon = JSON.parse((await client.chat({ system: 's', user: 'u' })).text);
    eq('no Authorization header is sent when no key is saved', anon.auth, '');

    // ---- with a key
    await host.secrets.set('custom', 'test-key-123', '127.0.0.1');
    const models = await prov.listModels('custom', s, true);
    eq('chat models are listed, embedding models are left out', models.map((m) => m.id).sort(), ['fake-large', 'fake-small']);
    const deltas = [];
    const r = await client.chat({ system: 's', user: 'u', onDelta: (t) => deltas.push(t.length) });
    const answer = JSON.parse(r.text);
    eq('the host injects the saved key into the request', answer.auth, 'Bearer test-key-123');
    ok('the answer streams in several pieces', deltas.length >= 2 && deltas[0] < r.text.length, deltas);
    ok('the page itself never holds the key', !JSON.stringify(store.state).includes('test-key-123') && !(await host.store.read('settings.json')).includes('test-key-123'));
    const weak = await client.testConnection();
    await use('custom', 'fake-large');
    const good = await client.testConnection();
    eq('the connection test tells a model that keeps to the format from one that does not', [weak.format, good.format, good.model, good.notes], [false, true, 'fake-large', []]);
    await use('custom', 'fake-small');
    eq('a JSON answer is parsed', (await client.chatJson({ system: 's', user: 'u' })).ok, true);

    // the key is tied to the host it was saved for
    s.ai.endpoints.custom = `http://localhost:${port}/v1`;
    const moved = JSON.parse((await client.chat({ system: 's', user: 'u' })).text);
    eq('after the address changes the key is no longer sent', moved.auth, '');
    s.ai.endpoints.custom = `http://127.0.0.1:${port}/v1`;

    // ---- provider trouble
    const status = [];
    await use('custom', 'fake-429');
    const t0 = performance.now();
    const again = JSON.parse((await client.chat({ system: 's', user: 'u', onStatus: (m) => status.push(m) })).text);
    ok('a rate limit is waited out and retried', again.call === 2 && status.some((m) => /busy\. Trying again in 1 s/.test(m)) && performance.now() - t0 > 900, { again, status });
    await use('custom', 'fake-400');
    const lean = JSON.parse((await client.chat({ system: 's', user: 'u', temperature: 0.4, json: true })).text);
    eq('a model that rejects optional parameters gets a plain second request', lean.call, 2);
    eq('and is not asked for them again', JSON.parse((await client.chat({ system: 's', user: 'u', temperature: 0.4, json: true })).text).call, 3);
    await use('custom', 'fake-temp');
    const t1 = JSON.parse((await client.chat({ system: 's', user: 'u', temperature: 0.4, json: true })).text);
    const known = await mod('ai/notes.js');
    eq('when it names the part it refuses, only that part is left out', [t1.call, known.noteOf(client.activeConfig()).no], [2, ['temperature']]);
    await use('custom', 'fake-think');
    eq('private reasoning is stripped from the answer', (await client.chat({ system: 's', user: 'u' })).text.startsWith('{"ok":true'), true);
    await use('custom', 'fake-nostream');
    let plain = null;
    try { plain = JSON.parse((await client.chat({ system: 's', user: 'u' })).text); } catch (e) { plain = { error: e.message }; }
    eq('a server that ignores streaming still gets its answer read', plain.ok, true);

    await use('custom', 'fake-401');
    let err = null;
    try { await client.chat({ system: 's', user: 'u' }); } catch (e) { err = e; }
    ok('a wrong key is an "auth" error that points to Settings', err && err.kind === 'auth' && /rejected the API key\. Check it in Settings\. \(Invalid key\)/.test(err.message), err && err.message);
    await use('custom', 'fake-404');
    await throws('an unknown model is explained', () => client.chat({ system: 's', user: 'u' }), /does not know this model/);

    await use('custom', 'fake-413');
    let err413 = null;
    const t413 = performance.now();
    try { await client.chat({ system: 's', user: 'u' }); } catch (e) { err413 = e; }
    ok('a 413 token-limit error is flagged as too_large immediately without sleeping', err413 && err413.kind === 'too_large' && err413.tokenLimit === 8000 && err413.requestedTokens === 9400 && performance.now() - t413 < 1500, err413);

    // ---- answers that are not whole, and trouble that waiting does not cure
    const failing = async (model, o = {}) => {
      await use('custom', model);
      const from = performance.now();
      try { return { text: (await client.chat({ system: 's', user: 'u', ...o })).text }; } catch (e) { return { kind: e.kind, message: e.message, until: e.until, ms: performance.now() - from }; }
    };
    const cut = await failing('fake-cut-once', { json: true });
    eq('an answer that breaks off is asked for again', JSON.parse(cut.text).call, 2);
    const fail = await failing('fake-fail-once');
    eq('so is one that ends in an error', JSON.parse(fail.text).call, 2);
    const daily = await failing('fake-daily');
    ok('a used-up daily limit is named at once, with the time it starts again', daily.kind === 'quota' && daily.ms < 1500 && /limit for today at Custom endpoint is used up\. It starts again on \w+/.test(daily.message) && Math.abs(daily.until - Date.now() - 5 * 3600000) < 60000, daily);
    const mute = await failing('fake-only-thinks');
    ok('a model that only thinks is told from a broken connection', mute.kind === 'empty' && /used up its whole answer on thinking/.test(mute.message), mute);

    client.patience.localFirst = 1;
    const silent = await failing('fake-silent');
    Object.assign(client.patience, wait);
    ok('a connection that stays silent is given up', silent.kind === 'slow' && silent.ms < 2600 && /did not start to answer in time/.test(silent.message), silent);

    // ---- backup models
    client.resetRateState();
    client.patience.pause = [0.1, 0.2, 0.3];
    s.ai.backups = { custom: ['fake-daily', 'fake-small'] };
    const said = [];
    const wrote = [];
    await use('custom', 'fake-down');
    const t2 = performance.now();
    const helped = await client.chat({ system: 's', user: 'u', onStatus: (m) => said.push(m), onModel: (m) => wrote.push(m) });
    ok('when the chosen model is down, the backup models are asked in their order', helped.model === 'fake-small' && wrote.join() === 'fake-small' && said.some((m) => /fake-down cannot answer right now\. Going on with fake-daily/.test(m)) && performance.now() - t2 < 6000, [helped.model, said]);
    said.length = 0;
    await client.chat({ system: 's', user: 'u', onStatus: (m) => said.push(m) });
    eq('and the next request goes straight to the one that works', said, ['fake-down cannot answer right now. Going on with fake-small']);
    const noKey = await failing('fake-401');
    eq('a wrong key is not tried on every model', noKey.kind, 'auth');
    s.ai.backups = {};
    client.resetRateState();
    Object.assign(client.patience, wait);

    // ---- the same on the screen
    await use('custom', 'fake-large');
    const main = await mod('main.js');
    await main.navigate('applications');
    await main.navigate('settings', { tab: 'ai' });
    const spare = () => document.querySelector('input[aria-label="Add a backup model"]');
    ok('Settings offers a place for backup models', await waitFor(() => spare()));
    const type = (v) => { spare().value = v; spare().dispatchEvent(new Event('change')); };
    type('fake-small');
    await waitFor(() => (s.ai.backups.custom || []).length === 1);
    type('fake-large');                                                       // the chosen model cannot stand in for itself
    type('fake-daily');
    ok('they are kept in the order they were named', await waitFor(() => (s.ai.backups.custom || []).join() === 'fake-small,fake-daily' && /1\. fake-small/.test(document.body.textContent)), s.ai.backups);
    document.querySelector('.chip-x').click();
    ok('and can be removed', await waitFor(() => s.ai.backups.custom.join() === 'fake-daily' && !/1\. fake-small/.test(document.body.textContent)), s.ai.backups);
    byText('.btn', 'Test connection').click();
    ok('the test says that the model keeps to the format', await waitFor(() => /Connected\. fake-large answered in [\d.]+ s, complete/.test(document.body.textContent)));
    s.ai.backups = {};
    await main.navigate('applications');

    await use('custom', 'fake-groq-headers');
    await client.chat({ system: 's', user: 'u' });
    eq('token limits advertised in response headers are learned live', client.learnedLimitFor(client.activeConfig()), 6000);

    await use('custom', 'fake-slow');
    const ctrl = new AbortController();
    const started = performance.now();
    setTimeout(() => ctrl.abort(), 400);
    let aborted = null;
    try { await client.chat({ system: 's', user: 'u', signal: ctrl.signal }); } catch (e) { aborted = e; }
    ok('Cancel stops a running request at once', aborted && aborted.name === 'AbortError' && performance.now() - started < 3000, aborted && aborted.message);

    s.ai.endpoints.custom = 'http://127.0.0.1:9/v1';
    await use('custom', 'fake-small');
    await throws('a server that is not running is named clearly', () => client.chat({ system: 's', user: 'u' }), /Nothing is answering at 127\.0\.0\.1:9\. Is the local AI app running\?/);

    // ---- Ollama protocol
    await use('ollama', '');
    const local = await prov.listModels('ollama', s, false);
    eq('installed Ollama models are listed with their size', [local[0].id, local[0].label], ['fake-local:latest', 'fake-local:latest  ·  1B']);
    await use('ollama', 'fake-local:latest');
    eq('an Ollama answer is assembled from its stream', JSON.parse((await client.chat({ system: 's', user: 'u', json: true })).text), { engine: 'ollama', ok: true });
    await client.learnModel(client.activeConfig());
    eq('its real size is asked for, and the texts are cut to it', [client.activeConfig().ctx, (await mod('ai/context.js')).budgetFor(client.activeConfig(), 0, 'cv').maxTotal], [8192, 7372]);
    let long = null;
    try { await client.chat({ system: 's', user: 'word '.repeat(9000) }); } catch (e) { long = e; }
    eq('a prompt that Ollama would cut without a word is refused instead', long && long.kind, 'too_large');
    await use('ollama', 'fake-long');
    eq('an answer that reached the limit counts as cut off', (await client.chat({ system: 's', user: 'u' })).truncated, true);

    // ---- Google Gemini and Anthropic Claude, each in its own language
    bases = [prov.PROVIDERS.gemini.base, prov.PROVIDERS.anthropic.base];
    prov.PROVIDERS.gemini.base = `http://127.0.0.1:${port}/gemini`;
    prov.PROVIDERS.anthropic.base = `http://127.0.0.1:${port}/anthropic`;
    await host.secrets.set('gemini', 'gem-key', '127.0.0.1');
    await host.secrets.set('anthropic', 'ant-key', '127.0.0.1');
    const gem = async (model) => { await use('gemini', model); try { const x = await client.chat({ system: 's', user: 'u', json: true }); return [x.text, x.truncated]; } catch (e) { return e; } };
    eq('Gemini: the answer without the thoughts, with the key in its own header', await gem('g-ok'), ['{"ok":true,"key":"gem-key"}', false]);
    eq('Gemini: the end of the answer is read', [(await gem('g-full'))[1], (await gem('g-recite')).kind], [true, 'refusal']);
    client.patience.pause = [0.1, 0.2, 0.3];
    const heard = [];
    await use('gemini', 'g-late');
    const late = await client.chat({ system: 's', user: 'u', json: true, onStatus: (m) => heard.push(m) });
    ok('Gemini: an answer that ends in an error is waited out, and the reason given is the right one', JSON.parse(late.text).ok && heard.some((m) => /is busy/.test(m)) && !heard.some((m) => /connection/.test(m)), heard);
    client.patience.pause = wait.pause;
    const bad = await gem('g-badkey');
    ok('Gemini: a wrong key is called a wrong key', bad.kind === 'auth' && /rejected the API key/.test(bad.message), bad.message);
    const day = await gem('g-day');
    ok('Gemini: the daily limit is not mistaken for a short pause', day.kind === 'quota' && day.until > Date.now(), day.message);
    const learned = await mod('ai/notes.js');
    const many = () => learned.noteOf({ id: 'gemini', model: 'g-day' }).perDay;
    const before = [many(), client.activeConfig().perDay];
    await learned.forgetNotes('anthropic');
    const kept = many();
    await learned.forgetNotes('gemini');
    eq('and how many requests a day it allows is remembered, until the provider gets a new key', [...before, kept, many()], [20, 20, 20, undefined]);
    const plan = await gem('g-plan');
    ok('Gemini: a model outside the free plan is named as that', plan.kind === 'plan' && /plan at Google Gemini does not include this model/.test(plan.message) && !/metric/.test(plan.message), plan.message);
    await use('anthropic', 'claude-test');
    eq('Claude: an overload in the middle of the answer is waited out', JSON.parse((await client.chat({ system: 's', user: 'u' })).text), { ok: true, call: 2 });
  } finally {
    Object.assign(client.patience, wait);
    if (bases) [prov.PROVIDERS.gemini.base, prov.PROVIDERS.anthropic.base] = bases;
    for (const id of ['gemini', 'anthropic']) await host.secrets.remove(id).catch(() => {});
    await (await mod('ai/notes.js')).forgetNotes();
    client.resetRateState();
    await host.secrets.remove('custom').catch(() => {});
    s.ai = keep;
    await store.saveSettings();
    await sleep(30);
  }
  eq('the test engine is active again', (await client.readiness()).ok && s.ai.provider, 'mock');
});
