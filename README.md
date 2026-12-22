# Poraba

Spletna aplikacija za iPhone, ki iz mesečnih PDF izpiskov OTP banke (Bank@Net) pokaže, kam gre denar.
Izpisek se prebere **samo na telefonu**. Ni strežnika in ni sledenja, po prvem obisku pa deluje tudi brez povezave.

## Novo v 3.1

- **Uredi mesec:** kratek seznam na Pregledu, kaj v mesecu še manjka. Ko je prazen, piše »✓ November je urejen«.
- **Vračila:** kupil si za druge, oni so ti vrnili s Flikom. Priliv z enim tapom povežeš z nakupom in šteje samo tvoj del – v kategoriji in mesecu nakupa, tudi če je denar prišel mesec kasneje. Če se ne spomniš več, vse prilive meseca odšteješ kar od kategorije.
- **Kje je to, kar je ostalo:** »Ostane« je razdeljeno na uvožene račune, varčevanje in druge tvoje račune. Vrstice se vedno seštejejo v »Ostane«.
- **Varčujem ali porabljam?** Za vsak svoj drug račun (tudi Flik samemu sebi) določiš, ali je to varčevanje ali poraba. Velja za nazaj in naprej, spremeniš v **Nastavitve → Računi**.
- **Drobni nakupi na črpalki** (npr. MOL do 20 €) gredo v svojo kategorijo, večji ostanejo gorivo.
- **Nova kategorija** kar med razvrščanjem (»+ Nova«).
- En izjemen mesec ni več »rast za 635 %«, ampak »enkratno«. Kategorije, kjer si dobil nazaj več, kot si dal, nimajo več nesmiselnih odstotkov. Ugotovitev je manj.

## Novo v 3.0

**Pregled odgovori, ne samo pokaže**

- **Zakaj več ali manj kot običajno:** razlika do povprečja prejšnjih 6 mesecev, razdeljena po kategorijah, z glavnim krivcem. Vrstice se seštejejo v celotno razliko.
- **Na kaj poglej:** morda dvakrat zaračunano, podražitev naročnine, nov ponavljajoči strošek, nenavadno velik znesek. S kljukico ga skriješ.
- **Stanje na računih** ob koncu meseca.

**Analiza**

- **Matrika kategorije × meseci** s seštevki; močnejša barva pomeni, da je bil mesec za to kategorijo dražji kot običajno. Tap na celico filtrira kategorijo in mesec.
- **Graf stanja na računih** po dnevih, z najnižjo točko.
- Vrstica za hiter skok na graf. Graf, ki si se ga dotaknil, ob filtriranju ostane na mestu.
- Obdobji **24 mesecev** in **5 let** (ko je podatkov dovolj).

**Načrt**

- **Prihajajoča plačila** od danes do konca naslednjega meseca.
- Limite izpolniš z običajno porabo (mediana zadnjih 6 mesecev) in jih popraviš.

**Varčevanje in investicije** so nova vrsta kategorije: ne štejejo v porabo, prikažejo se posebej kot »na stran«. Za svoj varčevalni račun jih določiš v **Nastavitve → Računi → Varčujem ali porabljam?**

**Hitrejše delo**

- **Razveljavi** po vsaki spremembi: kategorija, pravilo, limit, uvoz, izbris, obnova iz kopije.
- **Izberi** v Transakcijah: kategorija ali oznaka za več transakcij naenkrat.
- **Iskanje** brez šumnikov (`crpalka`) in po znesku: `23,50`, `610`, `>100`, `<20`, `50-100`.
- **Gumb nazaj** te vrne na isto mesto, zavihki si zapomnijo, kje si bil.
- **Predlog kategorije** pri hitrem razvrščanju, naučen iz tvojih dosedanjih razvrstitev (samo na telefonu).
- Približno 160 dodatnih vgrajenih ključnih besed. Uporabijo se samo tam, kjer kategorije še ni.
- **Oko** zgoraj desno skrije vse zneske. **Nastavitve** so zdaj tam, ne več v spodnjem meniju.

