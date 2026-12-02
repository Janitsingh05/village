# GaonConnect — गाँव / सोसाइटी शिकायत ऐप

Mobile-first PWA where a villager reports a civic problem with a photo, and the
Sarpanch / society secretary resolves it from a dashboard. Every complaint is
public, so residents can see progress instead of chasing anyone.

All three phases are built: citizen reporting, the admin dashboard, announcements,
a Hindi/English toggle, and super-admin village onboarding.

## Run it

```bash
npm install
cp .env.local.example .env.local   # already done for you
npm run dev                        # http://localhost:3000
```

### Firebase setup

There is no offline/demo mode: Firebase is the only backend, and without keys
the app shows a setup screen rather than pretending to work. A villager filing
a complaint the Panchayat can never see is worse than an honest error.

1. Create a project at console.firebase.google.com. Enable **Firestore** and
   **Authentication → Phone**. Cloud Storage is *not* needed — see below.
2. Project settings → Your apps → Web app → copy the config into `.env.local`.
3. Create the village and super-admin documents, which cannot be made from
   inside the app because each one grants the permission needed to create it:

   ```bash
   # Project settings -> Service accounts -> Generate new private key
   npm run bootstrap -- --key ./serviceAccount.json      --admin-phone 98XXXXXXXX --admin-name "सरपंच जी"      --state Rajasthan --district Sikar
   ```

4. `firebase deploy --only firestore:rules`
5. Sign in at `/admin/login` with that number — the village links itself, because
   the admin's Auth UID does not exist until this moment.
6. Open `/admin/setup` and confirm every check is green.

While testing, add the number under Authentication → Sign-in method → Phone →
**Phone numbers for testing** with a fixed code. Firebase then skips both
reCAPTCHA and the SMS.

### Why photos are not in Cloud Storage

Storage now requires a billing account on new projects, which a village pilot
should not need. Photos live in Firestore instead, split in two so neither the
free tier nor a 3G connection suffers: a ~25 KB thumbnail inline on the
complaint, which is all the feed loads, and the full image in its own
`media/{kind}` document fetched only when someone opens the complaint. At
roughly 30 KB per feed row against 1 GiB free, that is a few thousand
complaints before anything costs money.

### Deploying

**The app runs on Vercel.** https://village-psi-eight.vercel.app

It is a static export (`output: 'export'`), because every page fetches its own
data from Firestore in the browser — there is nothing for a server to do.
Pushing to `main` is the whole deploy: Vercel builds and releases on its own.

Firebase is still the backend (Firestore + Auth), but **not** the host.
`gaoconnect-3965b.web.app` now 302s to Vercel so older links keep working;
`hosting-redirect/` holds only that redirect page.

Two things Vercel needs, both one-time:

1. **The `NEXT_PUBLIC_FIREBASE_*` variables**, under Settings → Environment
   Variables. `.env.local` is gitignored, so the build has no other source. They
   are read at **build** time — after changing them you must **redeploy**, not
   just restart. Without them the build ships the "Firebase is not configured"
   screen.
2. **The deploy domain in Firebase Auth → Settings → Authorized domains**, or
   phone OTP is refused there.

Anything that must differ per village belongs in the village record, not in
environment variables — a host configured before a variable existed silently
serves stale behaviour, which is how the English ward labels went missing on
Vercel while working locally.

```bash
npm run build          # sanity-check the export locally
git push               # this is the deploy

npx firebase deploy --only firestore:rules   # database rules, when they change
```

## Routes

**Citizen**

| Route | What |
| --- | --- |
| `/` | Hero, "report a problem" CTA, four stat tiles, recent complaints, bottom nav |
| `/report` | 5-step form: category tiles, description (0/200), photo, GPS-or-ward, contact |
| `/report/voice` | Spoken complaint: one question per screen, read aloud, number pad instead of a keyboard |
| `/complaint/[id]` | Public ref, photo, meta, status timeline, proof, "fixed / still broken" feedback |
| `/complaints` | Full public feed with status filters |
| `/announcements` | Notices, tabbed All / Urgent |
| `/my` | Complaints filed from this phone (no login — matched on the stored number) |
| `/more` | Grouped menu: services, Panchayat login, language, install, share |

