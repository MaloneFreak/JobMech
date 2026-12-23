// Which courses an ad asks for, and whether the user's own is one of them. Brazilian ads name courses, usually several
// and with "ou áreas afins" at the end, so each course here knows the fields it belongs to: Contabilidade is near
// Administração, Enfermagem is not.
import { fold, sentences, quoteAt } from './text.js';

// [the course, its fields, how ads write it: without accents, in lower case]. The first entry that fits a word takes it.
const COURSES = [
  ['gestao hospitalar', 'health business', /(?:gestao|administracao) (?:hospitalar|(?:em|de|da) (?:servicos de )?saude)|hotelaria hospitalar/],
  ['educacao fisica', 'health education', /educacao fisica/],
  ['engenharia de producao', 'engineering business', /engenh\w+ (?:de|da) producao(?: \w+)?|producao industrial/],
  ['engenharia da computacao', 'it engineering', /engenh\w+ (?:de|da) (?:software|computacao|dados|telecomunicacoes)/],
  ['engenharia agronomica', 'agro engineering', /engenh\w+ (?:agronomica|agricola|florestal|de pesca)|agronomia|agronegocio|zootecnia|ciencias agrarias/],
  ['seguranca do trabalho', 'safety', /(?:engenh\w+ (?:de|em) )?seguranca (?:do|no) trabalho/],
  ['tecnologia da informacao', 'it', /(?:gestao (?:de|da) )?(?:tecnologias? (?:da|de) informac\w+|ti\b)|sistemas? (?:de|da) informac\w+|ciencias? (?:da|de) computacao|computacao|analise e desenvolvimento de sistemas|desenvolvimento de (?:sistemas|software)|\bads\b|redes de computadores|seguranca (?:da|de) informac\w+|informatica|ciencias? (?:de|dos) dados|processamento de dados|bancos? de dados|jogos digitais|cyber ?\w*|defesa cibernetica|gestao (?:da|de) tecnologia/],
  ['engenharia', 'engineering', /engenharias?(?: (?:civil|mecanica|eletrica|eletronica|quimica|ambiental(?: e sanitaria)?|sanitaria|metalurgica|mecatronica|industrial|biomedica|aeronautica|naval|cartografica|(?:de|da|do) (?:minas|materiais|controle(?: e automacao)?|automacao|alimentos|petroleo|energia|transportes|processos)))?|mecanica|eletrotecnica|eletromecanica|eletrica|mecatronica|automacao industrial|eletronica|metalurgia|mineracao/],
  ['recursos humanos', 'people business', /(?:gestao (?:de|em) )?(?:recursos humanos|pessoas|rh\b)/],
  ['gestao ambiental', 'environment', /gestao ambiental|ciencias? ambienta(?:l|is)|geologia|meio ambiente/],
  ['gestao', 'business', /processos gerenciais|gestao(?: e negocios| (?:financeira|comercial|empresarial|estrategica|publica|industrial|(?:de|da|do|em) (?:negocios|empresas|qualidade|processos|projetos|producao|servicos|varejo|logistica|seguros)))?/],
  ['administracao', 'business', /administracao(?: (?:de empresas|publica|geral|industrial))?/],
  ['ciencias contabeis', 'business', /(?:ciencias? )?contabe(?:is|l)|contabilidade/],
  ['economia', 'business', /ciencias? economicas?|economia/],
  ['ciencias atuariais', 'business exact', /(?:ciencias? )?atuaria(?:is|l)?/],
  ['financas', 'business', /financas|mercado financeiro/],
  ['comercio exterior', 'business', /comercio exterior|relacoes internacionais|negocios internacionais/],
  ['logistica', 'business', /logistica|supply chain|cadeia de suprimentos/],
  ['secretariado', 'business', /secretariado(?: executivo)?/],
  ['marketing', 'communication business', /marketing(?: digital)?/],
  ['direito', 'law', /direito(?! [ao]s? )|ciencias? juridicas?/],
  ['psicologia', 'health people', /psicologia/],
  ['enfermagem', 'health', /enfermagem/], ['medicina veterinaria', 'health agro', /(?:medicina )?veterinaria/], ['medicina', 'health', /medicina/], ['farmacia', 'health', /farmacia/], ['fisioterapia', 'health', /fisioterapia/],
  ['nutricao', 'health', /nutricao/], ['biomedicina', 'health', /biomedicina|analises clinicas/], ['odontologia', 'health', /odontologia/], ['saude', 'health', /fonoaudiologia|terapia ocupacional|radiologia|saude (?:coletiva|publica)|estetica/],
  ['biologia', 'science', /biologia|ciencias? biologicas?/], ['quimica', 'science', /quimica/], ['matematica', 'exact', /matematica/], ['estatistica', 'exact', /estatistica/], ['fisica', 'exact', /\bfisica/],
  ['jornalismo', 'communication', /jornalismo/], ['publicidade', 'communication', /publicidade(?: e propaganda)?|propaganda/], ['comunicacao', 'communication', /comunicacao(?: social)?|relacoes publicas|midias? (?:sociais|digitais)/],
  ['audiovisual', 'communication', /audiovisual|cinema|fotografia/], ['design', 'communication', /design(?: grafico| de produto)?(?! de interiores)/], ['moda', 'communication', /\bmoda\b/],
  ['letras', 'education communication', /\bletras\b/], ['pedagogia', 'education', /pedagogia|licenciatura\w*|magisterio/], ['historia', 'education', /(?<!(?:anos de|nossa|sua|uma|essa|esta|da|a) )\bhistoria\b(?! d[eao])|geografia|filosofia/],
  ['servico social', 'social', /servico social|ciencias? sociais|sociologia/], ['arquitetura', 'built', /arquitetura(?: e urbanismo)?|design de interiores|edificacoes/],
  ['turismo', 'hospitality', /turismo|hotelaria|gastronomia/], ['biblioteconomia', 'library', /biblioteconomia|arquivologia|museologia/],
].map(([id, fields, re]) => ({ id, fields: fields.split(' '), re: new RegExp('(?<![a-z])(?:' + re.source + ')(?![a-z])', 'g') }));

