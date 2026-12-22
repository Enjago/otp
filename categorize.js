// categorize.js – kategorije, privzeta in naučena pravila. Čista logika brez DOM-a.

// type: 'odhodek' (šteje v porabo), 'prihodek', 'investicija' (denar na stran – prikazan posebej, ni poraba), 'prenos' (ne šteje nikamor)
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
  { id: 'varcevanje', name: 'Varčevanje in investicije', type: 'investicija' },
  { id: 'prenosi', name: 'Prenosi (ne šteje)', type: 'prenos' },
];
// V kateri različici seznama je bila kategorija dodana (da ob nadgradnji ne vrnemo tistih, ki si jih izbrisal).
export const CAT_SINCE = { osebe: 2, varcevanje: 3 };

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

const toRules = (map, src) => Object.entries(map).flatMap(([cat, words]) =>
  words.map((w) => ({ id: `privzeto:${cat}:${w}`, op: 'vsebuje', value: w, cat, src })));

// Dodatne ključne besede (3.0). Uporabijo se šele, ko ne velja nobeno drugo pravilo, zato obstoječih razvrstitev ne spremenijo.
const EXTRA_WORDS = {
  hrana: ['E LECLERC', 'LECLERC', 'MAXI', 'MLINOTEST', 'PEKARNE', 'PEKARSTVO', 'PERUTNINA PTUJ', 'PANVITA', 'TRZNICA', 'BILLA', 'KAUFLAND', 'KONZUM', 'PLODINE', 'STUDENAC', 'EUROPROM', 'DELIKATESA', 'SPECIALIZIRANA PRODAJALNA ZIVIL', 'SUPERMARKET', 'MARKET'],
  gostinstvo: ['PICERIJA', 'PIZZA', 'GOSTISCE', 'BISTRO', 'BAR', 'PUB', 'KEBAB', 'BURGER', 'SUSHI', 'OKREPCEVALNICA', 'RESTAURANT', 'RISTORANTE', 'TRATTORIA', 'COFFEE', 'KAVA', 'SUBWAY', 'SLADOLED', 'GELATERIA', 'BOLT FOOD', 'EHRANA', 'CATERING', 'PIVNICA', 'VINOTEKA', 'MENZA'],
  avto: ['BENCINSKI SERVIS', 'CRODUX', 'TIFON', 'LUKOIL', 'AGIP', 'ARAL', 'MAXEN', 'ASFINAG', 'AUTOCESTA', 'AUTOCESTE', 'CESTNINA', 'VINJETA', 'PARKIRNINA', 'EASYPARK', 'PARKIRNA HISA', 'GARAZNA HISA', 'TEHNICNI PREGLED', 'TEHNICNI PREGLEDI', 'AVTOSERVIS', 'AVTO SERVIS', 'VULCO', 'PNEVMATIKE', 'AVTODELI', 'BARTOG', 'EURO PARKING'],
  dom: ['NAJEMNINA', 'UPRAVNIK', 'REZERVNI SKLAD', 'ENERGIJA PLUS', 'PLINOVODI', 'TOPLOTNA OSKRBA', 'POHISTVO', 'HARVEY NORMAN', 'MOMAX', 'XXXLUTZ', 'TOPDOM', 'JUB', 'VRTNARIJA', 'KALIA', 'VODOVODNO', 'CISTILNA NAPRAVA'],
  narocnine: ['HOT MOBIL', 'BOB', 'IZI MOBIL', 'AMAZON PRIME', 'SKYSHOWTIME', 'VOYO', 'AUDIBLE', 'OPENAI', 'CHATGPT', 'CLAUDE AI', 'ANTHROPIC', 'GITHUB', 'DROPBOX', 'ADOBE', 'CANVA', 'DEEZER', 'TIDAL', 'NAROCNINA'],
  nakupi: ['MASS', 'ALPINA', 'DEICHMANN', 'CCC', 'S OLIVER', 'RESERVED', 'SINSAY', 'MANGO', 'BERSHKA', 'PULL BEAR', 'STRADIVARIUS', 'TK MAXX', 'TCHIBO', 'NKD', 'KIK', 'ACTION', 'EMAG', 'EBAY', 'ZALANDO', 'ABOUT YOU', 'NOTINO', 'HARTLAUER', 'MLADINSKA KNJIGA', 'PAPIRNICA', 'CVETLICARNA', 'DROGERIE', 'DROGERIJA', 'SPORTINA', 'GIGASPORT', 'SPORTS DIRECT'],
  zdravje: ['BOLNISNICA', 'ZDRAVSTVO', 'FIZIOTERAPIJA', 'ORDINACIJA', 'KLINIKA', 'OKULIST', 'SANOLABOR'],
  zavarovanja: ['SAVA ZAVAROVALNICA', 'MERKUR ZAVAROVALNICA', 'WIENER STADTISCHE'],
  prosti: ['AGODA', 'EXPEDIA', 'EASYJET', 'LUFTHANSA', 'GETBYBUS', 'EVENTIM', 'MOJEKARTE', 'NINTENDO', 'XBOX', 'FITNES', 'FITNESS', 'KOPALISCE', 'SMUCISCE', 'MUZEJ', 'GLEDALISCE', 'KNJIZNICA', 'HOSTEL', 'CAMPING', 'KAMP', 'APARTMA', 'APARTMAJI'],
};