**Admin (Sarpanch / Secretary)**

| Route | What |
| --- | --- |
| `/admin/login` | Email + password |
| `/admin/dashboard` | Period filter, four stats, status donut, most-reported categories |
| `/admin/complaints` | Filterable table (category / status / date) |
| `/admin/complaint/[id]` | Status change, note (0/200), proof photo |
| `/admin/announcements` + `/new` | Notice list and composer (general / urgent, poster) |
| `/admin/profile` | Session, language, sign out |
| `/admin/register` | Apply to administer a village — photo ID and proof of post required |

**Super admin**

| Route | What |
| --- | --- |
| `/super-admin/login` | Email + password |
| `/super-admin/villages` | Every onboarded village, flagged when an admin needs re-checking |
| `/super-admin/villages/new` | Onboard a village + its first admin |
| `/super-admin/village?id=` | One village: LGD code, its admins, re-check, revoke, add directly |
| `/super-admin/requests` | Admin applications with their proof, checklist and decision record |
| `/super-admin/reports` | Residents saying the wrong person is shown as Sarpanch |

## Design decisions worth knowing

- **Hindi is the default, with a live HI/EN toggle** in every header. All copy
  lives in `public/locales/{hi,en}.json` (257 keys, kept in exact parity) and is
  bundled rather than fetched, so switching costs no round trip. The preference
  is remembered per device.
- **No citizen login.** A name and mobile number on the form is the whole
  identity — asking a villager to create an account is the fastest way to lose
  them. `/my` finds their reports from the number kept on the device. Admins do
  sign in, by phone + OTP.
- **Photos are compressed on the phone** (`browser-image-compression`, max
  ~350 KB / 1280 px) *before* upload, so a 6 MB camera shot doesn't stall on 3G.
- **The complaint document is written before the photo uploads.** If the upload
  fails on a bad connection the complaint still exists — the photo is simply
  missing, rather than the whole report being lost.
- **Multi-tenant from day one.** Every read and write goes through
  `villages/{villageId}/…`; Phase 1 just pins `villageId` to one value in
  `lib/config.ts`. Adding village #2 means resolving that value from the URL or
  the signed-in user — no data migration.
- **Public phone numbers are masked** (`98xxxxxx10`) on the citizen-facing
  detail page; admins see the full number as a `tel:` link.

## If phone sign-in was how you got in

Dropping OTP means an account that only ever existed as a phone number cannot
sign in any more — including a super admin bootstrapped against one. There is no
migration for this, because a Firebase phone account and an email account are
different accounts with different UIDs; the fix is to make an email account and
point the super-admin role at it.

No service account key needed:

1. Firebase console -> Authentication -> Users -> **Add user**, with an email
   and a password. Copy the UID it creates.
2. Firestore -> `users` -> add a document with that UID as its id, holding
   `role: "superadmin"`.

Then sign in at `/super-admin/login` with that email. From there, an admin whose
old phone account is stranded is handled the same way as anyone else: they
register with an email, and you approve the application.

## Anonymous sign-in must be on before these rules deploy

Citizens never see a login screen and that has not changed. But the rules now
require an account on every write, and the account the app creates for a citizen
is an anonymous one — invisible, no password, nothing to remember. What it buys
is a stable UID, and with it two rules worth having: a complaint can only be
confirmed fixed by the device that filed it, and a flood can be attributed to an
account and cut off.

Firebase console -> Authentication -> Sign-in method -> **Anonymous** -> Enable.

Deploy the rules only after that switch is on. The client is written to survive
the gap in one direction — with the provider off it files complaints without a
UID, losing only "my complaints" and the fix-confirmation button — but rules
that demand a UID against a project that cannot issue one refuse every complaint
in the village.

What this still is not: a rate limit. Rules cannot count events over time
without a server. **App Check** is the next thing to turn on; it is free with
the reCAPTCHA v3 provider and blocks clients that are not this app at all.

## The pincode directory