/** The courses a piece of text names: [{ id, fields }]. */
export function coursesIn(text) {
  let t = fold(text);
  const out = [];
  for (const c of COURSES) t = t.replace(c.re, (m) => { if (!out.includes(c)) out.push(c); return ' '.repeat(m.length); });
  return out;
}

// Words that say a course is asked for. "Informação" and "superior imediato" are not among them.
const STUDY = /(?<!\p{L})(?:cursando|graduand[oa]s?|graduad[oa]s?|gradua[cç][aã]o|gradua[cç][oõ]es|bachar\p{L}*|licenciatura|tecn[oó]log[oa]s?|matriculad[oa]s?|universit[aá]ri[oa]s?|escolaridade|(?:ensino|n[ií]vel|cursos?|forma[cç][aã]o) superior(?:es)?|superior (?:completo|incompleto|em|cursando|conclu\p{L}+)|estudantes? (?:d[eoa]s?|em)|acad[eê]mic[oa]s? (?:d[eoa]|em)|forma[cç][aã]o(?=\s*:| (?:em|nas? [aá]rea|completa|conclu\p{L}+|t[eé]cnica|acad[eê]mica|desejada|exigida))|cursos?(?:\(os\)|\(s\))?(?=\s*:| (?:d[eo] interesse|t[eé]cnicos?|de|em|na [aá]rea))|(?<!refer[eê]ncia |(?:com|d)[ao] )t[eé]cnic[oa] (?:em|completo)|estagi[aá]ri[oa]s? d[eoa])(?!\p{L})/iu;
// courses somebody may take there, or that the employer pays for
const NOT_ASKED = /desconto|conv[eê]nio|parceria|aux[ií]lio|incentivo|subs[ií]dio|reembolso|bolsas? (?:de (?:at[eé] )?\d|de estudos?|parcia|integra)|oferec|benef[ií]cio|acesso |plataforma|nossa universidade|universidade corporativa|treinamentos?|aprimorar|cursos? (?:livres?|r[aá]pidos?|complementares?|gratuit|online|de (?:capacita|aperfei|idiomas|ingl[eê]s|excel|atualiza))/i;
const ANY = /(?:qualquer|quaisquer|todos os|todas as) (?:cursos?|gradua[cç]|forma[cç]|[aá]reas? de forma[cç])|(?:cursando|curso|gradua[cç][aã]o|forma[cç][aã]o|superior)[^.;\n]{0,40} em (?:qualquer|diversas|todas as) [aá]reas?|cursos? diversos|independente(?:mente)? d[oae] (?:curso|[aá]rea|forma[cç])|aceitamos qualquer/i;
const NEAR = /afins?(?!\p{L})|correlat|(?:[aá]reas?|cursos?|forma[cç][oõ]es) (?:\p{L}+ )?(?:relacionad|similar|semelhant|equivalent|pr[oó]xim)|ou (?:similar|equivalente)|entre outr/iu;
// "Ou demais engenharias correlatas" opens the door to engineers only.
const ONLY_ENGINEERS = /engenharias? (?:e |ou )?(?:\p{L}+ )?(?:afins?|correlat\p{L}*|similar\p{L}*|relacionad\p{L}*)/giu;
const WISHED = /prefer[eê]nci|preferencialmente|desej[aá]ve|diferencia(?:l|is)|ser[aá] um diferencial|vantagem|priorit/i;

