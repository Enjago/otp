# Poraba – faza 1: analiza postavitve izpiska

Spletna aplikacija za iPhone, ki prebere PDF izpisek iz Bank@Net **samo na telefonu** in izvozi njegovo postavitev
(koordinate besedila) z zamaskiranimi podatki. Ta izvoz je osnova za razčlenjevalnik izpiskov v fazi 2.

- Brez strežnika, brez analitike, brez zunanjih knjižnic s spleta (pdf.js je priložen).
- Po prvem obisku deluje tudi brez povezave.
- Imena, naslovi, IBAN-i, zneski in opisi transakcij se zamaskirajo (`x`, `X`, `9`). Ohranijo se postavitev, oblika datumov in zneskov ter tipični napisi.

## 1. Objava na GitHub Pages

1. Na github.com ustvari nov repozitorij, npr. `poraba`, nastavi ga na **Public** in tapni **Create repository**.
2. V repozitoriju izberi **Add file → Upload files** in naloži **vse datoteke iz tega zipa** (ne zipa in ne mape, samo datoteke). Potem tapni **Commit changes**.
   - Na iPhonu najprej v aplikaciji Datoteke tapni zip, da se razpakira. Na GitHubu nato izberi **choose your files → Brskaj**, odpri razpakirano mapo, tapni **Izberi** in označi vse datoteke.
   - Če GitHub na telefonu ne pokaže gumba za nalaganje, v Safariju tapni **aA → Zahtevaj namizno spletno mesto**.
3. Odpri **Settings → Pages**. Pri **Source** izberi **Deploy from a branch**, pri **Branch** pa **main** in **/ (root)**. Tapni **Save**.
4. Čez 1–2 minuti je aplikacija na naslovu `https://TVOJE-UPORABNISKO-IME.github.io/poraba/`.

## 2. Namestitev na iPhone

Naslov odpri v Safariju, tapni **Deli → Dodaj na začetni zaslon**. Od zdaj aplikacijo odpiraš z ikone **Poraba**.

## 3. Uporaba (faza 1)

1. Iz Bank@Net/mBank@Net shrani mesečni izpisek (PDF) v Datoteke.
2. V aplikaciji tapni **Izberi izpisek (PDF)** in ga izberi. Če je PDF zaščiten z geslom, ga aplikacija vpraša (geslo se nikamor ne shrani).
3. **Preglej predogled.** Če je kakšen napis (glava stolpcev, »Končno stanje«, »Skupaj« …) ostal zamaskiran, tapni to vrstico, da jo razkriješ. Vrstic z osebnimi podatki ne razkrivaj.
4. Tapni **Deli JSON** in datoteko shrani v Datoteke. Nato jo pripni v pogovor s Claudom.

Najbolj pomagata dva izpiska: eden z več stranmi in eden s čim več vrstami transakcij (kartica, trajnik, UPN, dvig gotovine, priliv).

## Posodobitve

Ko dobiš novo verzijo, v repozitoriju zamenjaj vse datoteke z novimi. Ko aplikacijo naslednjič odpreš z internetom, se posodobi. Včasih jo je treba zapreti in odpreti dvakrat.

## Licence

`pdf.min.js` in `pdf.worker.min.js` sta Mozilla pdf.js (legacy build 6.5.438) z licenco Apache 2.0. Obvestilo o licenci je na začetku obeh datotek.