`lib/pincode.ts` looks a village up from six digits — India Post keeps a branch
in essentially every village, so the All India Pincode Directory (data.gov.in)
doubles as a village directory with district, state and coordinates attached.
No API key, no billing account, and it works with no signal, which is the point:
Nominatim's rural coverage is patchy in exactly the places this app is for, and
it cannot answer the question a villager actually knows the answer to.

The shards in `public/pincodes/` were built from the directory as published on
2020-12-03 — 157,126 rows, of which 3 were dropped (a literal "TEST OFFICE" at
999999 and two army field post offices at 9000xx, all outside India's civilian
110000-855999 range) and 2,601 had their latitude and longitude the wrong way
round and were put back. 10,914 carry no usable fix at all; those rows are kept,
because the name, district and state are what the form fills in and only the map
pin needs coordinates.

**They came from a GitHub mirror, not data.gov.in**, which blocks automated
downloads. The schema and the row count match what data.gov.in documents, but
rebuild from the official CSV when convenient — it is one command, and it is
also how you refresh them when India Post reissues the directory:

```bash
# data.gov.in -> "All India Pincode Directory" -> CSV
npm run pincodes -- ./pincode.csv
```

That writes ~400 shards to `public/pincodes/`, split by the first three digits
of the pincode, which is India Post's own sorting district — so a lookup fetches
one small file and the service worker keeps it.

**The by-name index is off by default.** `--names` builds it, and it is 7 MB for
one screen used by one person. Pincode lookup reaches the same village more
reliably anyway: India has a Rampura in most states, so a name search offers
five and asks which, while a pincode offers the hamlets under one post office.
`searchVillages()` returns an empty list when the shards are absent, so nothing
breaks with it off.

Wired into two places. Super-admin onboarding offers pincode or map search, and
a map to drop the pin on — the directory's coordinate is the post office, not
the panchayat bhavan. The report form gains the map as a third location mode,
between GPS and the ward list, because the old embed was an iframe from another
origin and could never report back where somebody dragged to.

Leaflet stays off the critical path: it is imported through `next/dynamic`, and
a build confirms its 148 kB of JS and 10.6 kB of CSS are referenced by no HTML
page — the webpack runtime fetches them when the map is opened and not before.

## Checking the rules still refuse things

```bash
npm run probe-rules
```

Eleven checks against the **deployed** rules, over the same public config any
browser has: filing a complaint without signing in, filing one under somebody
else's account, reading a reporter's private phone number, attaching a file to a
stranger's complaint, reading the admin applications that carry photographed ID,
granting yourself admin on a village, writing yourself a superadmin role. Every
one of them must come back refused.

It asserts only refusals, so a passing run writes nothing and leaves nothing to
clean up — which is what makes it safe against production, and it should be run
after every `firebase deploy --only firestore:rules`. The permissions that must
*work* are proved by the app working.

This is not `firebase emulators:exec`, which would be better and needs Java that
is not installed here. Rules rewritten this many times without a single test are
exactly the thing that quietly stops refusing.

## Backups

There is no automatic backup. A village's whole complaint history sits in one
free-tier database behind one super-admin account, and of everything left on
this app that is the only problem that cannot be fixed after it matters.

```bash
node scripts/export-data.mjs --key ./serviceAccount.json
```

Writes a timestamped folder under `backups/` (gitignored — it holds real
complaints and real phone numbers). Photos and recordings are skipped by
default: they are base64 inside the documents and dwarf everything else, and a
backup nobody runs because it takes twenty minutes is not a backup. `--media`
includes them, for an archive rather than a safety net.

Run it before anything destructive — `reset-data`, a rules change, a schema
change — and on a schedule once a real village is using this.

### What the free tier gives you

50k reads and 20k writes a day, and 1 GiB of storage. Storage is what runs out
first, because photos live in documents: roughly 300 KB per full image means
about **3,000 photos** before the free tier is gone. Worth knowing as a number
rather than discovering as an outage.

## Deploying the Firestore rules

**Pushing to `main` deploys the app, not the rules.** Vercel builds from git;
`firestore.rules` lives in the same repo and goes nowhere until it is deployed
separately:

```bash
npx firebase deploy --only firestore:rules
npx firebase deploy --only firestore:indexes
```