**Popravljene napake**

- Dva enaka prenosa na svoje račune in en sam priliv: iz porabe sta izpadla oba, čeprav je bil drugi pravi odliv. Zdaj en priliv pojasni en odliv.
- Dve vrstici izpiska z istim ID-jem banke: ostala je samo ena. Zdaj ostaneta obe. **Nastavitve → Preverjanje podatkov** vsak uvožen izpisek primerja z začetnim in končnim stanjem banke.
- Enter v polju transakcije je zaprl okno in zavrgel spremembe.
- Sporočila o napaki so bila skrita za odprtim oknom.
- Kazalec je med iskanjem skakal na konec.
- Dolžine vrstic v grafih kategorij in prejemnikov niso bile primerljive.
- Če shranjevanje ne uspe, zaslon ne kaže več nečesa, kar ni shranjeno.
- Poškodovana varnostna kopija ne more več zamenjati dobrih podatkov.
- Kopija, izvožena po polnoči, ima pravi datum.
- Posodobitev ne briše več predpomnilnikov drugih aplikacij na istem naslovu github.io.

### Posodobitev na 3.0

1. V 2.6 najprej izvozi varnostno kopijo (**Nastavitve → Izvozi varnostno kopijo**).
2. Naloži datoteke na GitHub in odpri aplikacijo z internetom. Posodobi se sama in pokaže, kaj se je spremenilo v tvojih podatkih.
3. Odpri **Nastavitve → Preverjanje podatkov**.

Oblika shranjenih podatkov je združljiva z 2.6, zato se lahko vrneš na prejšnjo različico.

## Novo v 2.6 – zavihek Analiza

Zavihek **Analiza** je interaktivna nadzorna plošča:

- **Navzkrižno filtriranje in drill-down:** tapni stolpec, kategorijo, prejemnika, dan v tednu ali dan v koledarju – filtrirajo se vsi grafi, KPI-ji in seznam transakcij. Aktivni filtri so v vrstici na vrhu (× jih odstrani). Tap na transakcijo odpre podrobnosti.
- **Poraba po mesecih in napoved:** napoved za naslednje 3 mesece (mediana zadnjih 6 mesecev, razpon 25.–75. percentil), ocena do konca leta in primerjava z lanskim letom. Če je zadnji izpisek delen, oceni še cel mesec.
- **Denarni tok (waterfall):** prihodki → kategorije → ostane.
- **Kategorije skozi čas (small multiples):** mini trend za vsako kategorijo s spremembo zadnjih 3 mesecev.
- **Prejemniki (Pareto):** koliko prejemnikov naredi 80 % porabe, razredi ABC in krivulja.
- **Kdaj porabiš:** povprečje po dnevih v tednu, ritem meseca (do katerega dne porabiš polovico) in koledar porabe po dnevih.
- Obdobje in račun izbereš zgoraj. Pod vsakim grafom je **Podatki v tabeli**.

## Novo v 2.5