const INSISTS = /exigid|exig[eê]ncia|obrigat|necess[aá]ri|imprescind/i;

/** A line that holds courses and hardly anything else: "Engenharia Civil;", not "Experiência com gestão de pessoas". */
const bare = (s) => COURSES.reduce((t, c) => t.replace(c.re, ' '), fold(s)).replace(/\b(?:e|ou|em|de|da|do|areas?|afins|correlatas?|cursos?|superior|demais|outros|outras|similares|bacharelado|tecnologo|licenciatura)\b|[^a-z]+/g, '').length < 14;

/**
 * How an ad's courses fit the user's own: null when it names none, else { fit, quote, wish }.
 * fit: "yes", "near" (another course of the same field, and the ad takes those too) or "no"; wish: the ad only prefers its courses.
 */
export function courseFit(text, mine) {
  const own = coursesIn(mine);
  const said = fold(mine);
  if (!said) return null;
  const lines = [];
  let heading = false;                             // "Formação:" with the courses in the lines below it
  for (const s of sentences(text)) {
    const names = coursesIn(s);
    const cue = STUDY.test(s) && !NOT_ASKED.test(s);
    const list = heading && names.length > 0 && bare(s);
    if (cue && ANY.test(s)) return { fit: 'yes', quote: quoteAt(s, 0, 40), wish: false };
    if ((cue || list) && (names.length || fold(s).includes(said))) lines.push({ s, names });
    heading = (cue && !names.length && s.length < 90 && /:\s*$/.test(s)) || list;
  }
  if (!lines.length) return null;
  const at = (l, re) => { const m = re.exec(fold(l.s)); return quoteAt(l.s, m ? m.index : 0, m ? m.index + m[0].length : 20); };
  for (const l of lines) {
    if (fold(l.s).includes(said)) return { fit: 'yes', quote: quoteAt(l.s, fold(l.s).indexOf(said), fold(l.s).indexOf(said) + said.length), wish: false };
    const same = own.find((c) => l.names.includes(c));
    if (same) return { fit: 'yes', quote: at(l, new RegExp(same.re.source)), wish: false };
  }
  if (!own.length) return null;                    // a course this list does not know: nothing can be said
  const line = [...lines].sort((a, b) => b.names.length - a.names.length)[0];
  const open = lines.some((l) => NEAR.test(l.s.replace(ONLY_ENGINEERS, ' ')));
  const named = [...new Set(lines.flatMap((l) => l.names))];
  const akin = named.filter((c) => c.fields.some((f) => own.some((o) => o.fields.includes(f))));
  return { fit: open && akin.length * 2 >= named.length ? 'near' : 'no', quote: at(line, new RegExp(line.names[0].re.source)), wish: lines.every((l) => WISHED.test(l.s) && !INSISTS.test(l.s)) };
}

const TELLS = /(?:estud(?:o|ante de|ando)|curs(?:o|ando)|fa[cç]o|(?:me )?form(?:o|ei|ad[oa]|and[oa])(?: em)?|gradua(?:[cç][aã]o|nd[oa]|d[oa])(?: em)?|bacharel(?:ad[oa]|and[oa])?(?: em)?|faculdade de|superior em)\s+(?:o curso de |a faculdade de )?/giu;
/** The course that somebody's own words name: "Estudo Administração na universidade federal" -> "Administração". '' when they name none. */
export function courseSaid(words) {
  const text = String(words || '');
  for (const m of text.matchAll(TELLS)) {
    const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 60).split(/[.,;(\n]/)[0];
    const c = coursesIn(rest)[0];
    if (!c) continue;
    const hit = new RegExp('^' + c.re.source).exec(fold(rest));
    if (hit) return rest.slice(0, hit[0].length).trim();
  }
  return '';
}
