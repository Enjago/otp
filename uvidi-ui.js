// uvidi-ui.js – kartice: zakaj mesec odstopa, na kaj poglej, prihajajoča plačila, preverjanje podatkov, novosti.
import { h, money, signed, shortDate, plural, txWord, monthName, fmtDate, cap } from './dom.js';

// ---------- zakaj več ali manj kot običajno ----------
export function driversCard(d, { catName, onCat, monthsLabel }) {
  if (!d || !d.rows.length) return null;
  const up = Math.max(0, ...d.rows.map((r) => r.diff), d.rest);
  const down = Math.max(0, ...d.rows.map((r) => -r.diff), -d.rest);
  const span = up + down || 1;
  const zero = (down / span) * 100;
  const bar = (v) => h('span', { class: 'drv-track' },
    h('span', { class: `drv-bar ${v > 0 ? 'up' : 'down'}`, style: { left: `${v > 0 ? zero : zero - (-v / span) * 100}%`, width: `${Math.max(0.8, (Math.abs(v) / span) * 100)}%` } }),
    h('span', { class: 'drv-zero', style: { left: `${zero}%` } }));
  const why = (r) => {
    if (!r.who) return '';
    return r.diff > 0 ? ` · ${r.who.name} ${money(r.who.cur)}` : ` · manj pri ${r.who.name}`;
  };
  return h('div', { class: 'card' },
    h('h3', {}, d.diff >= 0 ? 'Zakaj več kot običajno' : 'Zakaj manj kot običajno'),
    h('p', { class: 'muted small' }, `Razlika do povprečja ${monthsLabel(d.n)} po kategorijah. Tapni za transakcije.`),
    h('div', { class: 'drv' },
      d.rows.map((r) => h('button', { class: 'drv-row', type: 'button', onclick: () => onCat(r.cat) },
        h('span', { class: 'drv-name' }, r.cat === null ? 'Nerazvrščeno' : catName(r.cat)),
        h('span', { class: `drv-val ${r.diff > 0 ? 'negt' : 'post'}` }, signed(r.diff)),
        bar(r.diff),
        h('span', { class: 'drv-sub muted' }, `Običajno ${money(r.avg)}${why(r)}`))),
      d.rest ? h('div', { class: 'drv-row static' }, h('span', { class: 'drv-name' }, 'Vse ostalo'), h('span', { class: 'drv-val' }, signed(d.rest)), bar(d.rest)) : null,
      h('div', { class: 'drv-total' }, h('span', {}, 'Skupaj'), h('span', {}, signed(d.diff))),
    ),
  );
}

