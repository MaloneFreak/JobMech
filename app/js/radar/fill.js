// Fills in a search from what JobMech already knows: the CV, the confirmed facts and the known gaps in the memory, the
// personal details, and the jobs the user applied for or saved. The AI proposes, fixed rules decide what of it goes
// into the form (profile.js), and the user sees what changed before anything is saved.
import { state } from '../store.js';
import { readiness } from '../ai/client.js';
import { proposeSearch } from '../ai/pipeline.js';
import { radar } from './engine.js';
import { countryOf } from './countries.js';
import { gradeLabel } from './grades.js';
import { typeLabel, normalizeProfile, fromDetails, fillIn } from './profile.js';
import { findTown, townLabel } from './places.js';
import { geocode } from './sources.js';
import { fold, cleanTitle, escapeRe } from './text.js';
import { tr } from '../i18n.js';

/**
 * Titles of the jobs the user went for in a country, the latest first: applications and saved ads. What somebody does
 * says as much as a CV about what they want. Applications in other countries count only when there is nothing else.
 */
export function wentFor(country, max = 12) {
  const { market } = countryOf(country);
  const apps = (only) => state.apps.filter((a) => !only || a.country === market).map((a) => ({ title: a.title, at: a.createdAt }));
  const saved = radar.all[country].jobs.filter((j) => j.status === 'saved' && !j.appId).map((j) => ({ title: j.title, at: j.foundAt }));
  const here = [...apps(true), ...saved];
  const seen = new Set([fold(tr('Untitled application'))]);
  return (here.length ? here : apps(false)).sort((a, b) => String(b.at).localeCompare(String(a.at))).map((x) => cleanTitle(x.title))
    .filter((t) => { const k = fold(t); if (!k || seen.has(k)) return false; seen.add(k); return true; }).slice(0, max);
}

/**
 * Takes out of a proposal what the memory speaks against: skills it lists as a known gap, unless the CV or a confirmed
 * fact names them too, and words to avoid that are only a gap or a job the user went for. Not knowing something is no
 * reason to hide its ads; what the user wrote in the wishes is.
 */
export function screened(o, { story = '', facts = [], gaps = [] }, { went = [], wishes = '' } = {}) {
  const names = (text, words) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(fold(words))}(?![\\p{L}\\p{N}])`, 'u').test(text);
  const lacks = fold(gaps.join('\n'));
  const shown = fold([story, ...facts.map((f) => f.fact || f.a)].join('\n'));
  const chosen = fold(went.join('\n'));
  const words = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()) : []);
  return {
    ...o,
    skills: words(o.skills).filter((s) => !names(lacks, s) || names(shown, s)),
    never: words(o.never).filter((w) => names(fold(wishes), w) || (!names(lacks, w) && !names(chosen, w))),
  };
}

/** What the form already says, in words for the AI. For a search that is proposed anew, only what stays as it is. */
function said(p, redo) {
  const land = countryOf(p.country);
  return [
    ...(redo ? [] : [
      p.titles.length ? 'Jobs: ' + p.titles.join(', ') : '',
      p.levels.length ? 'Career level: ' + p.levels.map(gradeLabel).join(', ') : '',
      p.types.length ? 'Kind of job: ' + p.types.map((t) => typeLabel(t, land.code)).join(', ') : '',
    ]),
    p.places.length ? 'Place: ' + p.places.map((x) => x.name).join(', ') : '',
    p.anywhere ? `Anywhere in ${land.name}, I would move` : '',
    p.remote ? 'Remote jobs too' : '',
    p.maxHours ? `At most ${p.maxHours} hours a week` : '',
    p.wishes,
  ].filter(Boolean).join('\n');
}

/** A town as the Radar can use it, or '' when it is not in the country. */
async function knownPlace(name, country, signal) {
  const s = typeof name === 'string' ? name.trim() : '';
  if (!s) return '';
  const t = findTown(s, country);
  if (t) return townLabel(t, country);
  return country === 'de' && await geocode(s, signal).catch(() => null) ? s : '';
}

/**
 * Reads what is known about the user and proposes a search. Returns
 *   onto(profile)  the profile with the proposal in it. Called when the answer is there, so that nothing the user
 *                  typed in the meantime gets lost
 *   why            the AI's reason, in the user's language
 *   lack           why the AI could not be asked; the personal details are used all the same
 *   setup          true when an AI engine still has to be set up
 */
export async function readBackground(profile, { redo = false, signal, onStatus } = {}) {
  const p = normalizeProfile(profile);
  const own = fromDetails(p.country, state.profile);
  const went = wentFor(p.country);
  const ready = await readiness();
  const known = state.memory.story.trim().length >= 80 || state.memory.facts.length || went.length || p.wishes || p.titles.length;
  const lack = !ready.ok ? ready.reason : known ? '' : tr('JobMech knows nothing about your work yet. Add your CV under Memory.');
  if (lack) return { lack, setup: !ready.ok, why: '', onto: (now) => fillIn(now, {}, { own }) };
  const o = screened(await proposeSearch(said(p, redo), { country: p.country, went, signal, onStatus }), state.memory, { went, wishes: p.wishes });
  const place = p.places.length || p.anywhere ? '' : await knownPlace(o.place, p.country, signal);
  return {
    lack: '', setup: false, why: typeof o.why === 'string' ? o.why.replace(/\s+/g, ' ').trim().slice(0, 400) : '',
    onto: (now) => fillIn(now, { ...o, place }, { own, redo }),
  };
}
