// Employers whose job pages are read directly, through the public feeds of the systems they recruit with. Checked in
// December 2026: each had open jobs in the country it is listed under. The user can follow more by pasting the address
// of a career page.

const LIST = { de: {
  greenhouse: 'adyen auto1group autoscout24 bitpanda celonis commercetools contentful flix grover hellofresh helsing immoscout24 ionos isaraerospace n26 raisin scout24 solarisbank staffbase sumup traderepublicbank trivago wolt',
  lever: 'finn',
  ashby: 'babbel billie black-forest-labs deepl egym enpal holidu mollie moss n8n ostrom parloa pliant qonto statista tacto upvest',
  smartrecruiters: 'ABOUTYOUGmbH Accor AccorHotel AFRY BoschGroup brainlab Continental DeliveryHero HMGroup omio Primark RolandBerger SAPITBusinessSysteme scalablegmbh sixt vattenfall',
  personio: '1komma5grad careloop carbmee chrono24 cloover ottonova personio thermondo westwing',
}, br: {
  greenhouse: 'adyen airbnb arcoeducacao brex btgpactual c6bank databricks datadog ebanx elastic gitlab gympass inter mongodb monks quintoandar rdstation stone sumup twilio vtex wildlifestudios xpinc',
  lever: 'ciandt loadsmart swile xsolla',
  ashby: 'belvo nubank tako',
  smartrecruiters: 'Accor AccorHotel BoschGroup Continental Endava Eurofins Experian Freshworks LinkedIn3 NielsenIQ SGS Talan TURNERTOWNSEND Ubisoft2 Wise',
} };

const NAMES = {
  adyen: 'Adyen', auto1group: 'AUTO1 Group', autoscout24: 'AutoScout24', bitpanda: 'Bitpanda', celonis: 'Celonis', commercetools: 'commercetools', contentful: 'Contentful', flix: 'Flix', grover: 'Grover', hellofresh: 'HelloFresh', helsing: 'Helsing', immoscout24: 'ImmoScout24', ionos: 'IONOS', isaraerospace: 'Isar Aerospace', n26: 'N26', raisin: 'Raisin', scout24: 'Scout24', solarisbank: 'Solaris', staffbase: 'Staffbase', sumup: 'SumUp', traderepublicbank: 'Trade Republic', trivago: 'trivago', wolt: 'Wolt',
  finn: 'FINN', babbel: 'Babbel', billie: 'Billie', 'black-forest-labs': 'Black Forest Labs', deepl: 'DeepL', egym: 'EGYM', enpal: 'Enpal', holidu: 'Holidu', mollie: 'Mollie', moss: 'Moss', ostrom: 'Ostrom', parloa: 'Parloa', pliant: 'Pliant', qonto: 'Qonto', statista: 'Statista', tacto: 'Tacto', upvest: 'Upvest',
  '1komma5grad': '1KOMMA5°', careloop: 'Careloop', carbmee: 'Carbmee', chrono24: 'Chrono24', cloover: 'Cloover', ottonova: 'ottonova', personio: 'Personio', thermondo: 'Thermondo', westwing: 'Westwing',
  airbnb: 'Airbnb', arcoeducacao: 'Arco Educação', brex: 'Brex', btgpactual: 'BTG Pactual', c6bank: 'C6 Bank', databricks: 'Databricks', datadog: 'Datadog', ebanx: 'EBANX', elastic: 'Elastic', gitlab: 'GitLab', gympass: 'Wellhub', inter: 'Inter', mongodb: 'MongoDB', monks: 'Monks', quintoandar: 'QuintoAndar', rdstation: 'RD Station', stone: 'Stone', twilio: 'Twilio', vtex: 'VTEX', wildlifestudios: 'Wildlife Studios', xpinc: 'XP Inc.',
  ciandt: 'CI&T', loadsmart: 'Loadsmart', swile: 'Swile', xsolla: 'Xsolla', belvo: 'Belvo', nubank: 'Nubank', tako: 'Tako',
  BoschGroup: 'Bosch', AccorHotel: 'Accor', LinkedIn3: 'LinkedIn', TURNERTOWNSEND: 'Turner & Townsend', Ubisoft2: 'Ubisoft',
};
export const companyName = (slug) => NAMES[slug] || slug;

/** The built-in employers of each country, as { system, slug }. */
export const BOARDS = Object.fromEntries(Object.entries(LIST).map(([country, list]) => [country, Object.entries(list).flatMap(([system, slugs]) => slugs.split(' ').map((slug) => ({ system, slug })))]));

const PATTERNS = [
  ['greenhouse', /(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_board\?for=)?([\w-]+)/i],
  ['lever', /jobs(?:\.eu)?\.lever\.co\/([\w-]+)/i],
  ['ashby', /jobs\.ashbyhq\.com\/([\w.%-]+)/i],
  ['smartrecruiters', /(?:careers|jobs)\.smartrecruiters\.com\/([\w-]+)/i],
  ['personio', /([\w-]+)\.jobs\.personio\.(?:de|com)/i],
  ['recruitee', /([\w-]+)\.recruitee\.com/i],
];

/** The feed behind the address of a career page: { system, slug }, or null when the system is not one that can be read. */
export function boardFromUrl(url) {
  for (const [system, re] of PATTERNS) {
    const m = re.exec(String(url || ''));
    if (m && !/^(www|embed|api|app|careers?|jobs)$/i.test(m[1])) return { system, slug: decodeURIComponent(m[1]) };
  }
  return null;
}