Indexes matter as much as rules and fail more confusingly. A query combining
`where` with `orderBy` needs a composite index, and Firestore does not complain
until that query runs — in production, in a browser console nobody is reading.
`/my` and the admin work queue both do this now.

Forget it and the app looks broken in ways that point everywhere but here — a
spoken complaint that will not send, an admin application refused, a resident
objection that vanishes. Every one of those is a rule the running project has
never seen. Run it whenever `firestore.rules` changes.

## Clearing test data

`scripts/reset-data.mjs` empties a project of the complaints, announcements,
applications and objections left behind by testing, and blanks the Sarpanch name
and photo on the public card. Admin phone numbers survive unless one is named
explicitly: clearing test content and locking someone out are different
decisions, and only one of them is undone by filing another complaint.

It deletes real documents and cannot be undone, so it does nothing without both
a service account key and `--yes`. Without `--yes` it prints exactly what it
would do and touches nothing:

```bash
# see what would happen
node scripts/reset-data.mjs --key ./serviceAccount.json --all-tenants

# a genuinely empty project, with one number's access removed as well
node scripts/reset-data.mjs --key ./serviceAccount.json --all-tenants   --revoke-phone 98XXXXXXXX --yes
```

`--revoke-phone` makes the same three moves the super admin screen does: the
number leaves `adminPhone` and `adminPhones` so it can never re-attach itself,
its record and term date go, and `adminUserIds` is emptied so every device has
to prove itself again from a number still on the list. A single number can also
be revoked from the UI at `/super-admin/village?id=…` without touching anything
else — the script is for when the whole project should start over.

Subcollections are walked explicitly, because Firestore does not delete them
with their parent — the photos and recordings under a deleted complaint would
otherwise sit in the project forever, invisible and still counted.

## Filing a complaint by speaking

`/report/voice` asks one thing per screen with one large control under it, and
reads every question aloud where the device has a voice for the language. It
exists because the ordinary form asks five questions down a scrolling page,
which is fine if you read comfortably and impossible if you do not.

### The recording is the complaint

The important decision: **the audio is stored, and the transcript is a bonus.**

Dictation (`SpeechRecognition`) is Chrome and Edge only, needs a live connection
because the audio is sent away to be transcribed, and gets Indian-language
village vocabulary wrong often enough to matter. And the person most likely to
use this flow is the least able to proofread what it produced — telling them to
check a transcript they cannot read is not a feature.

So `MediaRecorder` runs alongside it. That works in every browser here, offline,
and puts the reporter's own voice in front of the Sarpanch, who is a person and
can simply listen. Whichever arrives is used; the audio is the one that always
shows up. A clip lands in the complaint's `media/voice` document at ~24 kbps
Opus — a minute is ~180 KB, ~240 KB base64 — beside the photos, for the same
reason they are there.

`voiceNote` on the complaint carries only the length and the container, so a
feed row can show a play button without dragging audio down a 3G connection.

### What each screen does

| Step | Control | If it is not available |
| --- | --- | --- |
| What is the problem | Record + live meter | Nothing to fall back to; the written form is one tap away |
| What is it about | Eight icon tiles, pre-selected from the transcript | Tiles are icons, so they work with no transcript at all |
| Photo | Camera | Skippable |
| Where | One GPS button | Skippable |
| Number | Number pad, not a keyboard | — |

The category guess (`lib/category-guess.ts`) is a word list, not a classifier.
Its job is to save a tap in the usual case; the tiles stay on screen and stay
changeable, so a wrong guess costs one tap and never files the wrong thing.

The number pad is the point of that row: a phone number is the only thing this
flow cannot avoid asking for, and a text field would summon a full QWERTY
keyboard — the exact obstacle the screen exists to route around. Someone who
cannot read a form has still dialled a number every day of their life.

### Where it does not work, and what happens then

- **No `MediaRecorder`** — the screen says so and points at the written form
  rather than showing a dead button.
- **Microphone refused** — same, with the reason.
- **No dictation** — nothing is said about it. The complaint is going through
  fine on the recording, and an error about speech recognition would only worry
  someone who has no problem.
- **No installed voice for the language** — the speaker button is not rendered.
  Reading a Hindi prompt in an English voice produces sounds, not speech.
