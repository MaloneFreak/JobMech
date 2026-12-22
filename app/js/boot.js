// Start-up: settles the language of the screens first, because the modules behind main.js use it as they load.
import { app, store } from './host.js';
import { pickLanguage, setLanguage, tr } from './i18n.js';

try {
  const [info, settings] = await Promise.all([app.info(), store.readJson('settings.json', {})]);
  // the tests run in English on every PC, unless they ask for another language
  await setLanguage(pickLanguage(settings && settings.uiLanguage, info.dev ? 'en' : info.locale));
  document.getElementById('boot-msg').textContent = tr('Starting JobMech');
} catch (e) { console.error(e); }          // English will do; main.js reports what is wrong
import('./main.js');