- **Izpiski kartice se preberejo pravilno:** številka računa (IBAN) in mesec se razbereta iz glave »ŠT. … ZA NOVEMBER 2026«. Nakupi s kartico, ki jih banka knjiži kot »OTP BANKA D.D.«, niso več »Bančni stroški« – prikaže se trgovec (npr. youtube.com) in se razvrsti po njem. Že uvoženi podatki se ob prvem zagonu popravijo samodejno (izvirnik ostane shranjen); provizije in nadomestila ostanejo bančni stroški.
- **Stare izpiske kartice dodeli računu:** izpiski kartice, uvoženi pred 2.5, nimajo računa. V **Nastavitve → Računi → Izpiski brez računa** jih označi, izberi račun (npr. »Račun ••••1234 · PRENOS NA KARTICO«) in tapni **Dodeli račun**. Potem se prenosi z glavnega računa na kartico ne štejejo dvakrat. Pred tem izvozi varnostno kopijo.
- **Več izpiskov naenkrat:** v Uvozu jih označiš več hkrati (npr. vseh 12 mesecev). Berejo se drug za drugim, poročilo pokaže vrstico za vsak izpisek, uvozijo se vsi naenkrat.
- **Izbira računa:** če izpisek nima IBAN-a v glavi, aplikacija vpraša, kateri račun je to (ponudi račune, na katere nakazuješ, ali vpišeš IBAN). Lahko mu daš ime, npr. »Kartica«.
- **Manjkajoči izpiski:** Uvoz pokaže, za katere mesece posameznega računa še nimaš izpiska (pri kartici od prvega meseca, ko si nanjo nakazal denar). Tekoči mesec se ne šteje.
- **Prilepi izpisek (iz bližnjice):** izpisek iz Bank@Net pošlješ v Porabo brez shranjevanja v Datoteke (glej spodaj).
- **Zanesljivost na iPhonu:** aplikacija se ne naloži znova sredi uvoza (nova verzija počaka do konca), shramba se ponovno odpre, če jo iOS zapre, ob odprti tipkovnici se spodnji meni skrije, v Nastavitvah je stanje trajne shrambe, zasedenost in gumb **Preveri posodobitev**.
- **Opozorilo v Safariju:** če Porabo odpreš v Safariju namesto z začetnega zaslona, te opozori – podatki v Safariju so ločeni od aplikacije.

### Bližnjica »V Porabo« (enkratna nastavitev)

Imena v aplikaciji Bližnjice so lahko v angleščini – zato so v oklepajih.

1. Bližnjice (Shortcuts) → **+** → ime »V Porabo«.
2. ⓘ → **Pokaži na listu za deljenje** (Show in Share Sheet), vnos samo **PDF**.
3. Dodaj **Kodiraj z Base64** (Base64 Encode), prelomi vrstic: **Brez** (Line Breaks: None).
4. Dodaj **Kopiraj v odložišče** (Copy to Clipboard) in vklopi **Samo lokalno** (Local Only), če je na voljo.
5. Dodaj **Pokaži obvestilo** (Show Notification): »Izpisek kopiran – odpri Porabo.«

**Uporaba:** Bank@Net → izpisek → **Deli** → **V Porabo** → odpri Porabo → **Uvoz** → **Prilepi izpisek**. iPhone vpraša za dovoljenje – tapni **Prilepi**.
Izpisek gre samo skozi odložišče telefona; aplikacija ne shrani ne besedila iz odložišča ne PDF-ja, le transakcije, ko potrdiš uvoz.

### Safari ali aplikacija na začetnem zaslonu

Aplikacija na začetnem zaslonu in ista stran v Safariju imata **ločene podatke**. Izpiske uvažaj samo v aplikaciji na začetnem zaslonu.
Podatki so samo v tem telefonu: **preden aplikacijo izbrišeš ali jo znova dodaš na začetni zaslon, izvozi varnostno kopijo** (Nastavitve → Varnostna kopija). Nova namestitev je prazna – nato tapni **Obnovi iz kopije**.
Če Nastavitve kažejo »Trajna shramba: ni potrjena«, redno izvažaj kopijo.

### Po posodobitvi na 2.5

1. Odpri aplikacijo z internetom – posodobi se sama (ali tapni **Nastavitve → Preveri posodobitev**).
2. Izvozi varnostno kopijo.
3. **Nastavitve → Računi → Izpiski brez računa:** dodeli stare izpiske kartice računu kartice.
4. V **Uvoz → Manjkajoči izpiski** preveri, kateri meseci še manjkajo, in jih uvozi (lahko več naenkrat).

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

