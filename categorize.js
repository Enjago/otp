// categorize.js – kategorije, privzeta in naučena pravila. Čista logika brez DOM-a.

// type: 'odhodek' (šteje v porabo), 'prihodek', 'prenos' (ne šteje nikamor)
export const DEFAULT_CATEGORIES = [
  { id: 'hrana', name: 'Hrana in trgovine', type: 'odhodek' },
  { id: 'gostinstvo', name: 'Restavracije in kava', type: 'odhodek' },
  { id: 'avto', name: 'Gorivo in avto', type: 'odhodek' },
  { id: 'dom', name: 'Stanovanje in energija', type: 'odhodek' },
  { id: 'narocnine', name: 'Telefon in naročnine', type: 'odhodek' },
  { id: 'nakupi', name: 'Nakupi in oblačila', type: 'odhodek' },
  { id: 'zdravje', name: 'Zdravje', type: 'odhodek' },
  { id: 'zavarovanja', name: 'Zavarovanja', type: 'odhodek' },
  { id: 'prosti', name: 'Prosti čas in potovanja', type: 'odhodek' },
  { id: 'gotovina', name: 'Gotovina', type: 'odhodek' },
  { id: 'kartice', name: 'Prenosi na kartico', type: 'odhodek' },
  { id: 'banka', name: 'Bančni stroški', type: 'odhodek' },
  { id: 'osebe', name: 'Med osebami (Flik)', type: 'odhodek' },
  { id: 'drugo', name: 'Drugo', type: 'odhodek' },
  { id: 'placa', name: 'Plača', type: 'prihodek' },
  { id: 'prihodki', name: 'Drugi prihodki', type: 'prihodek' },
  { id: 'prenosi', name: 'Prenosi (ne šteje)', type: 'prenos' },
];

// Privzete ključne besede (cele besede, brez šumnikov, velike črke).
const DEFAULT_WORDS = {
  hrana: ['MERCATOR', 'SPAR', 'INTERSPAR', 'HOFER', 'LIDL', 'TUS', 'ENGROTUS', 'JAGER', 'EUROSPIN', 'PEKARNA', 'MESNICA', 'KMETIJSKA ZADRUGA'],
  gostinstvo: ['MCDONALDS', 'MC DONALDS', 'BURGER KING', 'KFC', 'WOLT', 'GLOVO', 'RESTAVRACIJA', 'GOSTILNA', 'PIZZERIJA', 'PIZZERIA', 'KAVARNA', 'CAFFE', 'CAFE', 'STARBUCKS', 'SLASCICARNA'],
  avto: ['PETROL', 'OMV', 'MOL', 'SHELL', 'DARS', 'AMZS', 'AVTOPRALNICA', 'PARKIRISCE', 'PARKING', 'VULKANIZER'],
  dom: ['ELEKTRO', 'ENERGETIKA', 'PLINARNA', 'KOMUNALA', 'KOMUNALNO', 'VODOVOD', 'SNAGA', 'IKEA', 'MERKUR', 'BAUHAUS', 'OBI', 'JYSK', 'LESNINA', 'GEN I', 'ECE'],
  narocnine: ['A1', 'TELEMACH', 'TELEKOM', 'T 2', 'NETFLIX', 'SPOTIFY', 'DISNEY', 'HBO', 'YOUTUBE', 'APPLE COM', 'ICLOUD', 'GOOGLE', 'MICROSOFT', 'RTV'],
  nakupi: ['DM', 'MULLER', 'BIPA', 'ZARA', 'H M', 'DECATHLON', 'INTERSPORT', 'NEW YORKER', 'PEPCO', 'TEDI', 'AMAZON', 'ALIEXPRESS', 'TEMU', 'SHEIN', 'BIG BANG', 'MIMOVRSTE', 'HERVIS'],
  zdravje: ['LEKARNA', 'LEKARNE', 'ZOBOZDRAVNIK', 'ZOBNA', 'DENTAL', 'OPTIKA', 'ZDRAVSTVENI DOM'],
  zavarovanja: ['ZAVAROVALNICA', 'TRIGLAV', 'GENERALI', 'VZAJEMNA', 'GRAWE', 'ALLIANZ'],
  prosti: ['KINO', 'CINEPLEXX', 'KOLOSEJ', 'BOOKING', 'AIRBNB', 'RYANAIR', 'WIZZ', 'HOTEL', 'TERME', 'SLOVENSKE ZELEZNICE', 'NOMAGO', 'FLIXBUS', 'STEAM', 'PLAYSTATION'],
  gotovina: ['DVIG', 'BANKOMAT', 'BANKOMATU', 'ATM'],
  kartice: ['PRENOS NA KARTICO'],
  banka: ['PROVIZIJA', 'NADOMESTILO', 'STROSKI VODENJA', 'VODENJE RACUNA'],
  placa: ['PLACA', 'PLACE', 'SALA', 'REGRES', 'BOZICNICA'],
  prihodki: ['PRILIV NA RACUN', 'POVRACILO', 'VRACILO'],
};

