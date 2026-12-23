// Where a job is. Each country has a table of its towns, so that the distance to a job can be worked out without asking
// anyone, and its own way of writing a place: "Berlin-Mitte", "Campinas - SP".
import { fold } from './text.js';
import { TOWNS_DE } from './towns-de.js';
import { TOWNS_BR } from './towns-br.js';

const rows = (table) => table.split(';').map((r) => r.split(','));
const key = (s) => fold(s).replace(/['’`-]/g, ' ').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------------- Germany

const DE = (() => {
  const all = rows(TOWNS_DE).map(([name, lat, lon]) => ({ name, lat: +lat, lon: +lon }));
  const index = new Map();
  for (const t of all) index.set(fold(t.name), t);
  // "Frankfurt am Main" is also found as "Frankfurt", "Halle (Saale)" as "Halle": the larger town wins
  for (const t of all) {
    const short = fold(t.name.replace(/\s*\(.*$/, '').replace(/\s+(?:am|an|im|in|bei|ob|vor|auf)\s.*$/i, ''));
    if (!index.has(short)) index.set(short, t);
  }
  const foreign = { munich: 'münchen', cologne: 'köln', nuremberg: 'nürnberg', hanover: 'hannover', brunswick: 'braunschweig', frankfurt: 'frankfurt am main', dusseldorf: 'düsseldorf', duesseldorf: 'düsseldorf', muenchen: 'münchen', koeln: 'köln', nuernberg: 'nürnberg',
    // the names in Portuguese, Spanish and French
    munique: 'münchen', colonia: 'köln', nuremberga: 'nürnberg', nuremberge: 'nürnberg', hamburgo: 'hamburg', berlim: 'berlin', francoforte: 'frankfurt am main', francfort: 'frankfurt am main', estugarda: 'stuttgart',
    brema: 'bremen', lipsia: 'leipzig', dresda: 'dresden', dresde: 'dresden', friburgo: 'freiburg', ratisbona: 'regensburg', constanca: 'konstanz', augsburgo: 'augsburg', aquisgrano: 'aachen', brunsvique: 'braunschweig' };
  for (const [name, de] of Object.entries(foreign)) { const t = index.get(fold(de)); if (t) index.set(name, t); }
  return {
    all,
    label: (t) => t.name,
    country: /\b(germany|deutschland|bundesweit|deutschlandweit|deu|ger)\b|(?:^|[,(/|])\s*de\s*(?:$|[),/|])/i,
    elsewhere: /\b(austria|österreich|switzerland|schweiz|usa?|united states|united kingdom|uk|england|ireland|france|netherlands|belgium|luxembourg|luxemburg|poland|spain|italy|portugal|denmark|sweden|norway|czech\w*|canada|australia|brazil|india|singapore)\b/i,
    remote: /\bremote\b|home[\s-]?office|work from home|ortsunabhängig|deutschlandweit|bundesweit/i,
    big: new Set(all.slice(0, 80)),
    find(name) {
      let s = fold(name);
      if (!s) return null;
      if (index.has(s)) return index.get(s);
      s = s.replace(/^\d{5}\s+/, '').replace(/\s*\(.*$/, '').trim();
      if (index.has(s)) return index.get(s);
      const head = s.split(/\s*-\s*|\s+/)[0];                    // "Berlin-Mitte", "Hamburg Altona"
      return head.length > 3 && index.has(head) ? index.get(head) : null;
    },
    read(raw) {
      const towns = [];
      for (const part of raw.split(/[;,/|•·]|\s+(?:oder|or|und|and|&)\s+|\s-\s/i)) {
        const t = DE.find(part);
        if (t && !towns.includes(t)) towns.push(t);
      }
      return { towns, states: [], sure: true };
    },
  };
})();

// ---------------------------------------------------------------------------------- Brazil

export const STATES = {
  AC: 'Acre', AL: 'Alagoas', AM: 'Amazonas', AP: 'Amapá', BA: 'Bahia', CE: 'Ceará', DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás', MA: 'Maranhão', MG: 'Minas Gerais', MS: 'Mato Grosso do Sul', MT: 'Mato Grosso', PA: 'Pará',
  PB: 'Paraíba', PE: 'Pernambuco', PI: 'Piauí', PR: 'Paraná', RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RO: 'Rondônia', RR: 'Roraima', RS: 'Rio Grande do Sul', SC: 'Santa Catarina', SE: 'Sergipe', SP: 'São Paulo', TO: 'Tocantins',
};
const STATE_BY_NAME = new Map(Object.entries(STATES).map(([uf, name]) => [key(name), uf]));
/** "Minas Gerais" and "mg" are both MG. */
export const stateCode = (s) => { const k = key(s); return STATES[k.toUpperCase()] ? k.toUpperCase() : STATE_BY_NAME.get(k.replace(/^(?:estado d[eoa]|state of)\s+|\s+state$/g, '')) || ''; };

const BR = (() => {
  const all = rows(TOWNS_BR).map(([name, state, lat, lon]) => ({ name, state, lat: +lat, lon: +lon }));
  const index = new Map();                                       // several towns can share a name: largest first
  for (const t of all) { const k = key(t.name); if (index.has(k)) index.get(k).push(t); else index.set(k, [t]); }
  const plain = (s) => key(s).replace(/^(?:grande|greater|regiao (?:metropolitana )?d[eoa]|cidade d[eoa])\s+/, '').replace(/\s+(?:area|e regiao|metropolitan area|metropolitan region|city)$/, '');
  const named = (s) => index.get(key(s)) || index.get(plain(s)) || null;

  function read(raw) {
    const towns = [];
    const states = [];
    let last = null;                                             // the town that a state after it belongs to
    let sure = false;
    const add = (list) => { last = { list, at: towns.length }; if (towns.includes(list[0])) last.at = towns.indexOf(list[0]); else towns.push(list[0]); };
    const take = (part) => {
      const uf = stateCode(part);
      if (uf && last) {                                          // "Guarulhos, São Paulo" names one town, "Santa Luzia - MG" the one in Minas Gerais
        const t = last.list.find((x) => x.state === uf);
        if (t) { towns[last.at] = t; last = null; sure = true; return true; }
      }
      if (uf && part.length === 2) { states.push(uf); return true; }
      const list = named(part);
      if (list) { add(list); return true; }
      if (uf) { states.push(uf); return true; }
      return false;
    };
    for (const chunk of raw.split(/[;,/|•·()\n]|\s[-–]\s/)) {
      const part = chunk.trim();
      if (!part || take(part)) continue;
      for (const p of part.split(/\s+(?:ou|or|e|and|&)\s+|\s*-\s*(?=[A-Z]{2}$)/)) if (p.trim() && p.trim() !== part) take(p.trim());
    }
    return { towns: [...new Set(towns)], states, sure };
  }
  return {
    all, read,
    label: (t) => `${t.name} - ${t.state}`,
    country: /\bbra[sz]il\b|todo o (?:brasil|pa[ií]s)|territ[oó]rio nacional|\blatam\b|latin america|am[eé]rica latina|(?:^|[,(/|])\s*br\s*(?:$|[),/|])/i,
    elsewhere: /\b(argentina|bolivia|chile|colombia|costa rica|ecuador|m[eé]xico|panama|paraguay|peru|uruguay|venezuela|usa?|united states|estados unidos|canada|united kingdom|uk|england|ireland|portugal|spain|españa|france|germany|italy|netherlands|poland|romania|australia|india|singapore|japan|china|philippines|sri lanka|south africa)\b/i,
    remote: /\bremot[aeo]\b|home[\s-]?office|work from home|teletrabalho|anywhere/i,
    big: new Set(all.slice(0, 100)),
    find(name) { const r = read(String(name || '').replace(/^\s*\d{5}-?\d{3}\s*/, '')); return r.towns[0] || null; },
  };
})();

const LANDS = { de: DE, br: BR };
const land = (code) => LANDS[code] || DE;

// ---------------------------------------------------------------------------------- for every country

/** Names of the largest towns, as suggestions while typing. */
export const townNames = (n, country = 'de') => land(country).all.slice(0, n).map(land(country).label);

/** A town by its name, or null: { name, lat, lon }, in Brazil also { state }. */
export const findTown = (name, country = 'de') => land(country).find(name);
/** The name that tells a town from others of the same name: "Santa Luzia - MG". */
export const townLabel = (t, country = 'de') => land(country).label(t);

export function distanceKm(a, b) {
  const r = Math.PI / 180;
  const x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}

/** The towns around a point, largest first. */
export const townsWithin = (at, km, country = 'de') => land(country).all.filter((t) => distanceKm(at, t) <= km);

/**
 * What a location line says: the known towns in it, its states, whether it is in this country and whether it is remote.
 * `sure` is false when only a small town's name speaks for the country: there is a Buenos Aires in Pernambuco.
 */
export function readPlace(text, country = 'de') {
  const raw = String(text || '');
  const c = land(country);
  const named = c.country.test(raw);
  const abroad = c.elsewhere.test(raw) && !named;                // "Salem, United States" is not Salem in Baden
  const r = c.read(raw);
  const towns = abroad ? r.towns.filter((t) => c.big.has(t)) : r.towns;
  return {
    towns, states: abroad ? [] : r.states, remote: c.remote.test(raw),
    here: towns.length > 0 || named || (!abroad && r.states.length > 0),
    sure: named || (!abroad && r.states.length > 0) || (towns.length > 0 && (r.sure || towns.some((t) => c.big.has(t)))),
  };
}