1. **Uvoz:** izpiske iz Bank@Net/mBank@Net shrani v Datoteke, v zavihku **Uvoz** tapni **Izberi izpisek (PDF)** in označi enega ali več. Ali pa uporabi bližnjico in **Prilepi izpisek**.
   - Aplikacija preveri, da se izide **začetno stanje + promet = končno stanje** in da se tekoče stanje ujema v vsaki vrstici. Če se ne, izpiska ne uvozi.
   - Že uvožene transakcije (isti ID transakcije) preskoči, zato ponovni uvoz istega izpiska ne podvoji ničesar.
   - Vsak uvoz lahko pod **Uvoženi izpiski** razveljaviš.
2. **Pregled:** poraba, prihodki in razlika za mesec, poraba po kategorijah ter poraba po mesecih. Tapni kategorijo, da vidiš njene transakcije.
3. **Razvrščanje:** tapni transakcijo in izberi kategorijo.
   - Kljukica **»Uporabi za vse transakcije …«** ustvari pravilo za tega prejemnika, ki velja zdaj in za prihodnje uvoze.
   - Brez kljukice velja izbira samo za to transakcijo. Ročna izbira ima vedno prednost pred pravili.
4. **Nastavitve** (zgoraj desno): kategorije, tvoja pravila, računi, preverjanje podatkov, varnostna kopija (JSON), izvoz transakcij (CSV za Excel) in obnova iz kopije.

### Varnostna kopija

Podatki so samo v tem telefonu. Če aplikacijo odstraniš z začetnega zaslona ali izgubiš telefon, so izgubljeni.
Po vsakem uvozu zato v **Nastavitvah** izvozi kopijo in jo shrani v Datoteke ali iCloud Drive. Aplikacija te na to opomni.

### Kategorija »Prenosi na kartico«

Kategorija »Prenosi na kartico« (opis »PRENOS NA KARTICO«) privzeto šteje v porabo, ker se nakupi s te kartice na izpisku TRR ne vidijo.
Če gre za prenos na varčevalni račun, mu izberi kategorijo **Varčevanje in investicije** (ali v **Nastavitve → Računi → Varčujem ali porabljam?** izberi **Varčujem**).

## Če se izpisek ne uvozi

Če banka spremeni obliko izpiska, odpri **Orodje za analizo postavitve** (povezava je pod Uvoz in v Nastavitvah).
Izvozi zamaskirano postavitev in jo pošlji Claudu, da posodobi razčlenjevalnik.

## Datoteke

| Datoteka | Namen |
|---|---|
| `index.html`, `app.js`, `style.css` | aplikacija |
| `dom.js` | skupni gradniki za izris, oblikovanje zneskov in datumov |
| `parser.js` | razčlenjevalnik izpiska OTP banke (transakcijski račun in kartica) |
| `uvoz.js` | uvoz več izpiskov, odložišče, IBAN, podvojene transakcije |
| `categorize.js` | kategorije in pravila |
| `insights.js` | limiti, ponavljajoči stroški, prejemniki, delitve, trendi, manjkajoči izpiski, izvoz za Claude |
| `analitika.js`, `analitika-ui.js` | zavihek Analiza: filtri, napoved, waterfall, Pareto, vzorci v času |
| `uvidi.js`, `uvidi-ui.js` | kje je to, kar ostane, vračila, zakaj odstopa mesec, opozorila, stanje, prihajajoča plačila, predlogi, iskanje, preverjanje podatkov |
| `db.js` | shranjevanje v IndexedDB na telefonu |
| `layout.js`, `pdfload.js` | branje PDF-ja |
| `analiza.html`, `analiza.js` | orodje za analizo postavitve PDF-ja (ni povezano z zavihkom Analiza) |
| `testi.mjs` | samodejni testi logike z izmišljenimi podatki (`node testi.mjs`), aplikacija jih ne naloži |
| `sw.js`, `manifest.webmanifest`, ikone | delovanje brez povezave in namestitev |
| `pdf.min.js`, `pdf.worker.min.js` | Mozilla pdf.js 6.5.438 (legacy), licenca Apache 2.0 |
