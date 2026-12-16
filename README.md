# Poraba

Spletna aplikacija za iPhone, ki iz mesečnih PDF izpiskov OTP banke (Bank@Net) pokaže, kam gre denar.
Izpisek se prebere **samo na telefonu**. Ni strežnika in ni analitike, po prvem obisku pa deluje tudi brez povezave.

## Novo v 2.4

- **Več računov:** uvoziš lahko tudi izpiske kartice ali drugega računa v isti obliki. Prenosi med tvojimi računi (npr. »PRENOS NA KARTICO«) se izločijo iz porabe, ko je uvožen izpisek obeh strani za tisti mesec – nakupi s kartice pa štejejo. Imena računov urediš v Nastavitvah → Računi.
- **Kam gre denar, ki ga pošiljaš sebi:** Pregled in Nastavitve → Računi pokažeta končnico računa in znesek, da veš, kateri izpisek prenesti.
- **Med osebami (Flik):** takojšnja plačila osebam imajo svojo kategorijo (prilivi od oseb jo zmanjšajo).
- **Hitro razvrščanje:** po prejemnikih ali osebah z enim tapom, ali ena po ena.

## Novo v 2.3

- **Pregled → Obdobje in trendi:** zadnji 3/6/12 mesecev, letos, lani ali vse. Povprečna mesečna poraba, koliko ti ostane vsak mesec, samodejne ugotovitve (kaj raste, kaj pada, najdražji mesec), kategorije skozi čas z mini grafom in spremembo, največ porabe pri, največji posamezni stroški. Tapni kategorijo za podrobnosti po mesecih in seznam, kje je šel denar.
- Za zanesljive trende uvozi starejše izpiske (Bank@Net ima arhiv).

## Novo v 2.2

- Prenovljen izgled za iPhone: berljiva statusna vrstica, naslovi zaslonov, prosojen spodnji meni, ločila tisočic (1.234,56 €), urejene vrstice limitov in ponavljajočih stroškov, brez povečevanja zaslona pri vnosu.

## Novo v 2.1

- **Načrt** (nov zavihek): mesečni limiti po kategorijah, ponavljajoči stroški (naročnine, trajniki, stroški vodenja računa) z mesečnim in letnim zneskom, letni/občasni stroški, razdeljeni na mesece, in pregled oznak.
- **Prejemniki** (v zavihku Transakcije): kje porabiš največ; prejemnika lahko preimenuješ, z istim imenom pa več prejemnikov združiš.
- **V transakciji:** delitev med več kategorij, razdelitev na več mesecev in oznake (npr. »dopust«).
- **Razvrščanje s Claudom** (Nastavitve): kopiraj seznam nerazvrščenih prejemnikov, prilepi ga Claudu, njegov odgovor prilepi nazaj. Imena oseb, IBAN-i in reference se ne izvozijo.

## Posodobitev

V repozitoriju izberi **Add file → Upload files** in naloži **vse datoteke iz tega zipa**. Obstoječe se zamenjajo, nove se dodajo.
Ko aplikacijo naslednjič odpreš z internetom, se sama posodobi in enkrat ponovno naloži.

Prva objava, nastavitev GitHub Pages in namestitev na začetni zaslon gredo enako kot pri fazi 1:
**Settings → Pages → Deploy from a branch → main / (root)**, nato v Safariju **Deli → Dodaj na začetni zaslon**.

## Uporaba

1. **Uvoz:** izpisek iz Bank@Net/mBank@Net shrani v Datoteke, v zavihku **Uvoz** tapni **Izberi izpisek (PDF)**.
   - Aplikacija preveri, da se izide **začetno stanje + promet = končno stanje** in da se tekoče stanje ujema v vsaki vrstici. Če se ne, izpiska ne uvozi.
   - Že uvožene transakcije (isti ID transakcije) preskoči, zato ponovni uvoz istega izpiska ne podvoji ničesar.
   - Vsak uvoz lahko pod **Uvoženi izpiski** razveljaviš.
2. **Pregled:** poraba, prihodki in razlika za mesec, poraba po kategorijah ter poraba po mesecih. Tapni kategorijo, da vidiš njene transakcije.
3. **Razvrščanje:** tapni transakcijo in izberi kategorijo.
   - Kljukica **»Uporabi za vse transakcije …«** ustvari pravilo za tega prejemnika, ki velja zdaj in za prihodnje uvoze.
   - Brez kljukice velja izbira samo za to transakcijo. Ročna izbira ima vedno prednost pred pravili.
4. **Nastavitve:** kategorije, tvoja pravila, varnostna kopija (JSON), izvoz transakcij (CSV za Excel) in obnova iz kopije.

### Varnostna kopija

Podatki so samo v tem telefonu. Če aplikacijo odstraniš z začetnega zaslona ali izgubiš telefon, so izgubljeni.
Po vsakem uvozu zato v **Nastavitvah** izvozi kopijo in jo shrani v Datoteke ali iCloud Drive. Aplikacija te na to opomni.

### Kategorija »Prenosi na kartico«

Kategorija »Prenosi na kartico« (opis »PRENOS NA KARTICO«) privzeto šteje v porabo, ker se nakupi s te kartice na izpisku TRR ne vidijo.
Če gre za prenos na varčevalni račun, mu izberi kategorijo **Prenosi (ne šteje)**.

## Če se izpisek ne uvozi

Če banka spremeni obliko izpiska, odpri **Orodje za analizo postavitve** (povezava je pod Uvoz in v Nastavitvah).
Izvozi zamaskirano postavitev in jo pošlji Claudu, da posodobi razčlenjevalnik.

## Datoteke

| Datoteka | Namen |
|---|---|
| `index.html`, `app.js`, `style.css` | aplikacija |
| `parser.js` | razčlenjevalnik izpiska OTP banke |
| `categorize.js` | kategorije in pravila |
| `insights.js` | limiti, ponavljajoči stroški, prejemniki, delitve, trendi, izvoz za Claude |
| `db.js` | shranjevanje v IndexedDB na telefonu |
| `layout.js`, `pdfload.js` | branje PDF-ja |
| `analiza.html`, `analiza.js` | orodje za analizo postavitve |
| `sw.js`, `manifest.webmanifest`, ikone | delovanje brez povezave in namestitev |
| `pdf.min.js`, `pdf.worker.min.js` | Mozilla pdf.js 6.5.438 (legacy), licenca Apache 2.0 |