- **Playback across platforms** — Android Chrome records WebM/Opus and iOS
  Safari records MP4/AAC, and neither reliably plays the other. The container is
  stored with the clip and the player reports a failure instead of sitting there
  silent.

`DictateButton` on the ordinary form is a different thing for a different
person: it fills a text field for someone who reads fine but would rather not
thumb Devanagari into a phone keyboard. No audio is kept there, because they can
see and fix what comes out.

## Language, and the order the questions come in

First run asks three things in this order: **where are you → which village →
which language**. The order is the whole design. Asking for a language first
means asking a question in a language the reader may not have; asking for the
place first lets the app work out which language to offer, so the only question
left is one they answer by recognising their own script.

- **Step one** (`components/Welcome.tsx`) is the one screen written in Hindi and
  English at once, with a map-pin icon carrying most of the meaning — nothing is
  known about the reader yet. GPS is a button, never a requirement: denied or no
  fix indoors falls through to a list and a search box.
- **Step two** ranks joined villages by distance from the fix (`rankByProximity`),
  using the coordinates already stored on every village onboarded off the map.
  Villages typed in by hand have no coordinates and are matched on district
  instead, listed after everything measurable rather than claiming a precision
  they do not have. Below them, every village and town in the district from the
  government directory — see [Every village in India](#every-village-in-india).
- **Step three** offers two buttons, each written in its own script and nothing
  else. No Latin gloss under the endonym, no flags: someone who reads only Tamil
  recognises தமிழ் the way they recognise a shop sign, and "Tamil" in Latin
  letters helps only the people who never needed the screen.

`lib/languages.ts` maps all 36 states and union territories to a language.
Eleven languages cover roughly 95% of rural India. The map is a starting guess
that saves most people a decision, never a claim about what anyone speaks — it
rounds off real edges (Bihar's villages speak Bhojpuri and Maithili long before
textbook Hindi), and Nagaland, Meghalaya, Mizoram and Arunachal Pradesh sit on
English because that is what their official business runs on.

### A language is only offered once it is finished

`TRANSLATED` in `lib/languages.ts` gates the picker, and today it holds Hindi,
English and Marathi. Everything else in the map is a slot, not a promise. A
villager in Tamil Nadu is currently offered Hindi and English with an explicit
note that **தமிழ் अभी तैयार नहीं है** — because half a translation is worse than
none: a screen that starts in Tamil and finishes in Hindi reads as broken
software, and this app asks people to trust it with a complaint about their own
village.

Marathi was written against the Hindi reference and has every key, but it has
not been read by a native speaker yet. `npm run locales` reports it at 94%: the
remainder are words the two languages genuinely share (सरपंच, पंचायत, मोबाइल,
बंद), which the script cannot tell apart from an untranslated stub. Someone who
speaks Marathi should still read it before the pilot reaches Maharashtra —
"सोडवली" and "नाकारली" are the kind of words that have to be right.

Adding a language is three steps, and step two is not an engineering task:

```bash
cp public/locales/hi.json public/locales/ta.json   # 1. copy the reference
#                                                    2. have a native speaker
#                                                       translate the values
npm run locales                                    # 3. check it is complete,
#                                                       then add 'ta' to TRANSLATED
```

`npm run locales` compares every dictionary against Hindi and reports what is
missing, what is still identical to Hindi (an untranslated stub, almost always),
and what no longer exists in the reference.

Do not chase that percentage to 100. Some strings are genuinely the same in two
languages and changing them for the sake of the number makes the translation
worse. Currently intentional: `common.none` (an em dash), `detail.gps` (an
acronym), `super.fieldNameEnPlaceholder` (an English example name), and in
Marathi `मोबाइल`, `भाषा`, `राज्य`, `संपर्क नंबर` and `सार्वजनिक संपर्क कार्ड`,
all of which Marathi and Hindi share. English's four are all correct as they
stand — `admin.loginSub` is an English string that lives in the Hindi file on
purpose.

### Dictionaries are fetched, not bundled

`lib/i18n.tsx` used to import both JSON files, on the reasoning that two small
dictionaries cost less than a round trip. That holds for two and stops holding
at twelve — eleven inlined would put ~180 KB of text nobody reads into the first
paint of a 3G page. Hindi and English both ship with the app —
Hindi because `t()` has to answer synchronously from the first render and is
what every missing key falls through to, English because switching to it has to
feel instant on a connection that cannot afford a round trip. Marathi and
everything after it is fetched from `public/locales/` and cached cache-first by
the service worker. The line sits at two on purpose; adding each new language to
the bundle is how the argument gets lost.

## How an admin is verified

The hard question this app has to answer is not "can this person log in" but
"is this person really the Sarpanch of that village". OTP settles the first one
and says nothing about the second, so everything below exists to narrow the gap.

**Nobody can grant themselves access.** Registering creates an account and files
an application; only a super admin's approval puts that account on a village. That was true before, but the
super admin used to see four fields the applicant had typed and an Approve
button, which is not a check — it is a formality with a button.

Four layers now sit behind an approval:

1. **Evidence, required.** `/admin/register` will not submit without a photo ID
   and proof of the post — an election certificate, or a letter on panchayat
   letterhead. The rules enforce it too, so a hand-rolled write cannot skip it.
   Thumbnails ride on the request; full images sit in its `media` subcollection,
   readable by a super admin and nobody else.
2. **The government's own record.** A village carries its LGD code, and the
   review screen links straight into a search of the Local Government Directory
   and the state panchayat portals, which publish elected representatives. There
   is no usable public API — the check is a human reading a page — so the app
   makes it one tap instead of ten minutes of hunting.
3. **A written reason, required.** No decision goes through without the reviewer
   recording how they checked (documents / directory / phone call / known
   personally) and what they actually saw. It is stored on both the request and
   the admin record, so "who approved this, and on what basis" always has an
   answer.
4. **The village itself.** The public Sarpanch card shows the date the name was
   last verified and carries a "this is wrong" link. Reports are anonymous and
   land in `/super-admin/reports`. Two thousand people who know each other will
   spot a wrong name faster than any document check; they just need somewhere to
   say so.

**Access is reversible and dated.** Approvals carry a term — five years by
default, because that is a Sarpanch's — and `/super-admin/village?id=…` lists
every administrator with the evidence behind them, a Re-check button and a
Revoke button. Revoking takes the number off `adminPhone`, `adminPhones` and
`adminTermEnds`, then empties `adminUserIds` so every device has to re-prove
itself from a number still on the list; everyone still approved re-links on
their next page load, the revoked one cannot.

**The straightest path skips registration entirely.** A super admin who already
knows who should run a village can add them directly from the village screen.
Nothing is self-declared, so there is nothing to spoof.

### What this does not do

Term expiry is **not** enforced by the Firestore rules. Comparing a clock
against a per-person date needs a server to sweep for it, and this app has none
by design. What happens instead: the admin app refuses to open on an expired
term, and the super admin's list flags it — so the real case, an ex-Sarpanch
with the app still on their phone, is turned away, while a determined attacker
with the raw API is not. Revoking is the enforced action; expiry is the prompt
to reach for it.

Verification notes are also why admin records live at
`villages/{id}/admins/{phone}` rather than on the village document. That
document is world-readable — the transparency is the point — and a reviewer's
notes about somebody's identity papers have no business being public. Only the
phone numbers (already public) and the term dates stay on the village itself.

## Security model

`firestore.rules` is the real enforcement — the admin layout's redirect is only
a UI convenience:

- anyone can **read** complaints (that transparency is the point)
- anyone can **create** one, but only as `status: "pending"`, scoped to the
  village, with a length-capped description
- only UIDs listed in that village's `adminUserIds[]` can **update** status, and
  they cannot rewrite the citizen's category, description, or contact details

## Project layout

```
app/            routes (App Router, all client components)
app/super-admin village onboarding, admin requests, resident objections
components/     ComplaintCard, StatusBadge, CategoryPicker, PhotoUpload, Navbar
lib/            firebase, complaints (data layer), auth, config, imageCompress
lib/tenant      resolves which village this session is looking at
lib/languages   state to language map, endonyms, which are translated yet
public/         PWA manifest + generated icons and logos
assets/brand    the source logo, never served (see Branding)
scripts/        one-off tooling (bootstrap, logo assets, locale coverage)
```

## Branding

`assets/brand/logo.png` is the single source of truth, and it deliberately sits
outside `public/` — at 1.3 MB it must never be served to a phone. Everything
derived from it — the header mark, the launch badge, the favicon and the PWA icons —
is regenerated by:

```bash
npm run logo
```

That script writes two shapes. The full badge (artwork plus the
"GaonConnect / ग्राम पंचायत" wordmark) goes on launch and login screens and on
the home-screen icon; a square crop of the artwork alone goes anywhere the logo
is small, because at 32-44px the wordmark inside the badge is an unreadable
smudge. Drop a new file in as `assets/brand/logo.png`, rerun the script, and
commit what it produced.

## Every village in India

The welcome screen offers every inhabited village and town in India, not only
the ones in Firestore. Villages that have joined are listed first and marked;
under them comes every place in the chosen district from the government's
**Local Government Directory** (`lib/directory.ts`). GPS or a pincode opens the
district on its own; otherwise it is a state and a district dropdown, or typing
the district's name.

A village picked from the directory has no Firestore document and does not need
one. Its id is built from the directory's own codes — `lgd-<district>-v<village>`
for a village, `lgd-<district>-t<town>` for a town — and complaints go to
`villages/<that id>/complaints`, which the rules already allow for any id. The
feed is public at once. Nobody administers it until that Panchayat joins: onboard
it under the same id and every complaint filed so far is already in its queue.

A Sarpanch joins it the same way any Sarpanch joins. `/admin/register` offers
the same all-India picker, so the application can name a directory village; the
rules accept an `lgd-…` id there as well as one with a record. Approving it in
`/super-admin/requests` creates `villages/<that id>` from the directory — name,
district, state and LGD code, never the applicant's spelling — and puts the
applicant on it, so their queue opens with the complaints already filed. The
review card says when an approval will do this, and flags an id the directory
does not know, which the approval refuses.
The header names the village from what the welcome screen stored, or from the
district file on a bare `?v=` link, never from the pilot village's env values.

Built from the mirror at github.com/planemad/india-local-government-directory
(dump of 2022) — 36 states and UTs, 741 districts, 647,195 inhabited villages and
4,809 towns. Uninhabited and forest villages are left out. 22 districts formed
after the dump hold no villages in it yet, so they are not offered; their
villages sit under the district they were split from.

```bash
# from a checkout of that repository, with administrative/4-village.csv unzipped
npm run lgd -- /path/to/india-local-government-directory
```

That writes `public/lgd/index.json` (states and districts, ~25 KB) and one file
per district in `public/lgd/d/` — 17.8 MB in all, the largest 143 KB raw and
43 KB gzipped. A phone only ever downloads the district it opens, and the
service worker keeps it. The directory is published under the Government Open
Data License – India, which requires attribution; the welcome screen carries it.

## Multi-village

Every read and write goes through `villages/{villageId}/…`, resolved by
`lib/tenant.ts` in this order:

1. `?v=<id>` in the URL — hand a village a plain link or a QR code for the
   notice board, no login needed
2. the village stored on the device — set for an admin by whichever village
   claims their phone number
3. `NEXT_PUBLIC_VILLAGE_ID`, the pilot default

A village onboarded through the super-admin screen therefore starts empty,
with no access to any other village's complaints.

## Offline behaviour

`public/sw.js` registers in production only. Build assets are cached
cache-first, pages network-first with a cache fallback, and Firebase traffic is
never intercepted — Firestore has its own offline layer, and caching auth or
query responses here would be actively wrong. A dropped connection shows the
last good page rather than the browser's error screen.

## Known gaps

- Firestore rules are not covered by automated tests. The emulator needs Java,
  which is not installed here, so the rules have been reasoned through but not
  executed. Worth running `firebase emulators:exec` once on a machine with a
  JDK before the pilot.
- Announcement posters upload but there is no way to remove one after posting.
- First Load JS is ~267 kB, almost all Firebase SDK. Dynamic-importing it in
  `lib/firebase.ts` is the next win if 3G load time becomes a problem.
