// The countries the Radar covers. What differs from one to the next and is plain data stands here; the words of its
// ads are in match.js, its towns in places.js, its employers in companies.js and the way to its job boards in sources.js.
import { tr } from '../i18n.js';
export const COUNTRIES = {
  de: {
    code: 'de', name: 'Germany', in: tr('in Germany'), all: tr('all of Germany'), market: 'DE', language: 'de',
    sources: ['ba', 'arbeitnow', 'companies', 'adzuna', 'jsearch'],
    adzuna: 'https://www.adzuna.de',
    types: [
      { id: 'full', label: tr('Full-time') }, { id: 'part', label: tr('Part-time') }, { id: 'student', label: tr('Working student') }, { id: 'intern', label: tr('Internship') },
      { id: 'trainee', label: tr('Trainee') }, { id: 'apprentice', label: tr('Apprenticeship (Ausbildung)') }, { id: 'mini', label: tr('Mini-job') },
    ],
    visa: true, education: false,
    ui: {
      titles: tr('For example: Nurse, Accountant, Java developer'), place: tr('City or postal code'),
      also: tr('Other names for the same job, in German and English'), alsoHint: tr('German job boards use German titles, so names in both languages find more.'),
      never: tr('For example: sales, night shift'), lacks: tr('For example: driving licence, SAP'),
      wishes: tr('For example: I speak German at B1. At most 20 hours a week, at least €15 an hour. No sales, no night shifts.'), unknown: tr('Try the next larger town or a postal code.'),
    },
    ai: {
      boards: 'German job boards',
      words: 'in German, or in English where adverts in Germany use the English term',
      example: 'an "Enfermeira" or "Infirmière" is a "Pflegefachkraft" there',
      also: 'the German name if a title is English, the English one if it is German, the official German occupation, common variants. One to three words each, without gender markers, level words or contract words such as Werkstudent',
      types: 'full, part, student, intern, trainee, apprentice, mini. "student" only for someone enrolled at a university',
    },
  },
  br: {
    code: 'br', name: 'Brazil', in: tr('in Brazil'), all: tr('all of Brazil'), market: 'BR', language: 'pt', assumed: true,          // assumed: ads need not ask for the language, everybody there speaks it
    sources: ['gupy', 'companies', 'adzuna', 'jsearch'],
    adzuna: 'https://www.adzuna.com.br',
    types: [
      { id: 'full', label: tr('Employee (CLT)') }, { id: 'pj', label: tr('Contractor (PJ)') }, { id: 'intern', label: tr('Internship (estágio)') }, { id: 'trainee', label: tr('Trainee') },
      { id: 'apprentice', label: tr('Young apprentice (jovem aprendiz)') }, { id: 'temp', label: tr('Temporary') }, { id: 'part', label: tr('Part-time') },
    ],
    visa: false, education: true,
    ui: {
      titles: tr('For example: Enfermeiro, Analista financeiro, Desenvolvedor Java'), place: tr('City, for example Campinas - SP'),
      also: tr('Other names for the same job, in Portuguese and English'), alsoHint: tr('Brazilian job boards mostly use Portuguese titles, so names in both languages find more.'),
      never: tr('For example: vendas, telemarketing'), lacks: tr('For example: CNH, SQL avançado'), course: tr('For example: Administração'),
      wishes: tr('For example: Estudo à noite. Estágio só com bolsa acima de R$ 1.500. No máximo 30 horas por semana. Nada de vendas.'), unknown: tr('Write the city and its state, for example Santa Luzia - MG.'),
    },
    ai: {
      boards: 'Brazilian job boards',
      words: 'in Brazilian Portuguese, or in English where adverts in Brazil use the English term',
      example: 'a "Krankenschwester" is an "Enfermeira" there',
      also: 'the Brazilian Portuguese name if a title is in another language, the English one if Brazilian companies use it, common variants, and the two to five closest neighbouring fields that hire people with the same studies and experience for related work (for Compliance those are Governança, Prevenção a Fraudes, PLD and Controladoria). One to three words each, without gender markers, level words (júnior, pleno, sênior) or contract words such as estágio',
      types: 'full (CLT employee), pj (contractor), intern (estágio), trainee, apprentice (jovem aprendiz), temp, part. "intern" only for someone enrolled in a course',
    },
  },
};
export const CODES = Object.keys(COUNTRIES);
export const countryOf = (code) => COUNTRIES[code] || COUNTRIES.de;

/** How far somebody's education has got, in the steps Brazilian ads use. */
export const EDUCATION = [
  { id: 'medio', label: tr('Secondary school (ensino médio)'), rank: 1 },
  { id: 'tecnico', label: tr('Technical course (curso técnico)'), rank: 2 },
  { id: 'cursando', label: tr('At university now (superior cursando)'), rank: 3 },
  { id: 'superior', label: tr('University degree (superior completo)'), rank: 4 },
  { id: 'pos', label: tr('Postgraduate (pós-graduação)'), rank: 5 },
];
export const educationRank = (id) => (EDUCATION.find((e) => e.id === id) || { rank: 0 }).rank;
