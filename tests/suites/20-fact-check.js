// Is what the documents say true? Four fictional candidates with correct documents, which must pass without a finding,
// and one planted invention after the other, each of which has to be found. Then the AI's check and what it corrects.
T.run('20-fact-check', async () => {
  const { ok, eq, mod, sleep, waitFor, $, $$, byText } = T;
  const { clone, deepSet, deepGet } = await mod('util.js');
  const hz = await mod('humanizer.js');
  const facts = await mod('facts.js');
  const store = await mod('store.js');
  const pipe = await mod('ai/pipeline.js');
  const mock = await mod('ai/mock.js');
  const main = await mod('main.js');

  const CASES = [
    {
      name: 'Jonas, German', language: 'de', country: 'DE', company: 'Beispiel Technik GmbH',
      material: `Languages: German (native), English (B2)
Jonas Muster, Fachinformatiker Systemintegration, Ausbildung bei der Musterstadt IT GmbH von August 2019 bis Juli 2022.
Seit 09/2022 Systemadministrator bei Rheinwerk Logistik AG in Köln: 180 Arbeitsplätze, Windows Server, Active Directory, Linux Grundlagen.
Umstellung auf Microsoft 365 mit zwei Kollegen in 4 Monaten. Tickets in Jira, etwa 25 pro Woche.
Realschulabschluss 2019 an der Gesamtschule Musterstadt. Zertifikat Microsoft Azure Fundamentals (AZ-900), 2023.
KNOWN GAPS (the candidate does NOT have these; never claim them and do not ask about them again)
- Keine Erfahrung mit Kubernetes`,
      job: 'Systemadministrator (m/w/d), Beispiel Technik GmbH, Bonn. Ab 01.04.2027, 38 Stunden. Mindestens 5 Jahre Erfahrung, Kubernetes und VMware von Vorteil. Kennziffer BT-774.',
      keywords: ['VMware', 'Kubernetes', 'Active Directory', 'Windows Server'],
      cv: {
        headline: 'Systemadministrator', summary: 'Systemadministrator mit abgeschlossener Ausbildung und Verantwortung für 180 Arbeitsplätze. Tickets bearbeite ich in Jira.',
        experience: [
          { role: 'Systemadministrator', company: 'Rheinwerk Logistik AG', start: '2022-09', end: 'present', bullets: ['Betreuung von 180 Arbeitsplätzen mit Windows Server und Active Directory', 'Umstellung auf Microsoft 365 mit zwei Kollegen in 4 Monaten', 'Rund 25 Tickets pro Woche in Jira'] },
          { role: 'Auszubildender Fachinformatiker Systemintegration', company: 'Musterstadt IT GmbH', start: '2019-08', end: '2022-07', bullets: ['Ausbildung in 3 Jahren abgeschlossen'] },
        ],
        education: [{ degree: 'Realschulabschluss', institution: 'Gesamtschule Musterstadt', start: '', end: '2019', details: [] }],
        skills: [{ label: 'IT', items: 'Windows Server, Active Directory, Microsoft 365, Linux (Grundlagen), Jira' }],
        languages: [{ name: 'Deutsch', level: 'Muttersprache' }, { name: 'Englisch', level: 'B2' }], certifications: [{ name: 'Microsoft Azure Fundamentals', issuer: 'Microsoft', year: '2023' }],
      },
      letter: { salutation: 'Sehr geehrte Damen und Herren,', subject: 'Bewerbung als Systemadministrator, Kennziffer BT-774', closing: 'Mit freundlichen Grüßen',
        paragraphs: ['Seit September 2022 betreue ich bei der Rheinwerk Logistik AG 180 Arbeitsplätze. Zum 01.04.2027 kann ich in Bonn beginnen.', 'Mit Kubernetes habe ich noch nicht gearbeitet, möchte mich aber einarbeiten. VMware ist für mich ebenfalls neu.'] },
      wrong: [
        ['cv.summary', 'Systemadministrator mit 5 Jahren Erfahrung in der Betreuung von Servern.', 'number'],
        ['cv.experience.0.bullets.0', 'Betreuung von 450 Arbeitsplätzen mit Windows Server', 'number'],
        ['cv.experience.0.bullets.1', 'Betrieb von Kubernetes in der Produktion', 'gap'],
        ['cv.experience.0.company', 'Nordlicht Versand GmbH', 'employer'],
        ['cv.experience.0.role', 'Teamleiter IT', 'role'],
        ['cv.experience.0.start', '2022-03', 'date'], ['cv.experience.1.start', '2017-08', 'date'],
        ['cv.education.0.degree', 'Bachelor of Science Informatik', 'degree'], ['cv.education.0.institution', 'Universität Heidelberg', 'school'],
        ['cv.certifications.0.name', 'Cisco Certified Network Associate', 'certificate'],
        ['cv.languages.1.level', 'C2', 'language'], ['cv.languages.1.name', 'Französisch', 'language'],
        ['cv.skills.0.items', 'Windows Server, Docker, Jira', 'claim'],
        ['letter.paragraphs.1', 'VMware betreue ich seit meiner Ausbildung täglich.', 'claim'],
        ['letter.paragraphs.0', 'Bei der Altbau Service KG möchte ich meine Kenntnisse einsetzen.', 'other'],
        ['letter.paragraphs.0', 'I have been looking after the computers of the company and I would like to do the same for you.', 'doclang'],
      ],
    },
    {
      name: 'Ana, Portuguese', language: 'pt', country: 'BR', company: 'Empresa Exemplo Distribuidora',
      material: `Languages: Português (nativo), Inglês (B1)
Ana Exemplo. Auxiliar administrativa na Loja Modelo Calçados, em Curitiba, de março de 2023 a janeiro de 2025.
Atendia cerca de 30 clientes por dia, conferia notas fiscais e cuidava da planilha de estoque no Excel (filtros e fórmulas simples).
Estudante de Administração na Universidade Exemplo desde fevereiro de 2023, período noturno.`,
      job: 'Assistente Administrativo Comercial. Experiência mínima de 3 anos. CRM Salesforce, Excel. Salário R$ 2.450. Segunda a sexta, 8h às 18h.',
      keywords: ['CRM', 'Salesforce', 'Excel', 'Atendimento'],
      cv: {
        headline: 'Auxiliar administrativa', summary: 'Auxiliar administrativa com 1 ano e 10 meses de experiência em atendimento e estoque.',
        experience: [{ role: 'Auxiliar administrativa', company: 'Loja Modelo Calçados', start: '2023-03', end: '2025-01', bullets: ['Atendimento de cerca de 30 clientes por dia', 'Conferência de notas fiscais e planilha de estoque no Excel'] }],
        education: [{ degree: 'Bacharelado em Administração', institution: 'Universidade Exemplo', start: '2023-02', end: 'present', details: [] }],
        skills: [{ label: 'Ferramentas', items: 'Excel (filtros, fórmulas simples)' }], languages: [{ name: 'Português', level: 'nativo' }, { name: 'Inglês', level: 'B1' }], certifications: [],
      },
      letter: { salutation: 'Prezada Marta Fictícia,', subject: 'Candidatura a Assistente Administrativo Comercial', closing: 'Atenciosamente',
        paragraphs: ['Trabalhei quase dois anos na Loja Modelo Calçados, onde atendia cerca de 30 clientes por dia e conferia notas fiscais.', 'Ainda não usei Salesforce, mas gostaria de aprender a trabalhar com um CRM na sua equipe.'] },
      contact: 'Marta Fictícia',
      wrong: [
        ['cv.summary', 'Auxiliar administrativa com 3 anos de experiência em atendimento e estoque.', 'number'],
        ['cv.experience.0.end', '2026-01', 'date'], ['cv.experience.0.role', 'Gerente administrativa', 'role'],
        ['cv.education.0.degree', 'MBA em Gestão', 'degree'], ['cv.languages.1.level', 'fluente', 'language'],
        ['cv.skills.0.items', 'Excel, Power BI', 'claim'], ['letter.paragraphs.1', 'Uso Salesforce todos os dias no atendimento.', 'claim'],
        ['letter.salutation', 'Prezados(as),', 'contact'],
      ],
    },
    {
      name: 'Maya, English from German notes', language: 'en', country: 'GB', company: 'Sample Analytics Ltd',
      material: `Languages: Deutsch Muttersprache, Englisch C1
Maya Beispiel, Masterstudium Statistik (M.Sc.) an der Universität München, 10/2021 bis 09/2023, Abschlussnote 1,4. Davor Bachelor Mathematik, 2018 bis 2021, ebenfalls München.
Seit Wintersemester 2023 Datenanalystin bei Muster Versicherung AG: Schadenprognosen in Python und R, Auswertungen mit SQL, 12 Berichte pro Quartal.
Leitung eines Teams von drei Werkstudenten.`,
      job: 'Senior Data Analyst, Sample Analytics Ltd, Leeds. 7+ years of experience. Python, SQL, Tableau, Snowflake.',
      keywords: ['Python', 'SQL', 'Tableau', 'Snowflake'],
      cv: {
        headline: 'Data analyst', summary: 'Data analyst with a Master in statistics. I build claims forecasts in Python and R.',
        experience: [{ role: 'Data Analyst', company: 'Muster Versicherung AG', start: '2023-10', end: 'present', bullets: ['Built claims forecasts in Python and R', 'Wrote 12 reports per quarter using SQL', 'Led a team of three working students'] }],
        education: [{ degree: 'MSc Statistics', institution: 'University of Munich', start: '2021-10', end: '2023-09', details: ['Final grade 1.4'] }, { degree: 'BSc Mathematics', institution: 'University of Munich', start: '2018', end: '2021', details: [] }],
        skills: [{ label: 'Tools', items: 'Python, R, SQL' }], languages: [{ name: 'German', level: 'native' }, { name: 'English', level: 'C1' }], certifications: [],
      },
      letter: { salutation: 'Dear Hiring Team,', subject: 'Data Analyst', closing: 'Kind regards', paragraphs: ['At Muster Versicherung AG I forecast claims in Python and R and write 12 reports per quarter.', 'I have not used Tableau yet. The role at your company would let me learn it.'] },
      wrong: [
        ['cv.summary', 'Data analyst with 7 years of experience in forecasting.', 'number'], ['cv.education.0.degree', 'PhD in Statistics', 'degree'],
        ['cv.education.1.start', '2015', 'date'], ['cv.experience.0.bullets.1', 'Built dashboards in Tableau for the board', 'claim'], ['cv.experience.0.bullets.0', 'Cut losses by 18% with claims forecasts', 'number'],
        ['letter.paragraphs.1', 'Snowflake is a tool I know from daily work.', 'claim'],
      ],
    },
    {
      name: 'Luc, French', language: 'fr', country: 'FR', company: 'Exemple Hôtels',
      material: `Languages: Français (langue maternelle), Anglais (B2), Espagnol (A2)
Luc Modèle, réceptionniste à l'Hôtel du Modèle à Lyon depuis avril 2021, 64 chambres, logiciel Opera.
BTS Tourisme, Lycée Exemple, Lyon, 2019 à 2021.`,
      job: 'Réceptionniste de nuit, Exemple Hôtels, Nantes. 35 heures. Opera, Mews.',
      keywords: ['Opera', 'Mews'],
      cv: {
        headline: 'Réceptionniste', summary: "Réceptionniste dans un hôtel de 64 chambres, à l'aise avec Opera.",
        experience: [{ role: 'Réceptionniste', company: 'Hôtel du Modèle', start: '2021-04', end: 'present', bullets: ['Accueil des clients et réservations sur Opera pour 64 chambres'] }],
        education: [{ degree: 'BTS Tourisme', institution: 'Lycée Exemple', start: '2019', end: '2021', details: [] }],
        skills: [{ label: 'Logiciels', items: 'Opera' }], languages: [{ name: 'Français', level: 'langue maternelle' }, { name: 'Anglais', level: 'B2' }, { name: 'Espagnol', level: 'A2' }], certifications: [],
      },
      letter: { salutation: 'Madame, Monsieur,', subject: 'Candidature au poste de réceptionniste de nuit', closing: '', paragraphs: ["Depuis avril 2021, je travaille à la réception de l'Hôtel du Modèle à Lyon, un établissement de 64 chambres."] },
      wrong: [['cv.languages.2.level', 'C1', 'language'], ['cv.experience.0.bullets.0', 'Accueil des clients pour 120 chambres', 'number'], ['cv.experience.0.company', 'Palace Royal', 'employer'], ['cv.education.0.institution', 'Université de Bordeaux', 'school']],
    },
  ];

  for (const c of CASES) {
    const app = { title: 'x', company: c.company, language: c.language, country: c.country, answers: [], cv: c.cv, letter: c.letter, job: { text: c.job, analysis: { keywords: c.keywords, job: { contactPerson: c.contact || '' } } } };
    const check = (a) => hz.assess(a, hz.sourcesFor(a, c.material, '', ['Altbau Service KG', c.company])).flags.filter((f) => facts.FACT_KINDS.test(f.kind) || f.kind === 'doclang' || f.kind === 'contact');
    eq(`${c.name}: true documents raise no alarm`, check(app).map((f) => `${f.path} ${f.kind} ${f.match}`), []);
    const missed = [];
    for (const [path, value, kind] of c.wrong) {
      const a = clone(app);
      deepSet(a, path, value);
      const got = check(a);
      if (!got.some((f) => f.kind === kind)) missed.push([path, value, got.map((f) => f.kind)]);
    }
    eq(`${c.name}: each of ${c.wrong.length} planted inventions is found`, missed, []);
  }

  // ---- the semester
  const y = new Date().getFullYear();
  const student = (summary, start = `${y - 2}-01`) => {
    const a = { ...clone(CASES[1]), job: { text: '', analysis: {} }, cv: { ...clone(CASES[1].cv), summary, education: [{ degree: 'Administração', institution: 'Universidade Exemplo', start, end: 'present', details: [] }] }, letter: null, answers: [] };
    return hz.assess(a, hz.sourcesFor(a, CASES[1].material + ` Desde janeiro de ${y - 2}.`, '', [])).flags.map((f) => f.match);
  };
  eq('the year of the studies follows from their start', [student('Estudante do terceiro ano de Administração.'), student('Estudante do primeiro ano de Administração.'), student('Estou no 9º período.'), student('Em três anos de curso.')], [[], ['primeiro ano'], ['9º período'], []]);

  // ---- answers
  const said = facts.answersAsMaterial({ answers: [{ q: 'Do you know SAP?', a: 'No, not yet', state: 'answered' }, { q: 'Do you know Jira?', a: 'Yes, for two years', state: 'answered' }, { q: 'And Kafka?', a: '', state: 'none' }, { q: 'Skipped?', a: 'x', state: 'skipped' }] });
  eq('a question answered with no proves nothing, it names a gap', [/SAP/.test(said.mine), /Jira/.test(said.mine), said.gaps.length, /Skipped/.test(said.mine)], [false, true, 2, false]);

  // ---- the editor may improve the wording, but not the facts
  const id = (store.state.apps.find((a) => a.status !== 'trash' && /Nordwind/.test(a.company)) || {}).id;
  const app = clone(await store.getApp(id));
  const bullet = 'cv.experience.0.bullets.0';
  const was = deepGet(app, bullet);
  eq('an edit that loses a number, adds one or names a tool of its own is refused', [
    pipe.harm(app, bullet, 'Kostenberichte für 14 Kostenstellen und 4711 Belege in Excel', 'Kostenberichte für Kostenstellen in Excel'), pipe.harm(app, 'cv.summary', 'Studentin der Wirtschaftsinformatik.', 'Studentin mit 60 Projekten.'),
    pipe.harm(app, 'cv.summary', 'Studentin der Wirtschaftsinformatik.', 'Studentin der Wirtschaftsinformatik mit Tableau.'), pipe.harm(app, 'cv.summary', 'Ich bin Studentin der Wirtschaftsinformatik.', 'Studentin der Wirtschaftsinformatik.'),
  ].map((x) => x || 'fine'), ['fine', 'added', 'added', 'fine']);
  eq('a greeting keeps the name of the contact person', [pipe.harm(app, 'letter.salutation', 'Sehr geehrte Frau Albers,', 'Sehr geehrte Damen und Herren,'), pipe.harm(app, 'letter.salutation', 'Sehr geehrte Frau Albers', 'Sehr geehrte Frau Albers,')], ['lost', '']);
  mock.requests.length = 0;
  await pipe.humanize(clone(app));
  ok('and the editor is told who that is', /CONTACT PERSON NAMED IN THE POSTING: Katrin Albers/.test(mock.requests.find((r) => r.task === 'edit').user));

  // ---- the AI's check
  const para = 'letter.paragraphs.0';
  const good = deepGet(app, para);
  deepSet(app, para, `${good} Ich leite ein Team und erfunden viel mehr.`);
  app.cv.experience[0].bullets.push('Erfunden nicht zu retten');
  const bullets = app.cv.experience[0].bullets.length;
  app.checked = null;
  mock.requests.length = 0;
  await pipe.factCheck(app);
  const asked = mock.requests.find((r) => r.task === 'check').user;
  ok('the material goes in line by line, the gaps on their own', /\nL1: /.test(asked) && /DOES NOT HAVE[\s\S]*\n- .*SAP/.test(asked) && !/KNOWN GAPS/.test(asked) && !/L\d+: .*No hands-on experience with SAP/.test(asked), [/\nL1: /.test(asked), /THE CANDIDATE DOES NOT HAVE\n- .*SAP/.test(asked), !/KNOWN GAPS/.test(asked), asked.slice(1900, 4200)]);
  eq('a sentence that goes too far is corrected, the rest of the passage stays', deepGet(app, para), `${good} Ich leite ein Team.`);
  eq('a bullet with nothing true in it goes', app.cv.experience[0].bullets.length, bullets - 1);
  eq('both are kept to be shown', app.checked.fixed.map((f) => [f.path, !!f.before, !!f.after]), [['cv.experience.0.bullets.' + (bullets - 1), true, false], [para, true, true]]);
  eq('everything counts as compared now', hz.factState(app), { state: 'done', open: 0 });
  deepSet(app, bullet, was + ' und mehr');
  eq('until a passage changes', hz.factState(app), { state: 'stale', open: 1 });
  mock.requests.length = 0;
  await pipe.factCheck(app);
  eq('then only that passage is sent', Object.keys(JSON.parse(/field id -> text\)\n(.*)\n/.exec(mock.requests[0].user)[1])), [bullet]);

  // a letter must not lose a paragraph unseen
  app.letter.paragraphs.push('Ich habe erfunden nicht zu retten.');
  const last = 'letter.paragraphs.' + (app.letter.paragraphs.length - 1);
  await pipe.factCheck(app);
  eq('a paragraph with nothing true in it is shown, not deleted', [deepGet(app, last), app.checked.problems.map((p) => [p.path, p.cut])], ['Ich habe erfunden nicht zu retten.', [[last, true]]]);
  eq('and counts as open until the user decides', hz.assess(app, hz.sourcesFor(app, '', '', [])).flags.find((f) => f.kind === 'ai').cut, 'Ich habe erfunden nicht zu retten.');

  // ---- a letter that is far too short
  const again = clone(app);
  Object.assign(again, { id: 'short', cv: null, letter: null });
  mock.failNext.letter = JSON.stringify({ salutation: 'Sehr geehrte Frau Albers,', paragraphs: ['Ich bewerbe mich bei Ihnen.'], closing: 'Mit freundlichen Grüßen' });
  mock.requests.length = 0;
  await pipe.generateDocuments(again, { fresh: true });
  const twice = mock.requests.filter((r) => r.task === 'letter');
  ok('a letter of one line is asked for again, and the fuller one is taken', twice.length === 2 && /YOUR LAST LETTER had only 5 words/.test(twice[1].user) && again.letter.paragraphs.length > 2, [twice.length, again.letter.paragraphs]);

  // ---- on the screen
  const live = await store.getApp(id);
  const keep = clone(live);
  live.checked = null;
  live.letter.paragraphs[0] = `${good} Ich leite ein Team und erfunden viel mehr.`;
  live.letter.paragraphs.push('Ich habe erfunden nicht zu retten.');
  live.cv.experience[0].bullets.push('Erfunden nicht zu retten');
  const sizes = () => { const a = window.__studio.app; return [a.letter.paragraphs.length, a.cv.experience[0].bullets.length]; };
  const [paras, points] = [live.letter.paragraphs.length, live.cv.experience[0].bullets.length];
  await store.saveApp(live);
  await main.navigate('applications');
  await main.navigate('studio', { id });
  await waitFor(() => window.__studio && $('.inspector .insp-body .qrow'));
  const insp = () => $('.inspector .insp-body');
  ok('without the check the Review tab says so', /has not been checked yet|details? to verify/.test(insp().textContent) && !!byText('.btn', 'Check the facts', insp()), insp().textContent.slice(0, 400));
  byText('.btn', 'Check the facts', insp()).click();
  ok('the correction is shown with what stood there before', await waitFor(() => /What the fact check corrected/.test(insp().textContent) && $('.fixed .was', insp())), insp().textContent.slice(0, 900));
  eq('the bullet is gone, the paragraph waits for a decision', sizes(), [paras, points - 1]);
  byText('.linklike', 'It was right, put it back', insp()).click();
  ok('a bullet that was right returns to its place', await waitFor(() => sizes()[1] === points && $$('.fixed', insp()).length === 1), sizes());
  byText('.linklike', 'It was right, put it back', insp()).click();
  ok('and so does a sentence', await waitFor(() => /erfunden viel mehr/.test(window.__studio.app.letter.paragraphs[0]) && !$('.fixed', insp())));
  byText('.linklike', 'Take it out', insp()).click();
  ok('a paragraph goes when the user takes it out', await waitFor(() => sizes()[0] === paras - 1 && !byText('.linklike', 'Take it out', insp())), sizes());
  const dated = byText('.linklike', 'This is true', insp());
  ok('a finding can be confirmed', !!dated);
  dated.click();
  ok('and does not come back', await waitFor(() => !byText('.linklike', 'This is true', insp())), insp().textContent.slice(0, 600));

  // ---- a change on request
  const r = await pipe.refine(window.__studio.app, 'cv', 'Make the profile one sentence', {});
  eq('a harmless change raises no warning', [!!r.note, r.warning], [true, '']);
  mock.failNext['refine-letter'] = JSON.stringify({ paragraphs: ['Ich kenne Tableau und bewerbe mich.'], salutation: 'Sehr geehrte Damen und Herren,', note: 'done' });
  const cut = await pipe.refine(window.__studio.app, 'letter', 'Shorter', {});
  ok('one that leaves a stump, or brings in a tool of its own, does', /Only 6 words are left/.test(cut.warning) && /Not in your material: Tableau/.test(cut.warning), cut);
  eq('and the contact person is still greeted by name', window.__studio.app.letter.salutation.includes('Albers'), true);
  await main.navigate('applications');
  await store.saveApp(Object.assign(await store.getApp(id), keep));
  await sleep(30);
});