export const DEFAULT_RULES = [...toRules(DEFAULT_WORDS, 'privzeto'), ...toRules(EXTRA_WORDS, 'dodatno')];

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

// Normalizirane vrednosti pravil si zapomnimo – sicer jih ob vsaki spremembi računamo za vsako transakcijo znova.
const NEEDLES = new Map();
function needle(value) {
  let n = NEEDLES.get(value);
  if (n === undefined) {
    n = ` ${normText(value)} `;
    NEEDLES.set(value, n);
  }
  return n;
}

function ruleMatches(rule, tx, padded, key) {
  if (rule.op === 'je') return key === rule.value;
  if (rule.op === 'iban') return !!tx.cpIban && tx.cpIban === rule.value;
  if (rule.op === 'vsebuje') {
    const n = needle(rule.value);
    return n.length > 2 && padded.includes(n);
  }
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
  if (rule.src === 'privzeto' || rule.src === 'dodatno') return len;
  return { iban: 4000, je: 3000, regex: 2000, vsebuje: 1000 }[rule.op] + len;
}

// Vrne { cat, src, ruleId }. Vrstni red: ročna izbira, prenos med lastnimi uvoženimi računi, uporabnikova pravila,
// takojšnja plačila (Flik), vgrajena pravila, lasten prenos, banka, dodatne vgrajene besede.
export function categorize(tx, rules) {
  if (tx.manualCat) return { cat: tx.manualCat, src: 'rocno', ruleId: null };
  if (tx.internal) return { cat: 'prenosi', src: 'samodejno', ruleId: null };
  const padded = ` ${normText(searchText(tx))} `;
  const key = nameKey(tx.display);
  let bestUser = null;
  let bestDefault = null;
  let bestExtra = null;
  for (const r of rules) {
    if (!ruleMatches(r, tx, padded, key)) continue;
    if (r.src === 'privzeto') {
      if (!bestDefault || score(r) > score(bestDefault)) bestDefault = r;
    } else if (r.src === 'dodatno') {
      if (!bestExtra || score(r) > score(bestExtra)) bestExtra = r;
    } else if (!bestUser || score(r) > score(bestUser)) bestUser = r;
  }
  if (bestUser) return { cat: bestUser.cat, src: 'pravilo', ruleId: bestUser.id };
  if (tx.kind === 'takojsnje') return { cat: tx.own ? 'prenosi' : 'osebe', src: 'samodejno', ruleId: null };
  if (bestDefault) return { cat: bestDefault.cat, src: 'privzeto', ruleId: bestDefault.id };
  if (tx.own) return { cat: 'prenosi', src: 'samodejno', ruleId: null };
  if (tx.kind === 'banka') return { cat: 'banka', src: 'samodejno', ruleId: null };
  if (bestExtra && !(tx.amount > 0)) return { cat: bestExtra.cat, src: 'privzeto', ruleId: bestExtra.id };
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
