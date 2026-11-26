# Aktivitetsplan

En gratis nettside der godkjente lærere registrerer seg, legger inn aktiviteter og chatter med hverandre. Alle kan se aktivitetsoversikten.

- **Nettsiden** ligger gratis på **GitHub Pages**
- **Dataene og innloggingen** ligger gratis i **Supabase**

Åpner du `index.html` før du har fylt inn `config.js`, kjører siden i **demomodus**. Da lagres dataene bare i din egen nettleser, og du kan prøve siden uten å sette opp noe.

---

## Steg 1: Lag databasen i Supabase (ca. 5 min)

1. Gå til <https://supabase.com> og velg **Start your project**. Logg inn med GitHub-kontoen din, eller med e-post.
2. Trykk **New project**.
   - Name: `aktivitetsplan`
   - Database password: lag et sterkt passord og ta vare på det (du trenger det sjelden)
   - Region: **Europe** (eller **West EU (Ireland)** / **Central EU (Frankfurt)**)
   - Plan: **Free**
   - Data access: la **Enable Data API** være på. De to andre valgene spiller ingen rolle, fordi `schema.sql` setter opp tilgang og sikkerhetsregler selv.
3. Vent til prosjektet er klart (1–2 min).
4. Gå til **SQL Editor** i menyen til venstre og trykk **New query**.
5. Åpne filen `supabase/schema.sql`, kopier alt, lim det inn og trykk **Run**. Du skal få beskjeden *Success*.

## Steg 1b: Legg inn hvem som får registrere seg (viktig!)

Bare e-postadresser som står på den **godkjente listen** kan registrere seg. Det gjelder både vanlig registrering og Google. **Legg til deg selv først**, ellers kommer heller ikke du inn.

1. Gå til **Table Editor** og velg tabellen **approved_emails**.
2. Trykk **Insert → Insert row**.
3. Skriv e-postadressen i `email`, for eksempel `navn@gmail.com`. I `note` kan du skrive navnet, men det er valgfritt.
4. Trykk **Save**. Gjenta for hver lærer.

> **Enklere: bruk admin-siden.** Den første e-posten på listen blir automatisk **administrator**. Logg inn på nettsiden, så får du knappen **Admin** øverst (eller gå til `…/admin.html`). Der kan du legge til og fjerne lærere, se hvem som har registrert seg, og gjøre andre til administratorer. Bare administratorer kan se eller endre listen. Det sikres i databasen.

- **Ny lærer:** legg til en rad med e-posten deres. Store og små bokstaver spiller ingen rolle.
- **En lærer slutter:** slett raden. Da mister vedkommende tilgangen med en gang, både til chatten og til å legge inn aktiviteter.
- Prøver noen som ikke står på listen å registrere seg, får de beskjeden *«This email doesn't have access. Contact the administrator.»*

## Steg 2: Hent de to nøklene

1. Gå til **Project Settings** (tannhjulet) og velg **API** (eller **API Keys**).
2. Kopier:
   - **Project URL**, for eksempel `https://abcdefgh.supabase.co`
   - **anon public** key (kan også hete **publishable key**, starter med `sb_publishable_`)
3. Åpne `config.js` og lim dem inn:

```js
window.APP_CONFIG = {
  SUPABASE_URL: "https://abcdefgh.supabase.co",
  SUPABASE_ANON_KEY: "lim-inn-nøkkelen-her",
  GOOGLE_LOGIN: false, // sett til true etter steg 5
  SCHOOL_NAME: "Eksempel skole",
};
```

> Disse to nøklene er laget for å være offentlige. Sikkerheten ligger i reglene i databasen: alle kan lese, men bare innloggede lærere kan legge til, og bare sine egne aktiviteter kan de endre eller slette. Administratorer kan endre og slette alle aktiviteter.
> **Bruk aldri `service_role`- eller `secret`-nøkkelen her.**

## Steg 3: Legg siden på GitHub Pages (ca. 5 min)

1. Gå til <https://github.com>, logg inn og trykk **New repository** (det grønne «New»-knappen).
   - Repository name: `aktivitetsplan`
   - Velg **Public** (GitHub Pages er gratis for offentlige repoer)
   - Trykk **Create repository**
2. På neste side: trykk lenken **uploading an existing file**.
3. Dra inn disse filene og mappen fra `teacherplan`-mappen: `index.html`, `admin.html`, `style.css`, `app.js`, `admin.js`, `i18n.js`, `theme.js`, `icons.js`, `config.js`, `README.md` og mappen `supabase`.
4. Trykk **Commit changes**.
5. Gå til **Settings → Pages**. Under *Build and deployment*, velg:
   - Source: **Deploy from a branch**
   - Branch: **main**, mappe **/ (root)**, og trykk **Save**
6. Etter 1–2 minutter ligger siden på `https://<brukernavnet-ditt>.github.io/aktivitetsplan/`.

## Steg 4: Fortell Supabase hvor siden ligger