// ---------- kaj je v mesecu še za urediti ----------
export function tasksCard(ym, tasks) {
  const name = monthName(ym).split(' ')[0];
  if (!tasks.length) return h('p', { class: 'alldone' }, h('span', { 'aria-hidden': 'true' }, '✓'), ` ${cap(name)} je urejen.`);
  return h('div', { class: 'card tasks' },
    h('h3', {}, `Uredi ${name}`),
    tasks.map((t) => h('button', { class: 'insight', type: 'button', dataset: { task: t.id }, onclick: t.go },
      h('span', { class: 'ins-icon warn', 'aria-hidden': 'true' }, t.icon),
      h('span', { class: 'ins-text' }, h('strong', {}, t.title), t.text ? h('span', { class: 'muted small block' }, t.text) : null),
      h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'))));
}

// ---------- kje je to, kar ostane ----------
export function leftCard(w, { ownName, balance = null, onAccount, onOwn, undecided = 0 }) {
  if (!w.income && !w.spend) return null;
  const sent = w.aside + w.others.reduce((a, x) => a + x.v, 0);
  const text = [w.left >= 0 ? `Od ${money(w.income)} prihodkov si porabil ${money(w.spend)} (${Math.round((w.spend / w.income) * 100)}\u00a0%).` : `Porabil si ${money(-w.left)} več, kot si dobil.`];
  if (w.account < 0 && sent > 0) text.push(w.left >= 0 ? `Na računu je vseeno ${money(-w.account)} manj, ker si ${money(sent)} dal na svoje druge račune.` : `Še ${money(sent)} si dal na svoje druge račune, zato je na računu ${money(-w.account)} manj.`);
  else if (w.account >= 0 && sent < 0) text.push(`Na račun si vzel ${money(-sent)} s svojih drugih računov.`);
  const row = (name, val, sub, onclick) => h(onclick ? 'button' : 'div', { class: 'leftrow', type: onclick ? 'button' : null, onclick },
    h('span', { class: 'leftname' }, name, sub ? h('span', { class: 'muted small block' }, sub) : null), h('span', { class: 'leftval' }, signed(val)));
  return h('div', { class: 'card' },
    h('h3', {}, w.left >= 0 ? 'Kje je to, kar je ostalo' : 'Od kod si vzel razliko'),
    h('p', { class: 'small' }, text.join(' ')),
    w.aside ? row(w.aside > 0 ? 'Na varčevanju' : 'Z varčevanja', w.aside) : null,
    w.others.map((x) => row(ownName(x.key, x.v), x.v, x.open ? (x.v > 0 ? 'Si ga tam porabil? Tapni in povej.' : '') : '', () => onOwn())),
    w.misc ? row('Drugi prenosi, ki ne štejejo', w.misc) : null,
    w.timing ? row('Plačano ali vrnjeno v drugem mesecu', w.timing) : null,
    row('Na uvoženih računih', w.account, balance ? `stanje ${shortDate(balance.date)}: ${money(balance.sum)}` : '', onAccount),
    h('div', { class: 'drv-total' }, h('span', {}, 'Ostane'), h('span', {}, signed(w.left))),
    undecided > 0 ? h('p', { class: 'muted small leftnote' }, `Od tega ${money(undecided)} ni zanesljivo: če si jih na drugem računu porabil, ti je v resnici ostalo ${money(w.left - undecided)}.`) : null,
  );
}

// ---------- na kaj poglej ----------
const ALERT = {
  dvojno: { icon: '2×', tone: 'warn', text: (a) => [h('strong', {}, 'Morda dvakrat zaračunano: '), `${a.name}, 2× ${money(a.amount)} (${a.t.date === a.other.date ? shortDate(a.t.date) : `${shortDate(a.other.date)} in ${shortDate(a.t.date)}`})`] },
  cena: { icon: '↑', tone: 'up', text: (a) => [h('strong', {}, 'Podražitev: '), `${a.name}, prej ${money(a.was)}, zdaj ${money(a.amount)} (${signed(a.yearly)} na leto)`] },
  novo: { icon: '↻', tone: 'info', text: (a) => [h('strong', {}, 'Nov ponavljajoči strošek: '), `${a.name}, ${money(a.amount)} (${money(a.yearly)} na leto)`] },
  velik: { icon: '!', tone: 'info', text: (a) => [h('strong', {}, 'Večji znesek kot običajno: '), `${a.name}, ${money(a.amount)} (običajno okoli ${money(a.usual)})`] },
};
export function alertsCard(list, { all, onAll, onOpen, onDone }) {
  if (!list.length) return null;
  const show = all ? list : list.slice(0, 3);
  return h('div', { class: 'card' },
    h('h3', {}, 'Na kaj poglej'),
    h('ul', { class: 'alerts' }, show.map((a) => h('li', {},
      h('button', { class: 'insight', type: 'button', onclick: () => onOpen(a) },
        h('span', { class: `ins-icon ${ALERT[a.type].tone}`, 'aria-hidden': 'true' }, ALERT[a.type].icon),
        h('span', { class: 'ins-text' }, ALERT[a.type].text(a))),
      h('button', { class: 'iconbtn small ok', type: 'button', 'aria-label': `V redu, ne kaži več: ${a.name}`, onclick: () => onDone(a) }, '✓')))),
    list.length > show.length ? h('button', { class: 'linkbtn small', type: 'button', onclick: onAll }, `Pokaži vse (${list.length})`) : null,
  );
}

// ---------- prihajajoča plačila ----------
export function upcomingCard(u, { catName, onOpen }) {
  if (!u.list.length) return null;
  let month = '';
  const rows = [];
  for (const x of u.list) {
    const m = x.date.slice(0, 7);
    if (m !== month) {
      month = m;
      const tot = u.list.filter((y) => y.date.startsWith(m)).reduce((a, y) => a + y.amount, 0);
      rows.push(h('li', { class: 'uphead' }, h('span', {}, monthName(m)), h('span', {}, money(tot))));
    }
    rows.push(h('li', {}, h('button', { class: 'uprow', type: 'button', onclick: () => onOpen(x) },
      h('span', { class: 'update' }, h('strong', {}, String(+x.date.slice(8, 10))), '.'),
      h('span', { class: 'upname' }, x.name, h('span', { class: 'muted small block' }, `${catName(x.cat)}${x.sure ? '' : ' · iz 2 plačil'}`)),
      h('span', { class: 'upamt' }, money(x.amount)))));
  }
  return h('div', { class: 'card' },
    h('h3', {}, 'Prihajajoča plačila'),
    h('p', { class: 'recsum' }, h('strong', {}, `okoli ${money(u.total)}`), h('span', { class: 'muted small' }, `od danes do ${fmtDate(u.end)}, ocena po preteklih plačilih`)),
    h('ul', { class: 'uplist' }, rows),
  );
}

// ---------- preverjanje podatkov ----------
export function integrityList(res, { accountName, onFix }) {
  if (!res.n) return null;
  const st = (n) => `${n} ${plural(n, 'izpisek', 'izpiska', 'izpiski', 'izpiskov')}`;
  const item = (state, text, extra, action) => h('li', { class: `chk ${state}` },
    h('span', { class: 'chk-icon', 'aria-hidden': 'true' }, { ok: '✓', warn: '!', err: '✗' }[state]),
    h('span', {}, text, extra ? h('span', { class: 'muted small block' }, extra) : null, action));
  const per = (b) => (b.periodFrom ? `${fmtDate(b.periodFrom)} – ${fmtDate(b.periodTo)}` : 'izpisek brez obdobja');
  return h('ul', { class: 'checks' },
    res.ok ? item('ok', res.ok === res.n ? `Vsi uvoženi izpiski (${res.n}) se ujemajo z banko do centa.` : `${st(res.ok)} od ${res.n} se ujema z banko do centa.`, 'Začetno stanje + shranjene transakcije = končno stanje.') : null,
    res.unknown ? item('warn', `${st(res.unknown)} ni mogoče preveriti.`, 'Uvoženi so bili samo deloma, ker so bile nekatere transakcije že uvožene.') : null,
    res.problems.map((p) => (p.type === 'vsota'
      ? item('err', `${accountName(p.account)}, ${per(p.batch)}: razlika ${signed(p.diff)}${p.lost ? `, ${p.lost === 1 ? 'manjka' : 'manjkajo'} ${txWord(p.lost)}` : ''}.`, 'Isti izpisek še enkrat uvozi – dodale se bodo samo manjkajoče transakcije.', h('button', { class: 'linkbtn small', type: 'button', onclick: onFix }, 'Na uvoz'))
      : item('warn', `${accountName(p.account)}: končno stanje ${fmtDate(p.prev.periodTo)} in začetno stanje ${fmtDate(p.batch.periodFrom)} se razlikujeta za ${signed(p.diff)}.`, 'Verjetno manjka vmesni izpisek ali pa ima banka popravek.'))),
  );
}

// ---------- novosti po posodobitvi ----------
export function newsBody(news) {
  const li = (t, x) => h('li', {}, h('strong', {}, t), x);
  const facts = [];
  if (news?.auto) facts.push(`Iz »Nerazvrščeno« v svojo kategorijo: ${txWord(news.auto)}.`);
  if (news?.freed) facts.push(`Pomotoma izločeno iz porabe kot prenos med računi: ${txWord(news.freed)}, skupaj ${money(news.freedSum)}. Zdaj šteje, zato je poraba v tistih mesecih višja.`);
  return [
    h('p', { class: 'muted' }, 'Tvoji podatki, kategorije in pravila so ostali.'),
    facts.length ? h('div', { class: 'hint col' }, h('p', {}, h('strong', {}, 'Kaj se je spremenilo v tvojih podatkih')), h('ul', { class: 'newsfacts' }, facts.map((f) => h('li', {}, f)))) : null,
    h('ul', { class: 'news' },
      li('Uredi mesec. ', 'Kratek seznam: brez kategorije, vrnjeni Fliki, drugi računi, drobni nakupi na črpalki.'),
      li('Kje je to, kar ostane. ', 'Na računu, na varčevanju ali na drugem tvojem računu.'),
      li('Zakaj odstopa mesec. ', 'Pregled pokaže, katere kategorije in kdo so razlog.'),
      li('Na kaj poglej. ', 'Dvojne bremenitve, podražitve naročnin, novi ponavljajoči stroški.'),
      li('Stanje na računih. ', 'V Pregledu in kot graf v Analizi, skupaj z matriko kategorija × mesec.'),
      li('Prihajajoča plačila. ', 'V Načrtu, od danes do konca naslednjega meseca.'),
      li('Razveljavi. ', 'Po vsaki spremembi se spodaj pokaže gumb.'),
      li('Iskanje ', 'brez šumnikov in po znesku: 23,50 ali >100. Z »Izberi« razvrstiš več transakcij naenkrat.'),
      li('Zgoraj desno ', 'sta Nastavitve in oko, ki skrije vse zneske.'),
    ),
  ];
}
