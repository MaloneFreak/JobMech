// What the Radar must not show, or must not say. Every case is modelled on an advert that once stood on the list, or
// carried a remark, where it had no business. The adverts and employers are made up.
T.run('19-radar-precision', async () => {
  const { ok, eq, waitFor, $, $$, byText, mod } = T;
  const main = await mod('main.js');
  const host = await mod('host.js');
  const u = await mod('util.js');
  const text = await mod('radar/text.js');
  const prof = await mod('radar/profile.js');
  const match = await mod('radar/match.js');
  const grades = await mod('radar/grades.js');
  const engine = await mod('radar/engine.js');
  const { requests } = await mod('ai/mock.js');
  const pipeline = await mod('ai/pipeline.js');
  const { state } = await mod('store.js');
  /** Compares a table of cases and names only those that went wrong. */
  const table = (name, rows, fn) => { const bad = rows.map((r) => [r[0], fn(...r.slice(0, -1)), r[r.length - 1]]).filter((r) => r[1] !== r[2]); eq(name, bad, []); };

  // ---------------------------------------------------------------- which level a title names
  table('Brazilian titles name their level in many ways', [
    ['Analista de Marketing SR – Hospital Modelo', 'senior'], ['ANALISTA DE MARKETING SÊNIOR - ADMISSÃO', 'senior'], ['Analista de Trade Marketing Júnior l Modelo', 'entry'], ['Analista Jr/Pl de Dados', 'entry+mid'], ['Desenvolvedor(a) Java Pleno', 'mid'],
    ['Analista Comunicação e Marketing II', 'mid'], ['Analista Fiscal III - Matriz', 'senior'], ['Assistente Administrativo I - Gerência de Contas', 'entry'], ['Auxiliar de Produção II', 'entry'], ['Assistente da Gerente Comercial', 'entry'],
    ['Assistente Administrativo Pleno', 'mid'], ['Estágio em Marketing', 'entry'], ['Coordenadora de Marketing', 'lead'], ['Supervisor Júnior de Loja', 'lead'], ['Especialista em Mídia Paga', 'senior'], ['Gerente de Marketing Sênior', 'lead'],
    ['Assistente Social', ''], ['Analista de Marketing', ''], ['Enfermeiro Assistencial', ''], ['Vendedor - Shopping Pátio II', ''], ['Secretária da Diretoria', ''], ['Marketing Manager', '']], (t) => grades.gradesOf(t, 'br').join('+'));
  table('and so do German ones', [
    ['Senior Controller (m/w/d)', 'senior'], ['Junior Controller', 'entry'], ['Teamleiter Buchhaltung', 'lead'], ['Head of Finance', 'lead'], ['Werkstudent Controlling', 'entry'], ['Staff Software Engineer', 'senior'], ['Trainee Finance', 'entry'],
    ['Staff Accountant', ''], ['Lead Generation Manager', ''], ['Projektleiter Bau', ''], ['Assistenz der Geschäftsführung', ''], ['Internal Auditor', '']], (t) => grades.gradesOf(t, 'de').join('+'));
  table('the text can name it too, where it says who is wanted', [
    ['Estamos em busca de um(a) Analista de Marketing Pleno para integrar a equipe.', 'mid'], ['Buscamos profissionais para atuar na posição de Analista de Marketing SR.', 'senior'], ['Nível: Júnior', 'entry'], ['Senioridade: Pleno/Sênior', 'mid+senior'], ['We are looking for a Senior Accountant.', 'senior'],
    ['Reportar-se ao analista sênior da área.', ''], ['Requisitos: ensino de nível superior.', ''], ['Buscamos quem goste de aprender com analistas de todos os níveis.', '']], (s) => ((grades.gradeInText(s, 'br') || {}).grades || []).join('+'));
  table('a search that names no level gets the ones that go with it', [
    [{ wishes: 'Quero apenas níveis iniciais, nada de vendas' }, 'entry'], [{ titles: ['Analista de marketing júnior'], years: 5 }, 'entry'], [{ wishes: 'vaga júnior ou pleno' }, 'entry+mid'], [{ wishes: 'Quero níveis iniciais, nada de sênior, pleno ou gerência' }, 'entry'], [{ wishes: 'Não quero cargos sênior, quero júnior' }, 'entry'],
    [{ wishes: 'nada de sênior ou coordenação', years: 6 }, 'entry+mid'], [{ wishes: 'Sem experiência ainda. Não quero vendas' }, 'entry'], [{ wishes: 'No senior roles, no night shifts', years: 2 }, 'entry+mid'], [{ wishes: 'Aprender com uma boa liderança' }, ''], [{ wishes: 'Trabalhar no nível júnior' }, 'entry'], [{ wishes: 'Pelo menos pleno' }, 'mid'], [{ education: 'cursando', years: 2 }, 'entry'], [{ types: ['intern', 'apprentice'] }, 'entry'],
    [{ years: 0 }, 'entry'], [{ years: 2 }, 'entry+mid'], [{ years: 8 }, ''], [{}, '']], (p) => grades.suggestGrades({ country: 'br', ...p }).join('+'));

  // ---------------------------------------------------------------- the search of a beginner in Brazil
  const she = { country: 'br', titles: ['Analista de marketing'], also: ['Assistente de marketing'], levels: ['entry'], types: ['full'], places: [{ name: 'Belo Horizonte - MG', km: 40, lat: -19.92, lon: -43.94 }], languages: [{ code: 'en', level: 'B1' }], skills: ['Design gráfico', 'Redes sociais', 'Excel'], education: 'cursando' };
  const judge = (job, p = {}) => match.judge({ title: 'Analista de Marketing', company: 'Hospital Modelo', place: 'Nova Lima - MG', kinds: ['full'], posted: new Date().toISOString(), text: '', ...job }, prof.normalizeProfile({ ...she, ...p }));
  const says = (v, kind = '') => v.reasons.filter((r) => !kind || r.kind === kind).map((r) => r.text).join('; ');
  const about = 'Somos uma rede de hospitais que cuida de pessoas em todo o estado. Você vai criar conteúdo para as redes sociais do hospital, preparar relatórios com os resultados das campanhas, falar com fornecedores e apoiar as unidades na organização de eventos. Fazemos questão de um ambiente em que todas as pessoas possam aprender e crescer. ';

  // reported: a senior job for somebody who asked for entry level only
  const senior = { title: 'Analista de Marketing SR – Hospital Modelo Minas Gerais', text: about + '\nFormação: Superior completo em Administração, Marketing ou Comunicação Social;\nConhecimento básico de ferramentas de design gráfico.' };
  eq('a senior job is not shown to somebody who wants entry level only', judge(senior).out, 'level');
  eq('it is, when she wants senior jobs or every level', [judge(senior, { levels: ['senior'], education: 'superior' }).band, judge(senior, { levels: [], education: 'superior' }).out], ['strong', '']);
  eq('nor when she only said so in her own words, in an older JobMech', judge(senior, { levels: undefined, wishes: 'Apenas níveis iniciais' }).out, 'level');
  eq('a level that stands in the wanted title itself is never wrong', judge({ title: 'Coordenador de Marketing' }, { titles: ['Coordenador de marketing'], also: [] }).out, '');
  const pleno = judge({ text: 'Estamos em busca de um(a) Analista de Marketing Pleno.\n' + about });
  ok('when only the text names another level, it goes to the weaker matches and says why', pleno.band === 'weak' && /The text names another level: Experienced/.test(says(pleno, 'bad')) && /Pleno/.test(pleno.reasons.find((r) => r.kind === 'bad').quote), pleno);
  const junior = judge({ title: 'Assistente de Marketing', text: about + 'Ensino superior em andamento.' });
  ok('the right level is a point in its favour', junior.band === 'strong' && /The level you want: Entry level/.test(says(junior, 'good')), junior);
  const degree = judge({ text: about + '\nEnsino superior completo em Marketing.' });
  ok('what she cannot have yet moves an ad to the weaker matches', degree.band === 'weak' && says(degree, 'bad') === 'Asks for a finished degree', degree);

  // reported: "The ad is written in Portuguese and names no level", said to a Brazilian
  eq('nobody is told that an ad in Brazil is written in Portuguese', [says(judge({ text: about })), says(judge({ text: about + 'Português fluente e boa redação.' }))].map((s) => /Portuguese/.test(s)), [false, false]);
  ok('a foreigner who names a level still is', /Portuguese/.test(says(judge({ text: about + 'Português fluente.' }, { languages: [{ code: 'pt', level: 'B1' }] }))));
  const german = { title: 'Controlling', company: 'X', place: 'Hamburg', kinds: ['full'], text: 'Wir suchen dich für unser Team und freuen uns auf deine Bewerbung mit allen Unterlagen. Du bereitest die Berichte für die Leitung vor, prüfst die Zahlen der Abteilungen und bist für die Planung zuständig. Bei uns arbeitest du in einem kleinen Team mit kurzen Wegen, und wir nehmen uns die Zeit, dich gut einzuarbeiten und dir alles zu zeigen.' };
  ok('and so does somebody in Germany without German', /written in German/.test(says(match.judge(german, prof.normalizeProfile({ country: 'de', titles: ['Controlling'], places: [{ name: 'Hamburg', km: 30, lat: 53.55, lon: 10 }], languages: [{ code: 'en', level: 'C1' }] })))));

  // reported: "The ad names no place that JobMech can measure"
  const near = (job) => { const v = judge({ text: about, ...job }); return [v.out || v.near, says(v, 'info')].join('|'); };
  table('an ad without a town is read for one, and otherwise says plainly what is missing', [
    [{ place: 'Minas Gerais, Brasil' }, '|The ad only says “Minas Gerais”: check the town before you apply'], [{ place: 'Brasil' }, '|The ad does not say in which town the job is'], [{ place: '' }, '|The ad does not say in which town the job is'],
    [{ place: 'Minas Gerais, Brasil', text: about + '\nLocal de trabalho: Contagem - MG' }, '16 km from Belo Horizonte - MG|'], [{ place: 'Brasil', text: about + '\nLocal de trabalho: Recife - PE' }, 'place|'], [{ place: '', title: 'Analista de Marketing - Belo Horizonte/MG' }, 'Belo Horizonte - MG|'],
    [{ place: 'Brasil', text: about + '\nEndereço de e-mail: vagas@example.com' }, '|The ad does not say in which town the job is']], (job) => near(job).replace(/^\d+ km/, (m) => (Math.abs(parseInt(m, 10) - 16) < 8 ? '16 km' : m)));
  eq('what an ad leaves open is no warning', judge({ place: 'Minas Gerais, Brasil', text: about }).reasons.filter((r) => r.kind === 'warn' || r.kind === 'bad'), []);

  // ---------------------------------------------------------------- other jobs that only look alike
  const fit = (title, p, job) => { const v = judge({ title, text: about, ...job }, p); return v.out || v.band; };
  table('a word in common is not a job in common', [
    ['Analista de Recursos Humanos', 'title'], ['Analista de Pré-Vendas (SDR - Marketing) | Híbrido', 'weak'], ['Analista de Marketing | Híbrido', 'strong'], ['Loja Modelo - Analista de Marketing', 'strong'], ['Analista (Marketing)', 'strong']], (t) => fit(t, { levels: [], also: [] }));
  const named = (s) => judge({ title: 'Recepcionista', text: about + s }, { titles: ['Marketing'], also: [], levels: [] });
  eq('the job has to be the one that is offered, not the department next door', [named('\nApoiar a equipe de marketing em eventos.').out, named('\nVaga para a área de Marketing do hospital.').out], ['title', '']);
  ok('and what stands only in the text is never a strong match', named('\nVaga para a área de Marketing do hospital.').score < match.STRONG);
  ok('an ad judged by its title alone is no strong match either', judge({ title: 'Analista de Marketing' }).score < match.STRONG && /Judged by the title alone/.test(says(judge({ title: 'Analista de Marketing' }), 'info')));

  const skill = (s, list) => says(judge({ text: about + s }, { skills: list }), 'good');
  eq('short names of skills are read exactly', [/\bR:/.test(skill('Salário: R$ 3.000 a R$ 4.000.', ['R'])), /\bR:/.test(skill('Análises em R e Python.', ['R'])), /\bC:/.test(skill('Experiência com C# e C++.', ['C'])), /\bGo:/.test(skill('We go the extra mile.', ['Go']))], [false, true, false, false]);

  const need = (s) => { const n = match.educationNeed(text.withoutWishes(s)); return n ? n.rank : 0; };
  table('benefits and employers are no requirements', [
    ['Desconto de até 50% em cursos lato sensu e nos programas de pós-graduação', 0], ['Convênio com Instituições de Ensino Superior;', 0], ['Assistência educação (Para-Graduar e Pós-Graduar)', 0], ['Somos uma instituição de ensino superior com 40 anos.', 0], ['Estar matriculado em instituição de ensino superior', 3],
    ['Ensino superior completo ou em fase final em Marketing', 3], ['Ensino médio completo\nEnsino superior completo em Administração', 1], ['Dar aulas no ensino médio\nLicenciatura e graduação completa em Letras', 4]], need);
  eq('emoji that serve as bullets separate the lines', text.sentences(text.unglue('Boa escrita, preferencialmente em saúde;🌎 Conhecimentos intermediários em espanhol;💻 Domínio do Excel')), ['Boa escrita, preferencialmente em saúde;', 'Conhecimentos intermediários em espanhol;', 'Domínio do Excel']);
  const asks = (s, p) => { const v = judge({ text: about + s }, { education: '', ...p }); return v.band + ' ' + v.reasons.filter((r) => r.kind === 'warn' || r.kind === 'bad').map((r) => r.text).join('; '); };
  table('experience is weighed for somebody at the start', [
    ['\nExperiência comprovada em agência.', 'strong Asks for experience in the field'], ['\nExperiência prévia será um diferencial.', 'strong '], ['\nExperiência mínima de 3 anos.', 'weak Asks for about 3 years of experience'], ['\nExperiência mínima de 1 ano.', 'strong Asks for about 1 year of experience'], ['\nTemos 20 anos de experiência no mercado.', 'strong ']], (s) => asks(s));

  // ---------------------------------------------------------------- a list from before these rules
  const real = await host.store.readJson('radar.json');
  const old = (id, title) => ({ id, title, company: 'Hospital Modelo', place: 'Nova Lima - MG', kinds: ['full'], text: about, source: 'gupy', url: 'https://example.com/' + id, status: 'new', appId: '', foundAt: new Date().toISOString(), checkedAt: new Date().toISOString(), posted: new Date().toISOString(), verdict: { score: 48, band: 'maybe', out: '', kinds: ['full'], reasons: [] } });
  const { levels, ...before } = she;
  await host.store.writeJson('radar.json', { v: 2, country: 'br', searches: { br: { ...before, on: true, auto: false, years: 0, run: { last: '2026-01-01T00:00:00.000Z', visited: '2026-01-01T00:00:00.000Z' } } } });
  await host.store.writeJson('radar-jobs-br.json', { v: 1, lang: 'en', jobs: [old('p1', 'Analista de Marketing SR'), old('p2', 'Assistente de Marketing'), { ...old('p3', 'Coordenador de Marketing'), status: 'saved' }, { ...old('p4', 'Analista de Marketing'), place: 'Minas Gerais, Brasil' }], seen: {}, queue: [] });
  await engine.load();
  eq('after the update the list is judged again; what she saved stays', [levels, engine.radar.profile.levels, engine.radar.jobs.map((j) => j.id)], [['entry'], ['entry'], ['p2', 'p3', 'p4']]);
  await main.navigate('radar', { country: 'br' });
  await waitFor(() => $$('.job').length);
  const open = $$('.job').find((c) => /Minas Gerais/.test(c.textContent));
  ok('an open question looks different from a warning', open && $('.req.open', open) && /check the town before you apply/.test($('.req.open', open).textContent) && !$('.req.partial', open), open && open.textContent);
  await main.navigate('radar', { edit: true });
  await waitFor(() => $('#radar-job'));
  eq('the form shows the levels and lets her change them', $$('#radar-job .pick.on').map((b) => b.textContent), ['Entry level (junior, assistant)', 'Employee (CLT)']);
  byText('#radar-job .pick', 'Experienced (mid-level)').click();
  byText('.actionbar .btn', 'Cancel').click();
  await engine.updateProfile({ ...u.clone(engine.radar.profile), levels: ['entry', 'mid', 'senior', 'lead'] });
  eq('all levels means that none is left out', engine.radar.profile.levels, []);
  ok('the report has a name for what was left out', /another career level/.test(engine.leftText({ level: 3 })[0]));

  requests.length = 0;
  const proposal = await pipeline.proposeSearch('Career level: Entry level', { country: 'br' });
  ok('the AI is asked for the levels', /"levels"/.test(requests.find((r) => r.task === 'search').user) && Array.isArray(proposal.levels));
  eq('and only known ones are taken over', [prof.applyProposal({ country: 'br' }, proposal).levels, prof.applyProposal({ country: 'br', levels: ['senior'] }, proposal).levels], [['entry', 'mid'], ['senior']]);

  await host.store.remove('radar-jobs-br.json');
  if (real) await host.store.writeJson('radar.json', real); else await host.store.remove('radar.json');
  await engine.load();
  await main.navigate('applications');
  ok('nothing complained', !$$('.toast.bad').length && !!state.settings);
});
