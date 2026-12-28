// The language of the app's own screens. It has nothing to do with the language of a CV or a letter: that follows the
// posting (doclang.js), and what goes to the AI as an instruction always stays English.
//
// English is written in the code itself, inside tr(). Another language is one file in js/i18n with the English text as
// the key. A text without a translation is shown in English and remembered in `missing`, which the tests look at.
//
//   tr('Save')                      tr`Version ${v} is available`   ->  key "Version {0} is available"
//   tr('Open||a requirement')       the part after || tells two meanings of one English word apart and is never shown
//
// The language is set once by boot.js, before any screen is loaded, so tr() also works in constants. To change it, save
// the setting and load the page again.

export const UI_LANGUAGES = [
  { id: 'en', name: 'English', locale: 'en-GB', forAi: 'English' },
  { id: 'pt', name: 'Português (Brasil)', locale: 'pt-BR', forAi: 'Brazilian Portuguese', load: () => import('./i18n/pt.js') },
];

let current = UI_LANGUAGES[0];
let texts = null;
export const missing = new Set();

/** The language to start with: the user's choice, else the one Windows uses, else English. */
export function pickLanguage(choice, windows) {
  const short = String(windows || '').slice(0, 2).toLowerCase();
  return (UI_LANGUAGES.find((l) => l.id === choice) || UI_LANGUAGES.find((l) => l.id === short) || UI_LANGUAGES[0]).id;
}

export async function setLanguage(id) {
  current = UI_LANGUAGES.find((l) => l.id === id) || UI_LANGUAGES[0];
  texts = current.load ? (await current.load()).default : null;
  document.documentElement.lang = current.locale;
}

export const uiLang = () => current.id;
/** For dates and numbers on the screens. */
export const locale = () => current.locale;
/** What the AI is told to use for the things only the user reads: questions, notes, remarks. */
export const userLanguage = () => current.forAi;

const fill = (text, values) => (values.length ? text.replace(/\{(\d+)\}/g, (m, i) => (i in values ? String(values[i]) : m)) : text);

export function tr(text, ...values) {
  const key = Array.isArray(text) ? text.reduce((all, part, i) => (i ? `${all}{${i - 1}}${part}` : part), '') : String(text == null ? '' : text);
  let out = key;
  if (texts && key) {
    if (Object.hasOwn(texts, key)) out = texts[key];
    else missing.add(key);
  }
  return fill(out === key ? key.replace(/\|\|.*$/s, '') : out, values);
}

/** A name in the middle of a sentence: "German" stays as it is, "Alemão" becomes "alemão". */
export const inline = (name) => (current.id === 'pt' ? name.charAt(0).toLowerCase() + name.slice(1) : name);

// ---------------------------------------------------------------------------------- messages from JobMech.exe

// The program reports problems in English. Those with a name inside are recognised by the text around it.
const HOST_PATTERNS = [
  '"{0}" is open in another program. Close it and save again.',
  'Another program is using the file "{0}" at the moment. Try again in a few seconds.',
  'The file could not be saved: {0}',
  'The data could not be copied: {0}',
  'The daily backup could not be written: {0}',
  'The data could not be replaced, so everything is as it was before: {0}',
  'The data could not be replaced: {0} Your earlier data is in the file {1}',
  '{0} forwards to another address, and the saved key is not sent there. Check the address in Settings.',
  'The connection to {0} was interrupted. {1}',
  'This API key was saved for {0} and will not be sent to {1}.',
  'Could not reach {0}. Check your internet connection.',
  'Nothing is answering at {0}. Is the local AI app running?',
  'Could not connect to {0}. Check your internet connection or firewall.',
  'A secure connection to {0} could not be established.',
  'Network error talking to {0}: {1}',
].map((key) => ({ key, re: new RegExp('^' + key.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\d\}/g, '(.+?)') + '$', 's') }));

export function fromHost(message) {
  const text = String(message || '');
  if (!texts) return text;
  if (Object.hasOwn(texts, text)) return texts[text];
  for (const p of HOST_PATTERNS) {
    const m = p.re.exec(text);
    if (m) return fill(texts[p.key] || p.key, m.slice(1));
  }
  return text;
}