1. I Supabase: gå til **Authentication → URL Configuration**.
2. Sett **Site URL** til adressen fra steg 3, for eksempel `https://brukernavn.github.io/aktivitetsplan/`.
3. Legg samme adresse til under **Redirect URLs** og trykk **Save**.

Da fungerer lenken i bekreftelses-e-posten.

### Valgfritt: hopp over e-postbekreftelse
Supabase sender en bekreftelses-e-post når en ny lærer registrerer seg. På gratisversjonen kan det bare sendes noen få slike e-poster i timen. Hvis mange registrerer seg samtidig, kan du slå det av:
**Authentication → Sign In / Providers → Email → slå av «Confirm email»**.
Siden bare godkjente e-poster kan registrere seg, er det trygt å slå av.

## Steg 5 (valgfritt): «Continue with Google»-knapp (ca. 10 min)

Med denne knappen logger lærerne inn med Gmail-kontoen sin med ett klikk, uten eget passord. Den godkjente listen gjelder fortsatt.

**A. I Supabase: finn adressen Google skal sende brukerne tilbake til**
1. Gå til **Authentication → Sign In / Providers → Google**.
2. Kopier **Callback URL (for OAuth)**. Den ser slik ut: `https://abcdefgh.supabase.co/auth/v1/callback`

**B. I Google Cloud (gratis)**
1. Gå til <https://console.cloud.google.com> og logg inn med Google-kontoen din.
2. Øverst: **Select a project → New project**. Kall det `aktivitetsplan` og trykk **Create**.
3. Gå til **APIs & Services → OAuth consent screen** (kan også hete **Google Auth Platform**) og trykk **Get started**.
   - App name: `Aktivitetsplan`, User support email: din e-post
   - Audience: **External**
   - Contact information: din e-post. Godta vilkårene og trykk **Create**.
4. Gå til **Clients** (eller **Credentials**), trykk **Create client** (eller **Create credentials → OAuth client ID**).
   - Application type: **Web application**
   - Name: `Aktivitetsplan`
   - Under **Authorized JavaScript origins**: legg til `https://<brukernavnet-ditt>.github.io`
   - Under **Authorized redirect URIs**: lim inn Callback URL fra punkt A
   - Trykk **Create**
5. Kopier **Client ID** og **Client secret**.
6. Gå til **Audience** og trykk **Publish app**. Ellers kan bare testbrukere logge inn. Det kreves ingen godkjenning fra Google, siden appen bare ber om navn og e-post.

**C. Tilbake i Supabase**
1. **Authentication → Sign In / Providers → Google**: slå på **Enable**, lim inn Client ID og Client secret, og trykk **Save**.

**D. Slå på knappen**
1. I `config.js`, endre til `GOOGLE_LOGIN: true` og last opp filen på nytt til GitHub.

---

## Endre siden senere
Gå til repoet på GitHub, åpne filen, trykk blyanten ✏️, gjør endringen og trykk **Commit changes**. Siden oppdateres etter et minutt.

## Godt å vite om gratisversjonen
- **Supabase setter prosjektet på pause etter 7 dager uten bruk.** Da får du en e-post. Logg inn og trykk **Restore project**. Ingen data går tapt. Så lenge siden brukes hver uke, skjer det ikke.
- Gratisversjonen har plass til 500 MB data, nok til hundretusenvis av aktiviteter.
- Vil du se eller rette dataene direkte, går du til **Table Editor → activities** i Supabase.
- Alle som har lenken kan *se* aktivitetene. Ikke legg inn sensitive opplysninger om elever.

## Google Maps
Når en aktivitet har et sted, blir stedet en lenke som åpner Google Maps, og du kan trykke «Vis kart» for å se kartet direkte på siden. Det er gratis og krever ingen API-nøkkel. Tips: skriv adresse eller stedsnavn **med by** (for eksempel «Teknisk museum, Oslo»), så finner kartet riktig sted.

## Språk: engelsk og behdini
Siden finnes på **engelsk** og **kurdisk behdini med arabiske bokstaver** (høyre-til-venstre). Man bytter med knappene øverst, og siden husker valget. Alle tekster ligger i filen `i18n.js`. Vil du rette en oversettelse, endrer du teksten der.

## Chat
Under fanen **Chat** kan innloggede lærere skrive i en felles gruppechat («All teachers» / «هەمی مامۆستا») og sende **private meldinger** til hverandre.

- Bare innloggede lærere kan se chatten. Private meldinger kan bare avsender og mottaker se. Dette sikres i databasen.
- Nye meldinger dukker opp med en gang, og fanen viser hvor mange uleste meldinger du har.
- Du kan slette dine egne meldinger. Administratorer kan også slette meldinger i gruppechatten.

**Har du allerede kjørt en eldre `schema.sql`?** Kjør hele `supabase/schema.sql` på nytt i SQL Editor. Det er trygt, for eksisterende aktiviteter blir ikke rørt.

Bare lærere på den godkjente listen (se steg 1b) kan registrere seg og lese chatten.
