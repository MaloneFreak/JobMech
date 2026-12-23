// Whether the first jobs on the list are worth the user's time: what the rules read in the text of an ad, and what the
// user's own AI engine makes of the best ones. Every case is modelled on an advert that once stood at the top of a list
// where it had no business. The adverts, the employers and the student are made up.
T.run('21-radar-value', async () => {
  const { ok, eq, waitFor, $, $$, byText, type, mod } = T;
  const main = await mod('main.js');
  const host = await mod('host.js');
  const store = await mod('store.js');
  const u = await mod('util.js');
  const text = await mod('radar/text.js');
  const prof = await mod('radar/profile.js');
  const match = await mod('radar/match.js');
  const cond = await mod('radar/conditions.js');
  const study = await mod('radar/studies.js');
  const src = await mod('radar/sources.js');
  const pay = await mod('radar/pay.js');
  const reader = await mod('radar/reader.js');
  const engine = await mod('radar/engine.js');
  const { AiError } = await mod('ai/client.js');
  const { estimateTokens } = await mod('ai/context.js');
  const mock = await mod('ai/mock.js');
  const { state } = store;
  const { radar } = engine;
  /** Compares a table of cases and names only those that went wrong. */
  const table = (name, rows, fn) => { const bad = rows.map((r) => [r[0], fn(...r.slice(0, -1)), r[r.length - 1]]).filter((r) => r[1] !== r[2]); eq(name, bad, []); };

  // ---------------------------------------------------------------- the student and the five reported cases
  const student = {
    country: 'br', on: true, auto: false, titles: ['Analista de Compliance', 'Auditoria Interna', 'Controles Internos', 'Analista de Processos', 'Consultoria'], also: ['Compliance', 'Internal Audit'], levels: ['entry'], types: ['full', 'intern', 'trainee'],
    places: [{ name: 'Belo Horizonte - MG', km: 30, lat: -19.92, lon: -43.94 }], remote: true, languages: [{ code: 'pt', level: 'native' }, { code: 'en', level: 'C1' }], skills: ['Excel', 'Power BI', 'SAP', 'BPMN'], years: 1, education: 'cursando', course: 'Administração',
    lacks: ['CNH', 'SQL avançado'], wishes: 'Estudo à noite. Estágio só com bolsa acima de R$ 2.000 ou VR acima de R$ 1.000. Não quero vendas.', never: { words: ['vendas', 'telemarketing', 'turno da noite'] },
  };
  const now = () => new Date().toISOString();
  const judge = (job, p = {}) => match.judge({ title: 'Analista de Compliance', company: 'Empresa Modelo', place: 'Belo Horizonte - MG', kinds: ['full'], posted: now(), source: 'gupy', detail: { system: 'gupy', ref: 1 }, text: '', ...job }, prof.normalizeProfile({ ...student, ...p }));
  const says = (v, kind) => v.reasons.filter((r) => r.kind === kind).map((r) => r.text).join('; ');
  const quoted = (v, about) => (v.reasons.find((r) => r.about === about) || {}).quote || '';

  // reported: "listed as remote, but when you open the ad it is hybrid"
  const audit = (place, how) => judge({ title: 'Audit Analyst', place, remote: true, kinds: [], text: 'You will test controls and report to the audit committee.\n' + how });
  const hybrid = 'Our work model is hybrid: 2 days a week in the office.';
  eq('a job in another state that is only listed as remote is not shown', [audit('São Paulo, Brazil', hybrid).out, audit('São Paulo, Brazil', 'The position is on site.\nWork model: on-site').out], ['place', 'place']);
  eq('one that is remote is', [audit('São Paulo, Brazil', 'This position is fully remote.').band, audit('São Paulo, Brazil', 'This position is fully remote.').mode], ['strong', 'remote']);
  const near = audit('Belo Horizonte, Brazil', hybrid);
  ok('within reach it stays, says what it is and quotes the ad', near.band === 'strong' && near.mode === 'hybrid' && says(near, 'info') === 'Listed as remote, but the text says hybrid' && /2 days a week/.test(quoted(near, 'mode')), near);

  // reported: "a very good match, but it does not take the course I am studying"
  const process = (courses) => judge({ title: 'Analista de Processos', text: `Desenhar processos em BPMN e acompanhar melhorias.\nFormação superior em andamento em ${courses}Ciência da Computação ou Sistemas de Informação.` });
  const other = process('');
  ok('an ad for other courses goes to the weaker matches', other.band === 'weak' && says(other, 'bad') === 'Asks for another course than Administração' && /Ciência da Computação/.test(quoted(other, 'course')), other);
  ok('one that takes the course is a strong match', process('Administração, ').band === 'strong' && /Takes your course: Administração/.test(says(process('Administração, '), 'good')), process('Administração, '));

  // reported: "a high score, but it is sales"
  const seller = judge({ title: 'Consultor de Negócios Interno', text: 'Prospecção de clientes por telefone e visitas.\nBater as metas de vendas da loja.\nConhecimento básico em Excel.' });
  ok('sales under another name is found in the text', seller.band === 'weak' && says(seller, 'bad') === 'You want to avoid “vendas”, and the work is about that' && /Prospecção de clientes/.test(quoted(seller, 'work')), seller);

  // reported: "a great job, but in São Paulo, on site"
  const far = (place) => judge({ place, text: 'Análise de alertas e relatórios em Excel.\nDisponibilidade para atuação 100% presencial em São Paulo.' });
  ok('the town in the text outranks the one in the heading', far('Belo Horizonte - MG').band === 'weak' && says(far('Belo Horizonte - MG'), 'bad') === 'The text names another town: São Paulo' && /100% presencial em São Paulo/.test(quoted(far('Belo Horizonte - MG'), 'place')), far('Belo Horizonte - MG'));
  eq('and decides alone where the heading names none', far('Brasil').out, 'place');

  // reported: "these two are the same job, and it wants a finished degree", at 91 points and without a word about the degree
  const tasks = 'Reunir os documentos dos fornecedores e conferir os cadastros antes de cada contrato novo das filiais.\nLevantar os requisitos de cada norma com as áreas e registrar as respostas em um painel.\nMontar os indicadores do programa em Power BI e mostrar os resultados ao comitê todo mês.\nAjudar as filiais a responder às auditorias dentro do prazo.';
  const degree = tasks + '\nRequisitos:\nSuperior completo em Administração, Direito ou áreas correlatas.\nExcel básico.\nDiferenciais: conhecer os sistemas do grupo.\nBenefícios:\nBolsa de Estudos, Vale-refeição';
  const passed = (t, p) => judge(src.mended({ title: 'Analista de Compliance Junior', source: 'jsearch', detail: null, kinds: [], text: t }, 'br'), p);
  const glued = passed(degree.replace(/\n/g, ''));
  ok('a finished degree is found where the lines of an ad ran together', glued.band === 'weak' && says(glued, 'bad') === 'Asks for a finished degree' && /^Superior completo/.test(quoted(glued, 'education')), glued);
  const silent = passed(tasks);
  ok('an ad that arrives without its demands is no strong match and says so', silent.score === 59 && says(silent, 'info').includes('does not say what the job asks for'), silent);
  ok('one that ends in the middle is an excerpt too, a whole one is not', src.mended({ source: 'jsearch', text: degree.slice(0, 420) + '...' }, 'br').excerpt && ['', ', academia etc...', ' e muito mais…'].every((end) => !src.mended({ source: 'jsearch', text: degree + end }, 'br').excerpt));
  // reported: "it is on the Radar, but I find it nowhere": a copy of the ad with the wrong town, broken off right before what it asks for
  const longTasks = [tasks, 'Reunir as informações de suporte necessárias para os relatórios do comitê.', 'Aprender e desenvolver um conhecimento aprofundado das rotinas internas de cada área do grupo.', ...['Vitória', 'Natal', 'Palmas', 'Macapá', 'Belém', 'Manaus', 'Cuiabá'].map((t) => tasks.replaceAll('filiais', 'filiais de ' + t))].join('\n');
  const broken = passed(longTasks + '\nAcompanhar os projetos da área e');
  ok('a long ad that breaks off before its demands is an excerpt as well', longTasks.length > 2500 && broken.score === 59 && says(broken, 'info').includes('does not say what the job asks for') && src.mended({ source: 'jsearch', text: degree + '\nAcompanhar os projetos da área e' }, 'br').excerpt, broken);
  ok('a stray word on a line of its own is no broken sentence', !src.mended({ source: 'jsearch', text: degree + '\nna' }, 'br').excerpt);
  const moved = passed(degree + '\nAmbiente de trabalho:\nEscritório localizado em São Paulo (Itaim Bibi)');
  ok('and a copy that puts the job in the wrong town is found out by its own text', moved.band === 'weak' && says(moved, 'bad').includes('The text names another town: São Paulo'), moved);
  const unsaid = passed(degree, { education: '' });
  ok('who has not said how far they have studied is told that the ad wants a degree', unsaid.band === 'strong' && says(unsaid, 'info').includes('Asks for a finished degree: say in your search how far you have studied'), unsaid);
  eq('graduates are not bothered with it', passed(degree, { education: 'superior' }).reasons.filter((r) => r.about === 'education'), []);
  table('an ad says whom it wants, or only what there is to do', [
    ['Requisitos: Excel', true], ['Realizar o levantamento de requisitos com as áreas', false], ['Cursando Administração', true], ['Experiência com auditoria', true], ['Melhorar a experiência do cliente', false], ['Conhecimentos em BPMN', true],
    ['É necessário ter carro', true], ['Reunir as informações de suporte necessárias para o relatório', false], ['Aprender e desenvolver um conhecimento aprofundado das rotinas da área', false],
    ['Dein Profil: Erfahrung im Einkauf', true], ['Wir sind in ganz Deutschland zu Hause', false], ['You have worked with SAP', true], ['Plan and run the weekly meeting', false],
  ], (t) => text.namesDemands(t));

  const twins = await mod('radar/twins.js');
  const at = (title, more = {}) => ({ title, company: 'COMERCIAL MODELO MINAS LTDA', place: 'Belo Horizonte, Minas Gerais', source: 'jsearch', text: tasks, ...more });
  const other2 = 'Conciliar contas, emitir notas fiscais e preparar os pagamentos da semana para a diretoria financeira do grupo, com relatórios diários de caixa, controle de contratos e arquivo dos documentos.';
  const pair = (a, b, more = {}, first = {}) => { const [x, y] = [at(a, first), at(b, { source: 'adzuna', company: 'Comercial Modelo Minas', ...more })]; return twins.sameJob(x, y, 'br') && twins.sameJob(y, x, 'br'); };
  table('the same job on two boards is recognised, another one is not', [
    ['Analista de Compliance Junior - Conhecimento em Power BI', 'Analista de Compliance Junior', {}, true],
    ['Analista de Compliance Jr (Híbrido)', 'Vaga de Analista de Compliance Júnior', { text: other2 }, true],
    ['Analista de Compliance Júnior - Belo Horizonte/MG', 'ANALISTA COMPLIANCE JUNIOR', {}, true],
    ['Analista de Compliance Junior', 'Analista de Compliance Junior - BH e região', { text: other2 }, true],
    ['Analista de Compliance Junior', 'Analista de Compliance Pleno', {}, false],
    ['Analista de Compliance', 'Analista de Compliance Junior', {}, false],
    ['Analista de Compliance Junior', 'Analista de Compliance Junior - Vaga afirmativa para mulheres', {}, false],
    ['Analista de Compliance Junior', 'Analista de Compliance Junior - Contas a Pagar', {}, false],
    ['Analista de Compliance Junior', 'Analista de Compliance Junior - Filiais', {}, true],
    ['Analista de Compliance Junior', 'Analista de Compliance Junior - Filiais', { text: other2 }, false],
    ['Analista de Compliance Junior - Filiais', 'Analista de Compliance Junior - Matriz', {}, false],
    ['Analista de Compliance Junior', 'Analista de Compliance Junior', { place: 'São Paulo - SP' }, false],
    ['Analista de Compliance Junior', 'Analista de Compliance Junior', { company: 'Outra Empresa' }, false],
    ['Analista de Compliance Junior', 'Analista de Compliance Junior', { company: 'Comercial Modelo' }, true],
    ['Analista de Compliance Junior', 'Analista de Compliance Junior', { company: 'Comercial Modelo', text: other2 }, false],
  ], pair);
  eq('two employers who do not give their name are one only when the ads say the same', [pair('Analista Fiscal', 'Analista Fiscal', { company: 'Confidencial' }, { company: 'Empresa Confidencial' }), pair('Analista Fiscal', 'Analista Fiscal', { company: 'Confidencial', text: other2 }, { company: 'Confidencial' })], [true, false]);

  // reported: "and the other one is a senior job, even by its title"
  const grades = await mod('radar/grades.js');
  table('a leading role is known by its English name too', [
    ['Technology Lead', 'lead'], ['Lead Compliance Analyst', 'lead'], ['Squad Leader', 'lead'], ['Superintendente de Riscos', 'lead'], ['Chief Risk Officer', 'lead'], ['Assistente do Lead de Riscos', 'entry'],
    ['Analista de Lead Generation', ''], ['Analista de Leads', ''], ['Leadership Program', ''],
  ], (t) => grades.gradesOf(t, 'br').join());
  eq('whoever wants a first job does not get to see it', judge({ title: 'Technology Lead', text: 'Buscamos quem cuide de compliance e auditoria interna.' }).out, 'level');
  const manager = (title, p) => says(judge({ title, text: 'Cuidar do programa de compliance em Excel.' }, p), 'warn');
  eq('an English "Manager" can be anything: it stays, with a warning for a beginner who has not asked for it', [manager('Compliance Manager'), manager('Junior Compliance Manager'), manager('Compliance Manager', { titles: ['Compliance Manager'] }), manager('Compliance Manager', { levels: ['mid'] })], ['A senior role, going by the title', '', '', '']);

  // reported: "asks for a driving licence and has little to do with me"
  const mining = (p) => judge({ title: 'Analista de Processos Minerais', place: 'Nova Lima - MG', source: 'adzuna', detail: null, excerpt: true, text: 'Acompanhar a usina de beneficiamento e os ensaios de laboratório. Exige CNH B.' }, p);
  eq('a trade of its own and a missing licence are both named', [mining().band, says(mining(), 'warn'), says(mining(), 'bad')], ['weak', 'Close to “Analista de Processos”, but the title says “Minerais”', 'Asks for something you do not have: CNH']);
  eq('as long as nobody knows about the licence, it is a question', [says(mining({ lacks: [] }), 'bad'), says(mining({ lacks: [] }), 'info').split(';')[0]], ['', 'Asks for a driving licence: say in your search whether you have one']);

  // ---------------------------------------------------------------- what the text of an ad says
  table('how the work is done', [
    ['Modelo de trabalho: híbrido, três dias no escritório', 'hybrid'], ['3 dias presenciais por semana', 'hybrid'], ['You come to the office twice a week', 'hybrid'], ['Wir arbeiten hybrid, zwei Tage im Büro', 'hybrid'], ['100% presencial em Contagem', 'onsite'], ['Modalidade: Presencial;', 'onsite'], ['Trabalho 100% remoto', 'remote'],
    ['Modelo híbrido ou remoto, você escolhe', ''], ['Experiência com nuvem híbrida (AWS e Azure)', ''], ['A entrevista é presencial, no escritório, 1 vez', ''], ['Vale-transporte para os dias presenciais', '']], (s) => (cond.modeInText(s) || { mode: '' }).mode);
  table('where it is done', [
    ['Local de trabalho: Contagem - MG', 'Contagem'], ['Vaga para atuar em Betim', 'Betim'], ['Escritório localizado em Recife', 'Recife'], ['Residir em Betim ou região', 'Betim'], ['Office located in Curitiba', 'Curitiba'], ['Barra da Tijuca, Rio de Janeiro - RJ (100% presencial)', 'Rio de Janeiro'], ['Temos clientes em Recife e em Salvador.', '']], (s) => { const r = cond.townInText(s, 'br'); return r ? r.towns[0].name : ''; });
  table('whether it is the work somebody wants to avoid', [
    ['Prospecção de novos clientes.\nMetas de vendas mensais.', 'vendas', true], ['Venda de consórcios por telefone.\nCaptação de clientes.', 'vendas', true], ['Apoiar o time de vendas com relatórios.\nConferir a comissão de vendedores.', 'vendas', false],
    ['Atuar em call center com atendimento receptivo.', 'telemarketing', true], ['Atendimento telefônico a fornecedores.', 'telemarketing', false], ['Horário: das 22h às 6h.', 'turno da noite', true], ['Horário: das 8h às 17h.', 'turno da noite', false], ['Aceitamos estudantes da faculdade do turno da noite.', 'turno da noite', false]], (s, w) => !!cond.workInText(s, w));
  table('what it insists on, and what it only wishes for', [
    ['CNH categoria B obrigatória.', 'CNH', true], ['Desejável CNH B.', 'CNH', false], ['Diferenciais:\nCNH B', 'CNH', false], ['Habilitação para o ensino.', 'CNH', false], ['Führerschein Klasse B erforderlich.', 'Führerschein', true], ['Registro ativo no CRC.', 'CRC', true],
    ['Domínio de SQL.', 'SQL avançado', true], ['Avançado em Excel e SQL.', 'SQL avançado', true], ['Conhecimento básico em SQL.', 'SQL avançado', false], ['Excel avançado e SQL intermediário.', 'SQL avançado', false]], (s, item) => !!cond.lacking(text.withoutWishes(s), [item]));
  table('which courses it takes', [
    ['Cursando Administração, Economia ou áreas afins.', 'yes'], ['Superior em andamento em qualquer curso.', 'yes'], ['Cursando Ciências Contábeis, Economia ou áreas correlatas.', 'near'], ['Cursando Ciências Contábeis ou Economia.', 'no'], ['Formação:\nEngenharia Civil;\nArquitetura;', 'no'],
    ['Graduação em Engenharia Civil, Mecânica ou demais engenharias correlatas.', 'no'], ['Desconto em cursos de graduação em Direito.', ''], ['Ensino superior em andamento.', '']], (s) => (study.courseFit(s, 'Administração') || { fit: '' }).fit);
  const intern = (s) => { const v = judge({ title: 'Programa de Estágio 2027', kinds: ['intern'], text: s }); return v.out || v.band; };
  eq('an internship without a field in its title goes by the course and by what it is about', [intern('Apoiar a auditoria e os controles.\nCursando Administração ou Economia.'), intern('Apoiar a cozinha.\nCursando Nutrição.'), intern('Organizar eventos.\nCursando Administração.')], ['maybe', 'course', 'weak']);
  const looks = (t) => { const v = judge({ title: t, text: 'Apoiar as rotinas da área com relatórios.\nEnsino superior em andamento.' }); return v.out || v.band; };
  table('titles that look alike', [['Consultor de Viagens', 'weak'], ['Médico Auditor', 'weak'], ['Analista de Processos Corporativos', 'strong'], ['Assistente de Processos', 'strong'], ['Auxiliar de Limpeza', 'title']], looks);
  eq('minding a gate is not controlling', ['Controlador de Acesso', 'Analista de Controladoria'].map((t) => match.titleCoverage('Controladoria', t, 'br')), [0, 1]);

  // ---------------------------------------------------------------- pay: "bolsa acima de R$ 2.000 ou VR acima de R$ 1.000"
  table('what the wishes demand of the pay', [
    ['Estágio só com bolsa acima de R$ 2.000 ou VR acima de R$ 1.000. Não quero vendas.', 'intern pay 2000 or intern meal 1000'], ['Bolsa acima de 2 mil. Efetivo só com salário a partir de R$ 3.500,00.', 'intern pay 2000, job pay 3500'],
    ['Mais de R$ 2.000 de bolsa ou mais de R$ 900 de vale-refeição', 'intern pay 2000 or intern meal 900'], ['Quero ganhar mais de 2500', 'any pay 2500'], ['Não aceito menos de R$ 1.800 de bolsa', 'intern pay 1800'], ['De preferência com bolsa acima de R$ 1.800', 'intern pay 1800 soft'],
    ['At most 20 hours a week, at least €15 an hour.', 'any pay 15/h'], ['Mindestens 45.000 € im Jahr', 'any pay 3750'], ['Hoje ganho R$ 1.900 e trabalho há mais de 2 anos.', ''], ['Bolsa acima de R$ 2.000, exceto se for remoto', '']],
  (s) => pay.payWanted(s).map((any) => any.map((x) => `${x.who || 'any'} ${x.kind} ${x.sum}${x.per === 'hour' ? '/h' : ''}${x.soft ? ' soft' : ''}`).join(' or ')).join(', '));
  table('whether an ad for interns meets that', [
    ['Bolsa: R$ 1.000,00Benefícios: Vale-transporte', 'no'], ['Bolsa: R$ 2.300,00', 'yes'], ['Bolsa de R$1.944,56 e após 90 dias R$2.130,07', 'yes'], ['Bolsa-auxílio progressiva:\nInicial: R$ 1.500,00\nApós 3 meses: R$ 2.100,00', 'yes'],
    ['Bolsa: R$ 1.200,00\nVale-refeição de R$ 46,20 por dia', 'yes'], ['Bolsa: R$ 1.200,00\nVale-refeição de R$ 15,00 por dia', 'no'], ['Bolsa: R$ 1.200,00\nVale-refeição e vale-transporte', 'open'], ['Bolsa a partir de R$ 1.500,00', 'open'], ['Bolsa auxílio de 1.100,00', 'no'], ['R$ 2.200,00 por mês', 'yes'], ['Cartão de benefícios com R$ 2.200,00 mensais', 'open'], ['Bolsa: R$ 1.164,00 + R$ 1.400,00 de auxílio transporte', 'no'],
    ['Vale-alimentação de R$ 15,00 por dia', 'open'], ['Bolsa integral de graduação e auxílio-creche de R$ 3.000,00', 'open'], ['Somos líderes, com faturamento de R$ 5 bilhões.', 'open']], (s) => pay.payFit({ text: s }, student.wishes, ['intern']).fit);
  table('whether an ad pays 15 € an hour', [
    ['15 bis 20 Stunden pro Woche, 16 € pro Stunde.', 'yes'], ['Vergütung: 13,50 €/Std.', 'no'], ['14 € brutto pro Stunde und 30 € Zuschuss zum Deutschlandticket', 'no'], ['Stundenlohn ab 14 €', 'open'], ['Minijob auf 556-Euro-Basis', 'open'], ['€17/hour', 'yes'],
    ['Du bekommst 50 € Gutscheine im Monat.', 'open']], (s) => pay.payFit({ text: s }, 'At least €15 an hour.', ['student']).fit);
  const paying = (s, kinds = ['intern']) => { const v = judge({ title: kinds[0] === 'intern' ? 'Estágio em Auditoria' : 'Assistente de Auditoria', kinds, text: `Testar controles e montar planilhas em Excel.\nCursando Administração.\n${s}` }); return [v.band, v.reasons.filter((r) => r.about === 'pay').map((r) => `${r.kind} ${r.text}: ${r.quote}`).join()]; };
  eq('an internship below that goes to the weaker matches, with its sum', paying('Bolsa: R$ 1.000,00'), ['weak', 'bad Pays less than you ask for: Bolsa: R$ 1.000,00']);
  eq('one that pays it says so, and one that keeps silent is only marked', [paying('Bolsa: R$ 2.300,00'), paying('Seguro de vida.'), paying('Oferecemos R$ 1.800,00 e seguro de vida.')], [['strong', 'good Pays what you ask for: Bolsa: R$ 2.300,00'], ['strong', 'info Does not say what it pays: '], ['strong', 'info Check what it pays: Oferecemos R$ 1.800,00 e seguro de vida.']]);
  eq('a wish about internships says nothing about permanent jobs', paying('Salário: R$ 1.900,00', ['full']), ['strong', '']);
  const board = (label, description) => src.readGupy({ id: 1, name: 'Analista', type: 'vacancy_type_effective', salary: { status: 'disclosed', label }, description }).salary;
  eq('a board that takes the meal allowance for the pay is not believed', [board('R$ 28,00/hora', 'Vale-refeição: R$ 28,00 por dia'), board('R$ 2.100,00/mês', 'Vale-refeição: R$ 28,00 por dia')], ['', 'R$ 2.100,00/mês']);
  eq('words that a feed glued together come apart', text.unglue('Bolsa: R$1.000,00Benefícios: Excel e Power BI.Desejável SAP. CLTAtuação em S/4Hana e eSocial').split('\n'), ['Bolsa: R$1.000,00', 'Benefícios: Excel e Power BI.', 'Desejável SAP. CLT', 'Atuação em S/4Hana e eSocial']);

  // ---------------------------------------------------------------- what the job boards are asked
  const p0 = prof.normalizeProfile(student);
  const asked = src.gupyQueries(p0);
  eq('each field once, and all internships and trainee programmes nearby whatever their title says', asked.filter((q) => q.city).map((q) => q.term || q.jobTypes), ['vacancy_type_internship,vacancy_type_trainee', 'Compliance', 'Auditoria', 'Controles', 'Processos', 'Consultoria']);
  eq('somebody who wants no internship gets none', src.gupyQueries(prof.normalizeProfile({ ...student, types: ['full'] })).every((q) => q.term && !/internship|trainee/.test(q.jobTypes)), true);
  eq('a board that knows no kinds of job is asked for internships by the course', [src.phrases(p0).pop(), src.phrases(prof.normalizeProfile({ ...student, types: ['full'] })).includes('estágio administração')], ['estágio administração', false]);

  // ---------------------------------------------------------------- the new fields of a search
  eq('an older search takes the course from the user\'s own words, an emptied field stays empty', [prof.normalizeProfile({ country: 'br', wishes: 'Estudo Administração na universidade federal à noite.' }).course, prof.normalizeProfile({ country: 'br', wishes: 'Estudo Administração na universidade federal à noite.', course: '' }).course, prof.normalizeProfile({ country: 'br', wishes: 'Quero trabalhar com administração de pessoal.' }).course], ['Administração', '', '']);
  const idea = { titles: ['Auditoria'], skills: ['Excel'], lacks: ['SQL avançado', 'excel'], course: 'Administração' };
  const had = { country: 'br', titles: ['Compliance'], lacks: ['CNH'], course: 'Direito' };
  eq('a proposal adds what is missing, never something the user has, and takes nothing of it away', [false, true].map((redo) => { const p = prof.fillIn(had, idea, { redo }); return [p.lacks, p.course]; }), [[['CNH', 'SQL avançado'], 'Direito'], [['CNH', 'SQL avançado'], 'Administração']]);

  // ---------------------------------------------------------------- what the AI gets to read, and what is believed of its answer
  const wall = ['Sobre a empresa', 'Somos uma cooperativa com 40 anos de história e milhares de associados. '.repeat(12), 'Responsabilidades e atribuições', 'Testar controles e registrar planos de ação.', 'Preparar relatórios para a gerência. '.repeat(10), 'Requisitos', 'Cursando Administração ou Economia.', 'Benefícios', 'Clube de descontos e ginástica laboral. '.repeat(12), 'Horário: segunda a sexta, das 8h às 14h.', 'Bolsa: R$ 1.900,00.'].join('\n');
  const short = text.essence(wall, 160, estimateTokens);
  ok('a long ad is cut down to what decides: tasks, course, hours and pay', estimateTokens(short) <= 160 && ['Testar controles e registrar planos de ação.', 'Cursando Administração ou Economia.', 'das 8h às 14h', 'R$ 1.900,00'].every((x) => short.includes(x)) && !/40 anos|ginástica/.test(short), short);
  eq('a short one stays as it is', text.essence('Bolsa: R$ 1.900,00.', 160, estimateTokens), 'Bolsa: R$ 1.900,00.');

  const advert = { title: 'Estágio em Auditoria', kinds: ['intern'], text: 'Você vai testar controles e cobrar planos de ação das áreas.\nHorário: segunda a sexta, das 8h às 14h.\nBolsa: R$ 1.500,00.\nUma vez por mês há plantão à noite.\nControlar as vendas dos lojistas e vender planos aos lojistas novos.\nSuperior completo em Administração.' };
  const read = (x, wishes = student.wishes) => reader.checkReading({ work: 'same', is: 'Testar controles', task: 'testar controles', against: [], for: [], ...x }, advert, { limits: 3, wishes });
  const con = (quote, breaks, why, wishes) => read({ against: [{ quote, breaks, text: why }] }, wishes).con.map((x) => x.blocks);
  eq('a reason whose quote is not in the ad is dropped', con('viagens semanais a outros estados', 1, 'Viaja toda semana.'), []);
  eq('a quote is shown the way the ad writes it', read({ for: [{ quote: 'TESTAR CONTROLES e cobrar  planos de acao', text: 'Você já fez isso.' }] }).pro[0].quote, 'testar controles e cobrar planos de ação');
  eq('what an ad leaves out is no reason, and a title is no demand', [con('segunda a sexta', 1, 'O anúncio não informa a carga horária.'), con('Uma vez por mês', 1, 'O anúncio omite o vale-refeição.'), con('Uma vez por mês', 1, 'O anúncio não traz a data de início, não sendo possível confirmar se dá certo.'), con('Estágio em Auditoria', 1, 'Exige experiência.')], [[], [], [], []]);
  eq('daytime hours suit somebody with evening classes', [con('segunda a sexta, das 8h às 14h', 1, 'O horário bate com a faculdade.'), con('Uma vez por mês há plantão à noite', 1, 'O plantão cai no horário da aula.')], [[], [true]]);
  eq('and count for somebody who studies in the morning', con('segunda a sexta, das 8h às 14h', 1, 'O horário bate com a faculdade.', 'Estudo de manhã.'), [true]);
  const low = (wishes) => con('Bolsa: R$ 1.500,00', 2, 'A bolsa fica abaixo do que você pede.', wishes);
  eq('pay is compared here, whatever the AI says', [con('Bolsa: R$ 1.500,00', 0, 'A bolsa fica abaixo do que você pede.'), low('Bolsa acima de R$ 1.200.'), low('Salário acima de R$ 3.000 se for efetivo.'), low('Quero ganhar bem.'), con('Bolsa: R$ 1.500,00', 0, 'A bolsa está no limite mínimo.', 'Bolsa a partir de R$ 1.500.')], [[true], [], [], [true], []]);
  eq('praise for the pay needs the numbers too', ['Bolsa acima de R$ 1.200.', 'Bolsa acima de R$ 2.000.'].map((w) => read({ for: [{ quote: 'Bolsa: R$ 1.500,00', text: 'A bolsa atende ao que você pede.' }] }, w).pro.length), [1, 0]);
  eq('a kind of job that the search takes is no reason', con('testar controles', 1, 'A vaga é efetiva (CLT) e não estágio.'), []);
  eq('whoever looks after sales figures does not sell', [con('Controlar as vendas dos lojistas', 2, 'Envolve vendas.'), con('vender planos aos lojistas novos', 2, 'Envolve vendas.')], [[], [true]]);
  eq('only a limit from its own list rules an ad out', [con('Superior completo em Administração', 3, 'Você ainda estuda.'), con('Superior completo em Administração', 7, 'Você ainda estuda.'), con('Superior completo em Administração', 0, 'Você ainda estuda.')], [[true], [false], [false]]);
  eq('"unwanted" has to name the wish it goes against', [read({ work: 'unwanted' }).work, read({ work: 'unwanted', against: [{ quote: 'cobrar planos de ação das áreas', breaks: 2, text: 'É cobrança.' }] }).work], ['far', 'unwanted']);
  eq('an answer that cannot name a sentence of the ad counts for nothing', [read({ task: 'vender carros usados' }), read({ work: 'great' }), reader.checkReading(null, advert), reader.checkReading({ work: 'same', against: 'none' }, advert)], [null, null, null, null]);

  const key = reader.readKey(p0);
  const verdict = (reading, job = {}, p = p0) => reader.verdictOf({ title: 'Estágio em Processos', company: 'Empresa Modelo', place: 'Belo Horizonte - MG', kinds: ['intern'], posted: now(), source: 'gupy', detail: { ref: 1 }, text: 'Mapear fluxos e preparar relatórios em Excel.\nCursando Administração.', ...job, reading: { key, by: 'Test', tries: 1, is: 'x', pro: [], con: [], ...reading } }, p);
  const stop = { text: 'É à noite.', quote: 'Mapear fluxos', blocks: true };
  eq('how close the work is decides where the ad goes', [{ work: 'same' }, { work: 'close' }, { work: 'far' }, { work: 'unwanted' }, { work: 'same', con: [stop] }, { work: 'same', con: [{ ...stop, blocks: false }] }].map((r) => verdict(r, { title: 'Estágio Nível Superior' }).band), ['strong', 'maybe', 'weak', 'weak', 'weak', 'strong']);
  ok('and the points of the rules move it by a few', verdict({ work: 'close' }).score > verdict({ work: 'close' }, { title: 'Estágio Nível Superior' }).score && verdict({ work: 'close' }).score < verdict({ work: 'same' }).score, verdict({ work: 'close' }));
  eq('where the title is one the user named, calling the work something else takes a reason', [[{}, 'Estágio em Auditoria'], [{ con: [{ ...stop, blocks: false }] }, 'Estágio em Auditoria'], [{}, 'Programa de Estágio']].map(([r, title]) => verdict({ work: 'far', ...r }, { title }).band), ['maybe', 'weak', 'weak']);
  const paid = (text) => verdict({ work: 'same', pro: [{ text, quote: 'segunda a sexta, das 9h às 16h, com bolsa de R$ 2.300,00' }] }, { text: 'Mapear fluxos em Excel.\nHorário: segunda a sexta, das 9h às 16h, com bolsa de R$ 2.300,00.' }).reasons.filter((r) => r.about === 'pay').length;
  eq('pay that meets the wish stands on the card, once', [paid('A noite fica livre para a faculdade.'), paid('A bolsa é maior do que você pede.')], [1, 0]);
  eq('an excerpt is no strong match, however good it sounds', [verdict({ work: 'same' }, { excerpt: true }).band, verdict({ work: 'same' }, { excerpt: true }).score], ['maybe', 69]);
  const rules = (x) => !x.by;
  eq('the rules alone count when the ad was read for another search, without a usable answer, when the reading is off, and where they know of a demand that is not met', [verdict({ work: 'same', key: 'old' }), verdict({ work: '' }), verdict({ work: 'same' }, {}, { ...p0, reader: false }), verdict({ work: 'same' }, { text: 'Mapear fluxos.\nCNH B obrigatória.' })].map(rules), [true, true, true, true]);

  // ---------------------------------------------------------------- a search with a second look
  const real = { file: await host.store.readJson('radar.json'), jobs: await host.store.readJson('radar-jobs-br.json') };
  const before = { memory: state.memory, apps: state.apps, ai: u.clone(state.settings.ai) };
  const boards = { ...src.READ };
  Object.assign(state.settings.ai, { provider: 'mock' });
  state.settings.ai.models.mock = 'mock-writer';
  state.apps = [];
  state.memory = { story: 'Camila Fictícia estuda Administração à noite desde 2024. No estágio na Cooperativa Exemplo testou controles SOX, cobrou planos de ação e montou painéis em Power BI.', facts: [], gaps: [] };

  const ad = (id, title, body, more = {}) => ({ id, source: 'gupy', title, company: 'Empresa ' + id, place: 'Belo Horizonte - MG', kinds: ['intern'], posted: now(), url: 'https://example.com/' + id, text: body, ...more });
  const feed = (...jobs) => { for (const id of Object.keys(src.READ)) src.READ[id] = async () => ({ jobs: jobs.filter((j) => j.source === id) }); };
  // what a careful reader says about each ad, by a word of its title
  const opinions = {
    'Analista de Processos': { is: 'Phoning customers to renew contracts', task: 'telefonar aos clientes', work: 'unwanted', against: [{ quote: 'telefonar aos clientes para oferecer a renovação', breaks: 3, text: 'This is selling by phone, which you do not want.' }] },
    'Controles Internos': { is: 'Testing controls at a cooperative', task: 'Testar controles', work: 'same', for: [{ quote: 'registrar planos de ação', text: 'You did exactly this at your internship.' }, { quote: 'trabalho em equipe com alegria', text: 'You like teams.' }] },
    Compliance: { is: 'Checking suppliers for a clinic', task: 'verificar fornecedores', work: 'same', against: [{ quote: 'Às sextas o plantão vai das 14h às 22h', breaks: 1, text: 'On Fridays it runs into your classes.' }] },
    'Nível Superior': { is: 'Following up audits at a hospital', task: 'Acompanhar as auditorias', work: 'same', for: [{ quote: 'cobrar as recomendações', text: 'Close to the action plans you followed up.' }] },
    Benefícios: { is: 'Running staff benefits', task: 'Conferir faturas do plano de saúde', work: 'close' },
  };
  const heads = (o) => [...o.user.matchAll(/^### (\d+)\n(.*)$/gm)].map((m) => [Number(m[1]), m[2]]);
  const answer = (o) => '```json\n' + JSON.stringify({ limits: ['works in the evening', 'internship pay below R$ 2,000', 'sales'], ads: heads(o).map(([n, h]) => ({ n, against: [], for: [], ...(Object.entries(opinions).find(([k]) => h.includes(k)) || [0, { work: '' }])[1] })) }) + '\n```';
  mock.answerWith.match = answer;
  const reads = () => mock.requests.filter((r) => r.task === 'match');
  const titles = (which) => engine.listJobs(which).map((j) => j.title);
  const five = [
    ad('a1', 'Analista de Processos', 'Acompanhar contratos em planilhas de Excel e SAP e telefonar aos clientes para oferecer a renovação.\nEnsino superior em andamento em Administração.', { kinds: ['full'] }),
    ad('a2', 'Assistente de Controles Internos', 'Testar controles e registrar planos de ação com as áreas da cooperativa.\nEnsino superior em andamento.', { kinds: ['full'], posted: new Date(Date.now() - 9 * 864e5).toISOString() }),
    ad('a3', 'Estágio em Compliance', 'Montar cadastros e verificar fornecedores em Excel.\nCursando Administração.\nÀs sextas o plantão vai das 14h às 22h.', { mode: 'hybrid' }),
    ad('a4', 'Estágio Nível Superior', 'Acompanhar as auditorias e cobrar as recomendações.\nCursando Administração ou Economia.'),
    ad('a5', 'Estágio em Benefícios', 'Conferir faturas do plano de saúde e controles em Excel.\nCursando Administração.'),
    ad('a6', 'Estágio em Processos', 'Desenhar fluxos em BPMN e montar planilhas em Excel para a diretoria.\nCursando Administração.\nBolsa: R$ 900,00.'),
  ];
  Object.assign(radar.all.br, { jobs: [], seen: {}, queue: [] });
  radar.usage.reader = {};
  if (radar.country !== 'br') await engine.switchCountry('br');
  await engine.updateProfile({ ...student, reader: false });
  mock.requests.length = 0;
  feed(...five);
  await engine.search();
  const alone = titles('open');
  eq('with the reading switched off no request is made, and the rules put the wrong ad first', [reads().length, alone[0], radar.profile.run.report.reader], [0, 'Analista de Processos', null]);

  await engine.updateProfile({ ...student });
  radar.all.br.jobs.push({ ...u.clone(engine.getJob('a5')), id: 'old1', title: 'Auditoria de Qualidade', status: 'saved' }, { ...u.clone(engine.getJob('a5')), id: 'old2', title: 'Consultoria de Beleza', status: 'hidden' });
  mock.requests.length = 0;
  await main.navigate('radar', { country: 'br' });
  const notes = await mod('ai/notes.js');
  const writer = { id: 'mock', model: 'mock-writer' };
  await notes.forgetNotes();
  await host.store.writeJson('ai-models.json', { v: 1, models: { 'mock:mock-writer': { at: now(), perDay: 9 } } });
  const r1 = (await engine.search()).reader;
  eq('what is known about the model is loaded before the first ad is read', notes.noteOf(writer).perDay, 9);
  await notes.forgetNotes();
  eq('after the reading the best ads stand first', titles('open'), ['Assistente de Controles Internos', 'Estágio Nível Superior', 'Estágio em Benefícios']);
  eq('what is unwanted or clashes with evening classes moves to the weaker matches, and what the rules have ruled out is not even read', [titles('weak').sort(), !engine.getJob('a6').reading], [['Analista de Processos', 'Estágio em Compliance', 'Estágio em Processos'], true]);
  eq('the report counts what became of them', [r1.n, r1.strong, r1.maybe, r1.weak, r1.left, r1.full, r1.error], [5, 2, 1, 2, 0, 0, '']);
  const said = reads()[0].user;
  ok('five ads take one request, which knows the wishes, the search, the background and what was saved or hidden', reads().length === 1 && heads(reads()[0]).length === 5 && /Estágio só com bolsa acima/.test(said) && /Studies: .*Administração/.test(said) && /Does not have: CNH, SQL avançado/.test(said) && /testou controles SOX/.test(said) && /SAVED OR APPLIED FOR[^\n]*\n- Auditoria de Qualidade/.test(said) && /TOOK OFF THE LIST[^\n]*\n- Consultoria de Beleza/.test(said), said.slice(0, 2600));
  const card = (t) => $$('.job').find((c) => $('.h2', c).textContent.includes(t));
  ok('a card tells what the work is and why it fits, in the words of the ad', await waitFor(() => { const c = card('Assistente de Controles Internos'); return c && /Testing controls at a cooperative/.test($('.readby', c).textContent) && /You did exactly this at your internship\..*registrar planos de ação/.test(c.textContent) && !/You like teams/.test(c.textContent); }), card('Assistente de Controles Internos') && card('Assistente de Controles Internos').textContent);
  ok('the status says who has read them and what came of it', /read 5 ads and set the order: 2 fit well, 1 in part, 2 hardly\./.test($('#radar-read').textContent) && /Where your AI engine has read the ad/.test($('#view').textContent), $('#radar-read') && $('#radar-read').textContent);
  $('#view .switch input').click();
  ok('the weaker ones say what is wrong with them', await waitFor(() => { const c = card('Estágio em Compliance'); return c && byText('.chip', 'Hybrid', c) && /On Fridays it runs into your classes\./.test($('.req.missing', c).textContent) && /selling by phone/.test(card('Analista de Processos').textContent); }));

  mock.requests.length = 0;
  const r2 = await engine.search();
  eq('nothing is read twice', [reads().length, r2.reader, titles('open')[0]], [0, null, 'Assistente de Controles Internos']);
  await engine.load();
  eq('and it is all still there after a restart', [titles('open')[0], engine.getJob('a4').verdict.is], ['Assistente de Controles Internos', 'Following up audits at a hospital']);

  // ---- other wishes, other answers
  await engine.updateProfile({ ...u.clone(radar.profile), wishes: 'Estudo de manhã.' });
  eq('with other wishes the old answers no longer count', [radar.jobs.some((j) => j.verdict.by), titles('open')[0]], [false, 'Analista de Processos']);
  await engine.updateProfile({ ...u.clone(radar.profile), wishes: student.wishes });
  eq('with the old ones they do again', titles('open')[0], 'Assistente de Controles Internos');

  // ---- an excerpt that turns up in full elsewhere
  opinions['Auditoria Interna'] = { is: 'Internal audits', task: 'Executar auditorias internas', work: 'same' };
  feed({ ...ad('az1', 'Estágio em Auditoria Interna', 'Executar auditorias internas nas unidades do grupo e relatar os resultados à gerência em planilhas …'), source: 'gupy', company: 'Grupo Exemplo', excerpt: true });
  await engine.search();
  const cut = engine.getJob('az1').verdict.score;
  feed({ ...ad('gu9', 'Estágio em Auditoria Interna', 'Executar auditorias internas nas unidades do grupo e relatar os resultados à gerência em planilhas de Excel.\nCursando Administração.'), company: 'Grupo Exemplo' });
  mock.requests.length = 0;
  await engine.search();
  eq('the full text is read anew and lifts the limit of the excerpt', [cut <= 69, reads().length, engine.getJob('az1').verdict.score > 69, !!engine.getJob('az1').excerpt], [true, 1, true, false]);

  // ---- the same job with two titles
  const [p1, p2] = [{ ...ad('js1', 'Analista de Compliance Junior - Conhecimento em Power BI', tasks), kinds: ['full'], source: 'companies', company: 'Comercial Modelo', url: 'https://example.org/js1' }, { ...ad('az2', 'Analista de Compliance Junior', degree), kinds: ['full'], company: 'Comercial Modelo', url: 'https://example.org/az2' }];
  feed({ ...p1, excerpt: true });
  await engine.search();
  await engine.setStatus('js1', 'saved');
  feed(p2);
  await engine.search();
  const both = engine.getJob('js1');
  eq('a job that another board has under a shorter title joins the entry, which keeps its place among the saved ones and learns what the job asks for', [!!engine.getJob('az2'), both.status, both.ids, both.more.map((m) => m.source), both.verdict.reasons.some((r) => r.about === 'education' && r.kind === 'bad')], [false, 'saved', ['az2'], ['companies'], true]);
  feed(p2, p1);
  await engine.search();
  eq('and neither copy comes back', radar.jobs.filter((j) => /Analista de Compliance Junior/.test(j.title)).length, 1);

  const stored = await host.store.readJson('radar-jobs-br.json', null);
  const old = (j, more) => ({ foundAt: now(), checkedAt: now(), closed: false, more: [], ids: [], appId: '', status: 'new', excerpt: false, ...j, verdict: { score: 91, band: 'strong', reasons: [], out: '', kinds: [] }, ...more });
  await host.store.writeJson('radar-jobs-br.json', { ...stored, rules: 3, jobs: [old(p1, { id: 'js7', status: 'new', source: 'jsearch' }), old(p2, { id: 'az7', status: 'saved', source: 'adzuna', text: tasks, excerpt: true }), old(p1, { id: 'js8', title: 'Assistente de Compliance', status: 'hidden' }), old(p2, { id: 'az8', title: 'Assistente de Compliance (Híbrido)' })] });
  await engine.load();
  eq('a list from an older version is put in order once: what was saved or hidden stays so, and its copy goes', radar.jobs.map((j) => [j.id, j.status, j.ids, j.more.map((m) => m.source)]).sort((a, b) => (a[0] < b[0] ? -1 : 1)), [['az7', 'saved', ['js7'], ['jsearch']], ['js8', 'hidden', ['az8'], ['gupy']]]);
  ok('and what was read as a whole ad without demands counts as an excerpt', engine.getJob('az7').excerpt && engine.getJob('az7').verdict.score <= 69, engine.getJob('az7').verdict);
  await host.store.writeJson('radar-jobs-br.json', stored);
  await engine.load();

  // ---- when the engine cannot be asked
  const more = (n, from) => Array.from({ length: n }, (_, i) => ad(`m${from + i}`, `Estágio em Auditoria ${'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefgh'[i]}${from}`, `Executar auditorias internas na unidade número ${from + i} e montar planilhas.\nCursando Administração.`));
  mock.answerWith.match = () => { throw new AiError('The key was refused.', { kind: 'auth' }); };
  feed(...more(12, 100));
  mock.requests.length = 0;
  const r3 = await engine.search();
  ok('a refused key ends the reading after the requests under way, and the list stays with the order of the rules', reads().length === 2 && r3.reader.n === 0 && /The key was refused/.test(r3.reader.error) && r3.added === 12 && radar.jobs.filter((j) => j.id.startsWith('m')).every((j) => !j.verdict.by), [reads().length, r3.reader]);
  ok('the screen says so', await waitFor(() => /could not read the ads, so fixed rules alone decide the order\. The key was refused/.test(($('#radar-read') || {}).textContent || '')), $('#radar-read') && $('#radar-read').textContent);
  state.settings.ai.provider = '';
  const r4 = await engine.search();
  ok('without an engine it says what is missing and where to add it', /No AI engine is set up/.test(r4.reader.lack) && await waitFor(() => /No AI engine is set up yet\. Until then, fixed rules alone decide the order/.test($('#radar-read').textContent) && byText('#radar-read button', 'Open Settings')), r4.reader);
  state.settings.ai.provider = 'mock';

  mock.answerWith.match = () => JSON.stringify({ limits: [], ads: [{ n: 1, work: 'wonderful' }] });
  mock.requests.length = 0;
  radar.all.br.jobs = radar.jobs.filter((j) => ['m100', 'm101'].includes(j.id));
  feed();
  await engine.search(); await engine.search();
  const after = reads().length;
  await engine.search();
  eq('an ad that got no usable answer is asked about once more, and then the rules keep it', [after, reads().length, radar.jobs.every((j) => !j.verdict.by && j.verdict.band === 'strong')], [2, 2, true]);

  // ---- limits, and Stop
  mock.answerWith.match = answer;
  opinions['Auditoria '] = { is: 'Internal audits', task: 'Executar auditorias internas', work: 'same' };
  feed(...more(30, 200));
  mock.requests.length = 0;
  radar.usage.reader = {};
  const r5 = await engine.search();
  eq('one search has at most 24 ads read, five at a time', [reads().map((r) => heads(r).length), r5.reader.n, r5.reader.left, r5.reader.full], [[5, 5, 5, 5, 4], reader.PER_SEARCH, 6, 0]);
  ok('the rest wait for the next search', await waitFor(() => /6 more ads wait for the next search\./.test($('#radar-read').textContent)), $('#radar-read').textContent);
  radar.usage.reader = { [u.isoDate()]: reader.PER_DAY - 2 };
  const r6 = await engine.search();
  ok('and a day has a limit of its own', r6.reader.n === 2 && r6.reader.left === 4 && await waitFor(() => /reads no more than 72 ads a day\. The rest follow tomorrow\./.test($('#radar-read').textContent)), [r6.reader, $('#radar-read').textContent]);
  radar.usage.reader = {};
  await notes.note(writer, { perDay: 9 });
  feed(...more(30, 300));
  const few = await engine.search();
  eq('where the model allows only a few requests a day, most of them are left for applications', [few.reader.n, few.reader.full, few.reader.left > 0], [10, 10, true]);
  await notes.forgetNotes();
  radar.usage.reader = {};
  mock.answerWith.match = (o) => { engine.stopSearch(); return answer(o); };
  const r7 = await engine.search();
  ok('Stop ends the reading and keeps the list', r7.reader.n === 0 && !r7.reader.error && radar.jobs.length > 30 && !radar.running, r7.reader);
  delete mock.answerWith.match;

  // ---------------------------------------------------------------- the form
  await main.navigate('radar', { edit: true });
  await waitFor(() => $('#radar-reader'));
  const entries = (label) => $$('.gapchip', $(`[aria-label="${label}"]`).parentElement).map((c) => c.textContent);
  eq('the form shows what the user does not have, the course and the words to avoid', [entries('What you do not have'), $('[aria-label="Course"]').value, entries('Words to avoid')], [['CNH', 'SQL avançado'], 'Administração', ['vendas', 'telemarketing', 'turno da noite']]);
  ok('and says what a second look costs', /up to 5 ads\. At most 24 are read per search and 72 a day/.test($('#radar-reader').textContent), $('#radar-reader').textContent);
  const lacks = $('[aria-label="What you do not have"]');
  lacks.value = 'CRC';
  lacks.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  type($('[aria-label="Course"]'), 'Ciências Contábeis');
  $('#radar-reader .switch input').click();
  feed();
  byText('.actionbar .btn', 'Save and search').click();
  // The form is gone a moment before its search begins. Saving clears the time of the last search, so this waits for the end of the new one.
  await waitFor(() => !$('#radar-reader') && radar.profile.course === 'Ciências Contábeis' && radar.profile.run.last && !radar.running);
  eq('everything is saved', [radar.profile.lacks, radar.profile.course, radar.profile.reader], [['CNH', 'SQL avançado', 'CRC'], 'Ciências Contábeis', false]);
  eq('a search in another country starts with what is about the person', [engine.starter('de').lacks, engine.starter('de').reader], [['CNH', 'SQL avançado', 'CRC'], false]);

  // ---------------------------------------------------------------- everything as it was
  await waitFor(() => !radar.running);
  Object.assign(src.READ, boards);
  Object.assign(state, { memory: before.memory, apps: before.apps });
  state.settings.ai = before.ai;
  if (real.jobs) await host.store.writeJson('radar-jobs-br.json', real.jobs); else await host.store.remove('radar-jobs-br.json');
  if (real.file) await host.store.writeJson('radar.json', real.file); else await host.store.remove('radar.json');
  await engine.load();
  await main.navigate('applications');
  eq('nothing complained that should not have', $$('.toast.bad').map((t) => t.textContent), []);
});
