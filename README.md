# Oura Health Tracker

Privatni dashboard s dnevnim i mjesečnim pregledom te trendovima Oura mjerenja. Svaki korisnik ima vlastiti račun, daje OAuth odobrenje za svoj Oura račun i može pristupiti samo svojim mjerenjima.

## Cloudflare

- Worker **oura-health-tracker** koristi postojeći D1 binding `DB` na **oura-health-db**. Očekuje postojeće tablice `users`, `sessions` i `auth_attempts` te postojeći Secret `AUTH_MASTER_KEY`. Nadogradnja ne mijenja lozinke ili postojeće sesije.
- Worker provjerava i primjenjuje dodatnu shemu iz `migrations/0001_oura.sql` pri prvom zakazanom pokretanju. Administrator može ranije pokrenuti istu migraciju izradom pozivnice. Po potrebi se SQL može primijeniti i iz D1 Console.
- U [Oura My Applications](https://cloud.ouraring.com/oauth/applications) registriraj aplikaciju. Postavi web-adresu `https://oura-health-tracker.krnic-damir.workers.dev` i točan OAuth callback `https://oura-health-tracker.krnic-damir.workers.dev/oura/callback`.
- Na postojećem Workeru u **Settings → Variables and Secrets** spremi `OURA_CLIENT_ID` i `OURA_CLIENT_SECRET`. Tajni ključ spremi kao **Secret**. `OURA_LIVE=true` uključuje povezivanje i dohvat isključivo ako su obje postavke dostupne.
- U aplikaciji se prijavi i odaberi **Poveži Oura račun**. Oura traži korisnikovo odobrenje za dnevne sažetke i podatke o snu (`daily`).
- Izbornik **Moj račun** administratoru omogućuje izradu jednokratne pozivnice koja vrijedi 24 sata. Pozvani korisnik postavlja vlastitu lozinku i daje vlastito Oura odobrenje.

## Sinkronizacija

Prvi uvoz počinje posljednjim mjesecom mjerenja. Zakazano pokretanje svakih 15 minuta nastavlja uvoz do početka 14. kalendarskog mjeseca u prikazu. Nakon početnog uvoza Worker otprilike svaki sat ponovo povlači posljednjih osam dana radi naknadnih izmjena. Ručno osvježavanje dopušteno je najranije pet minuta nakon uspješne sinkronizacije, uz poštivanje čekanja koje je propisala Oura.

U D1 se spremaju pokazatelji koje dashboard prikazuje. OAuth tokeni šifriraju se AES-GCM ključem izvedenim iz postojećeg Cloudflare secreta pomoću HKDF-a. Rotacija `AUTH_MASTER_KEY` zahtijeva plan za postojeće lozinke i Oura veze. Ponovno povezivanje zamjenjuje postojeću vezu i ponovno uvozi mjerenja odabranog Oura računa.

## Resilience

Ploča prikazuje do 14 dana podataka koje Oura vrati iz `daily_resilience`: razinu, dnevni stres te dnevni i noćni oporavak. Nedostajući podatak nije nula. Neuspješan dohvat tih podataka ne prekida uvoz sna, pulsa i ostalih mjerenja. Lokalna provjera (Node.js 24): `node --test test/resilience.test.js`.

## Provjera objave

Nakon svake objave provjeri da neprijavljeni zahtjevi na `/` i `/index.html` vode na `/login` te da `/api/health` vraća HTTP 401 uz `Cache-Control: no-store, private`. Za funkcionalnu provjeru prijavi se, otvori **Moj račun**, provjeri stanje veze i nakon Oura odobrenja provjeri datum zadnje sinkronizacije i stvarna mjerenja.


## Kardiovaskularno zdravlje

Dashboard zasebno prati procijenjeni PWV (m/s), vaskularnu dob (godine) i VO₂ max (ml/kg/min), iz službenih Oura API V2 kolekcija `daily_cardiovascular_age` i `vO2_max`. Zasebni pokazivači postupno uvoze povijest do 14 kalendarskih mjeseci i osvježavaju nedavne podatke. Neuspješan dohvat ne briše postojeće podatke niti blokira uvoz osnovnih mjerenja. Dostupnost ovisi o Oura uređaju, članstvu, odobrenju i stvarnim mjerenjima. Tablica uključuje prosjeke 30, 90 i 365 dana te grafikon odabranog pokazatelja. Ručno uneseni tlak i puls po lokalnom datumu i vremenu Zagreba ostaju vezani uz lokalni korisnički račun, ne uz Oura vezu. Dnevni prosjeci tlaka jednako ponderiraju dane s mjerenjima. Ponavljanje istog datuma i minute ispravlja prethodni zapis. Podaci nisu dijagnoza.

Pri objavi migracija je aditivna i pokreće se automatski pri prvom autentificiranom otvaranju dashboarda ili zakazanoj sinkronizaciji. Testiraj `node --test test/*.test.js` (Node.js 24).

## Dodatni pokazatelji

Izbornik skupina uključuje detalje sna, doprinose Sleep Score i Readiness, aktivnosti, disanja i stresa, treninge i sesije te dnevni sažetak pulsa. Dodatni izvori koriste vlastite pokazivače uvoza; tri se izvora obrađuju po sinkronizaciji da se ograniči opterećenje. Za nove skupine koje traže dodatne Oura dozvole odaberi **Dopuni Oura pristup**, potvrdi odobrenje na Oura stranici i koristi isti račun. Ponovno povezivanje ponovno uvozi Oura povijest; ručni tlak ostaje. Sirovi valni oblici, identifikatori uređaja, osobni profil i korisničke oznake nisu potrebni za ovaj numerički dashboard i ne pohranjuju se.

## Privatni ChatGPT konektor

MCP endpoint: `https://oura-health-tracker.krnic-damir.workers.dev/mcp`. Koristi Streamable HTTP, OAuth 2 authorization code + S256 PKCE, Client ID Metadata Documents (CIMD) s točnim OpenAI produkcijskim identitetom i callbackom, te opseg `health:read`. Zahtijeva vlasnički (admin) račun i zaseban izričit pristanak u Trackeru. Jedini MCP alati su `get_health_status` i `get_health_data` (do 90 dana po pozivu). Vezani su isključivo uz identitet vlasnika izveden iz OAuth tokena. Nema pristupa drugim računima, zapisivanju, brisanju, izvornoj Oura autentikaciji ili tajnim ključevima.

Access token traje jedan sat; refresh token se rotira i istječe nakon 180 dana neaktivnosti. **Moj račun → Opozovi ChatGPT pristup** odmah uklanja odobrenje, kodove i tokene, bez brisanja mjerenja. OAuth pristup je neovisan o Oura vezi; nije potrebno dijeliti lozinku ili ručno kopirati tokene. Javni su samo tehnički metapodaci. Dodavanje nove sheme je aditivno i nije potrebno omogućiti preview pristup produkcijskoj bazi.

Lokalno pokreni `node --test test/*.test.js`. Nakon objave potvrdi da zahtjev prema `/mcp` bez tokena vraća 401, a OAuth metadata ispravno oglašava isti HTTPS resurs. Stvarni ChatGPT OAuth tijek treba provjeriti jednokratnim korisničkim odobrenjem prije korištenja privatnih mjerenja.

## Uvoz povijesti krvnog tlaka

U prijavljenom dashboardu odaberi CSV datoteku u odjeljku krvnog tlaka. Zaglavlje je `measured_at,systolic,diastolic,pulse`; datum i vrijeme su lokalni (`YYYY-MM-DDTHH:MM`), tlak se unosi u mmHg, a puls (bpm) može ostati prazan. Uvoz validira cijelu datoteku prije slanja, sprema skupine do 30 zapisa, vezuje zapise isključivo uz prijavljeni račun i preskače postojeće datume/vremena bez prepisivanja. Ako se uvoz prekine, sigurno ga možeš ponoviti. Povijest tlaka nije ograničena na prozor uvoza Oure. Nikad ne stavljaj stvarne zdravstvene podatke u Git repozitorij.

Desktop Codex koristi zaseban službeni CIMD identitet `https://chatgpt.com/oauth/codex/client.json` i povratni URL na `http://127.0.0.1:<port>/callback`. Dopušten je isključivo taj doslovni loopback host, putanja i neprivilegirani port; pri razmjeni koda moraju se poklapati točan URI, klijent, resurs i PKCE. Odvojene native tablice omogućuju zasebnu rotaciju web i desktop odobrenja; opcija za opoziv ukida oba.

Codex desktop profil unaprijed je registriran prema službenom CIMD dokumentu, provjerenom 25.12.2026. (javni klijent bez tajne, native, `http://127.0.0.1/callback`). Nije ovisan o dostupnosti vanjskog HTTP poziva pri svakoj autorizaciji. Nema automatskog prihvaćanja drugih identiteta; vlasnički pristanak, PKCE, vezanje točnog callbacka i resursa ostaju obvezni. Ako OpenAI izmijeni ili povuče taj profil, potrebno je ponovno provjeriti dokument i ažurirati registraciju. Web ChatGPT i dalje koristi postojeću živu provjeru dokumenta.