export const DEFAULT_RULES = Object.entries(DEFAULT_WORDS).flatMap(([cat, words]) =>
  words.map((w) => ({ id: `privzeto:${cat}:${w}`, op: 'vsebuje', value: w, cat, src: 'privzeto' })),
);

// Velike črke, brez šumnikov, samo črke/števke, enojni presledki.
export function normText(s) {
  return (s || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

// Ključ prejemnika za naučena pravila: brez številk trgovin, referenc ipd.
export function nameKey(s) {
  return normText(s)
    .split(' ')
    .filter((tk) => tk && !/^\d+$/.test(tk) && (tk.match(/\d/g) || []).length < 4)
    .join(' ');
}

export function searchText(tx) {
  return [tx.display, tx.kind === 'kartica' ? '' : tx.name, tx.opis, tx.purpose].filter(Boolean).join(' ');
}

function ruleMatches(rule, tx, padded, key) {
  if (rule.op === 'je') return key === rule.value;
  if (rule.op === 'vsebuje') return padded.includes(` ${normText(rule.value)} `);
  if (rule.op === 'regex') {
    try {
      return new RegExp(rule.value, 'i').test(searchText(tx));
    } catch {
      return false;
    }
  }
  return false;
}

function score(rule) {
  const len = (rule.value || '').length;
  if (rule.src === 'privzeto') return len;
  return { je: 3000, regex: 2000, vsebuje: 1000 }[rule.op] + len;
}

// Vrne { cat, src, ruleId }. Vrstni red: ročna izbira, prenos med lastnimi uvoženimi računi, uporabnikova pravila,
// takojšnja plačila (Flik), vgrajena pravila, lasten prenos, banka.
export function categorize(tx, rules) {
  if (tx.manualCat) return { cat: tx.manualCat, src: 'rocno', ruleId: null };
  if (tx.internal) return { cat: 'prenosi', src: 'samodejno', ruleId: null };
  const padded = ` ${normText(searchText(tx))} `;
  const key = nameKey(tx.display);
  let bestUser = null;
  let bestDefault = null;
  for (const r of rules) {
    if (!ruleMatches(r, tx, padded, key)) continue;
    if (r.src === 'privzeto') {
      if (!bestDefault || score(r) > score(bestDefault)) bestDefault = r;
    } else if (!bestUser || score(r) > score(bestUser)) bestUser = r;
  }
  if (bestUser) return { cat: bestUser.cat, src: 'pravilo', ruleId: bestUser.id };
  if (tx.kind === 'takojsnje') return { cat: tx.own ? 'prenosi' : 'osebe', src: 'samodejno', ruleId: null };
  if (bestDefault) return { cat: bestDefault.cat, src: 'privzeto', ruleId: bestDefault.id };
  if (tx.own) return { cat: 'prenosi', src: 'samodejno', ruleId: null };
  if (tx.kind === 'banka') return { cat: 'banka', src: 'samodejno', ruleId: null };
  return { cat: null, src: 'brez', ruleId: null };
}

// Posodobi kategorijo vsem transakcijam; vrne seznam spremenjenih.
export function applyRules(txs, rules) {
  const changed = [];
  for (const tx of txs) {
    const r = categorize(tx, rules);
    if (tx.cat !== r.cat || tx.catSrc !== r.src || tx.ruleId !== r.ruleId) {
      tx.cat = r.cat;
      tx.catSrc = r.src;
      tx.ruleId = r.ruleId;
      changed.push(tx);
    }
  }
  return changed;
}

export function allRules(userRules) {
  return [...userRules, ...DEFAULT_RULES];
}
