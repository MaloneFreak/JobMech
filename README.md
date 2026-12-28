# JobMech

**Tailored CVs and cover letters, formatted for the country you are applying to.**

JobMech is a Windows desktop app. You paste a job posting; it compares the posting with your background,
asks only what it still needs to know, and writes a CV and a cover letter the way employers in that
country expect them: a tabular *Lebenslauf* with a DIN 5008 letter for Germany, a one-page resume on
US Letter for the United States, and so on for 25 markets. If you are still looking, its Radar searches
job boards in Germany and Brazil for you and shows the ads that fit.

The app itself speaks English and Brazilian Portuguese.

*Em português: o JobMech abre no idioma do seu Windows. Para trocar, vá em Configurações, Aparência
(Settings, Appearance).*

![The studio: CV and cover letter side by side, with the review panel](docs/studio.png)

## What it does

- **Finds jobs that fit (Germany and Brazil).** Add your CV, say what you want and what you do not want, and the
  Radar reads job boards and career pages, scores every ad and explains the score with the ad's own
  words. Your AI engine then reads the best ones in full and puts them in order. One click turns an ad into an
  application. See [The Radar](#the-radar).
- **Reads the posting first.** Requirements are matched against your material (met, partly, open) and
  you get a few specific questions. "I don't have this" is a valid answer: it is remembered as a gap,
  never claimed, and never asked again.
- **Writes for the market.** 25 countries plus an international format: paper size, photo or no photo,
  date of birth and nationality where customary, date formats, salutations and closings.
  Documents in English, German, Portuguese, French, Spanish, Italian or Dutch (other languages work too).
- **Only your real experience.** JobMech compares employers, job titles, dates, degrees, certificates, language
  levels, figures and tools with what you provided, and a last AI request goes through the documents claim by
  claim. A sentence that goes too far is corrected, with the old wording next to it so that you can put it back;
  whatever is left is flagged for you to verify before sending. The green mark appears only when every claim
  was really compared.
- **Sounds like a person.** A second editing pass removes stock phrases, and em and en dashes never
  survive into a document. An edit that would lose or add a fact is not used.
- **Sounds like you.** Add a text you wrote yourself (*Memory, Writing style*: PDF, Word or pasted) and
  CVs and letters follow your way of writing. Only the style is used: nothing in that text counts as a
  fact about you, and wording copied from it is flagged.
- **A studio, not a one-shot generator.** Click any text on the page to edit it, ask the AI for changes
  ("shorter", "put Power BI first"), switch colour, font and spacing, and go back to any earlier version.
- **PDF and Word.** PDFs are printed from the very pages you see in the preview; `.docx` files are built
  natively and stay editable.
- **Goes on where it broke off.** If the connection drops or the credit runs out while JobMech writes, the
  parts that are finished are kept, and the next attempt pays only for the rest. An answer that was cut off is
  noticed and asked for again, never used as if it were complete.
- **Memory and tracker.** Your story, confirmed facts and known gaps live in one readable `memory.md`.
  Every application keeps its status (draft, applied, interview, offer, rejected), the date of the interview
  and the day to ask for news. What is due stands above the list, and JobMech reminds you of it.
- **Messages to the employer.** Asking for news, saying thank you after the interview, asking again: as an
  e-mail or a short message, in the language of the job, with the main point first. You read and send them
  yourself.
- **What works.** The response rate by country or kind of job, and the whole list as a CSV file for Excel.
- **Trash.** A deleted application can be brought back for 30 days.
- **Interview preparation.** Got invited? Open the application and JobMech predicts the questions this
  employer is likely to ask, with notes drawn from your own material for each one. Weak spots are
  named as such, and where your material has no answer yet it says so instead of making one up.
- **English or Portuguese screens.** JobMech starts in the language of your Windows (English if it has
  no translation) and you can change it on the first screen or under *Settings, Appearance*. Notes and
  questions from the AI follow that choice; CVs and letters follow the posting.

![Step 2: how you match the posting, and the format for the job's country](docs/tailor.png)

![Interview preparation: likely questions, each with notes from the candidate's own material](docs/interview.png)

## The Radar

![The Radar: ads with score, reasons and quotes](docs/radar.png)

The set-up takes three steps: your CV, what you are looking for, and a check of what JobMech understood.
Your AI engine proposes other names for the same job, skills and languages; you correct them. Without an
AI engine you fill in the same form by hand. It works for any profession.

A button in the set-up and under *Edit search* fills in the search for you. With one AI request JobMech reads your CV, the confirmed facts and
known gaps in the memory, your personal details, and the titles of the jobs you applied for or saved. It either adds
what is missing or proposes jobs, levels, skills, experience and, for Brazil, your course anew. You see what came in, what went out and why,
can take it back, and nothing changes until you save. Skills are written the way ads in that country write them, so a
CV in Portuguese also finds German ads. Your languages and your town come from your personal details, not from a guess.

You choose the country, and each one has a search of its own; you can use both side by side. Within a
country you look around one or more towns, for remote jobs, or anywhere, if you would move for the right
job. Jobs near the towns you name then still rank higher.

Every ad is looked at twice. First, fixed rules on your computer give it a score from 0 to 100 for job title, skills,
place, kind of job and age, minus what speaks against it: a language you do not speak well enough, more years of
experience, more hours, less pay than you ask for, a kind of work you do not want behind a harmless title, or
something you said you do not have, such as a driving licence. In Germany that is also an employer who does not help
with a visa, in Brazil one who wants more education or another course than yours. The rules read the whole text: a job
that the board calls remote and the ad calls hybrid in another city is not remote.

Then your AI engine reads the best of these ads, and it knows your wishes, your CV and your memory. It says what the
work really is, how close that is to what you want and what speaks against it, and this decides the order. Every reason
it gives has to quote the ad; one that does not is thrown away, and sums are compared by JobMech, not by the AI. One
request covers five ads. A search reads up to 24 ads and a day up to 72; it is half as many with OpenRouter's free
models, with a small token limit or with a model on your own computer. Once a provider has said how many requests a day
it allows, reading takes no more than a quarter of them, so that the rest is there for your applications. An ad is read
once and again only when you change your search. Without an AI engine, or with the switch under *Edit search* turned off,
the rules decide alone.

Every reason quotes the sentence it comes from, and the report says how many ads were left out and why.

A job that several boards carry is one entry with a link to each of them, also when one board adds something to the
title, such as "Analista de Compras Júnior - Conhecimento em SAP". Titles that name another level, shift or group of
people stay apart, and so do those that name another field, unless the ads say the same. Some ads arrive without what
the job asks for. The Radar then says so and never calls them a strong match.

You say which career levels you want: entry level, experienced, senior, or lead. An ad whose title names
another one ("SR", "Pleno", "II", "Teamleiter") is left out. If only its text does, or if it insists on
something you do not have, such as a finished degree, or pays less than you ask for, it moves to the weaker matches,
which stay folded away until you ask for them. A search from an older version gets its levels from what you wrote and
from your years of experience; you can change them under *Edit search*.

A warning means that the ad says something that speaks against you. What the ad merely leaves open, for
instance the town, stands in grey. It only misses the points that a town near you would have earned.

| Source | Country | Key | What it adds |
| --- | --- | --- | --- |
| Arbeitsagentur | Germany | none | The Federal Employment Agency, the largest job board in Germany |
| Arbeitnow | Germany | none | Many ads in English |
| [Gupy](https://candidatos.gupy.io/ia-para-pessoas-candidatas) | Brazil | none | The recruiting platform of thousands of employers, through the free server Gupy offers to candidates and their AI programs |
| Company sites | both | none | Career pages of 66 employers in Germany and 45 in Brazil, mostly tech, plus those you follow (Greenhouse, Lever, Ashby, SmartRecruiters, Personio, Recruitee) |
| Adzuna | both | free key | Ads collected from many other job boards. Recommended. Its ads come as excerpts, so open them to read the rest |
| JSearch | both | free RapidAPI key | Google for Jobs; the free plan covers about six questions a day, so your job names take turns, the ones you want first. *Details* in the Radar shows whose turn it was. Some of its ads are cut short |

While JobMech is open the Radar searches every three hours (you can switch this off). Under *Settings,
Background and reminders* you can let JobMech keep running next to the clock when its window is closed, and
start it together with Windows. A Windows notification then tells you about new jobs that fit. LinkedIn and Vagas.com.br are not sources, because their terms do not allow it.

In Brazil the Radar tells CLT, PJ, internships, trainee programmes and apprenticeships apart, leaves out
talent pools, and shows jobs reserved for people with disabilities (PcD) only if you ask for them.

A further country needs an entry in `app\js\radar\countries.js`, a table of its towns, the words its ads
use (`match.js`, `conditions.js`, `studies.js`, `pay.js`) and at least one job board (`sources.js`).

## Download and run

1. Download `JobMech-<version>-win-x64.zip` from the [latest release](../../releases/latest) and unzip it.
2. Start `JobMech.exe`. Keep it together with the `app` folder and the three DLL files.

Requirements: Windows 10 or 11 (64-bit) with the Microsoft Edge WebView2 Runtime, which is part of
Windows 11 and of every up-to-date Windows 10. Nothing is installed; delete the folder to remove it.

The app is not code-signed, so Windows SmartScreen may ask for confirmation on first start.

## AI engines

JobMech needs a language model and lets you choose where the writing happens:

| Engine | Notes |
| --- | --- |
| OpenRouter, Google Gemini, Groq, Mistral | Free tiers or free models available; bring your own API key |
| Anthropic Claude, OpenAI | Paid; bring your own API key |
| Ollama | Runs on your own computer; JobMech can download suggested models and tells you what your hardware can handle |
| Custom endpoint | LM Studio or any OpenAI-compatible server |

Model lists are fetched live from each provider, so nothing goes stale. *Test connection* asks for a small answer
of the kind JobMech needs and tells you whether the model keeps to the format, how fast it is and, where the provider
says so, how many free requests are left today.

One application takes about five requests: reading the posting, the CV, the letter, the editing and the fact check.
A search of the Radar takes up to five as well, when it has found that many new ads.
You can name up to three **backup models** of the same provider. They step in when the chosen model is overloaded or
its daily limit is used up, and the *Review* tab shows which model wrote what.

## Your data

- Everything is kept in plain files in one folder in your Windows user profile:
  `%APPDATA%\JobMech\data`. Every version of the program finds it there, wherever you unzip it.
- **Portable use:** if a folder named `data` exists next to `JobMech.exe`, that folder is used instead
  (a USB stick, or an older copy that already keeps its data there).
- **A backup a day:** JobMech writes one into `data\backups` by itself when something has changed, and keeps the
  last seven and one for each month of the last half year. In *Settings, Data and about* you can go back to
  one of those days and choose a second folder, on another drive or in your cloud storage, that gets a copy.
- **Backup and restore:** *Settings, Data and about* writes everything into one `.zip` and reads it back.
  Restore also accepts the `data` folder of another JobMech copy. Whatever is replaced is first saved
  to `data\backups`. If a restore cannot be finished, everything is put back as it was.
- **Damaged files:** a file that cannot be read is copied to `data\backups\damaged` before anything can write
  over it, and JobMech names it when it starts. Closing the window waits until the last change is saved.
- API keys are the exception: they are encrypted for your Windows account (DPAPI) in `secrets.dat`.
  The interface never sees a key after you save it; the native host injects it into requests, and only
  for the provider host it was saved for. Keys are never part of a backup file; when you bring data
  over from another copy's folder on the same PC and Windows account, its keys come along. A key does
  not follow a redirect to another address either.
- The app's own pages are served from the local `app` folder. Network traffic is limited to the
  requests to the AI engine you chose, the job sources you use in the Radar and, once a day, a question to GitHub for the number of the latest
  release (it can be switched off in Settings; nothing about you is sent, and nothing is downloaded or
  installed by itself). Job sources are asked for job titles, places, distances, kinds of job and, for internships in
  Brazil, your course. Your name, your CV and your skills are never sent to them. The AI engine gets the best ads
  together with your wishes and your background, just as it does when it writes an application.
- The Radar keeps your searches in `radar.json` and the ads it found in `radar-jobs.json` (Germany) and
  `radar-jobs-br.json` (Brazil). What you have filled in and not saved yet waits in `radar-draft-de.json` or
  `radar-draft-br.json`. *Radar, More, Delete* removes them, and with the last search also the
  keys of the job sources.
- The page can read and write inside the data folder only. Saving a document anywhere else, or reading
  a backup, requires a folder or file you picked in a Windows dialog.

### Bringing existing data along

- **From an older copy that kept its data next to the program:** on the first screen choose
  *I already have JobMech data* (later: *Settings, Data and about, Restore*) and pick that copy's
  `data` folder or the program folder around it.
- **From JobMech 1:** the same. Applications, memory, portrait and settings are converted, the API key
  moves from the plain-text profile into the encrypted store, and the original files are kept in
  `data\backup-v1` (without the key).
- **From another PC:** make a backup there and restore it here.

## Build from source

No Visual Studio or SDK is needed: the C# compiler that ships with .NET Framework 4.x is enough.

```bat
build.bat
```

builds `JobMech.exe` in place. To produce the release folder and zip in `dist\`:

```powershell
powershell -ExecutionPolicy Bypass -File package.ps1
```

Command-line switches: `--data-dir=<folder>` uses another data folder, `--dev` enables DevTools and the
offline test engine, `--debug-port=<port>` additionally opens the WebView2 remote debugging port.

## Tests

```powershell
powershell -ExecutionPolicy Bypass -File tests\run.ps1
```

The runner builds the program into a temporary folder, starts it on an empty throw-away data folder and
drives the real window through the debugging port. More than 800 checks, most of them in twenty-three suites:

| Suite | What it covers |
| --- | --- |
| `01-onboarding` | First run: engine, profile, background, files written |
| `02-compose-generate` | Posting analysis, questions, generation, humanizer, memory |
| `03-studio` | Preview, review findings, inline editing, AI changes, history, design, status |
| `04-export` | Real PDF and Word files, opened again and checked (pages, paper size, text, XML) |
| `05-memory-tracker-settings` | Memory screen, `memory.md` round trip, attachments, tracker, settings |
| `06-host-guardrails` | What the page may reach on the computer and what it may not |
| `07-ai-network` | Streaming, key injection, cut-off answers, retries, daily limits, backup models, cancel, the protocols of Ollama, Gemini and Claude |
| `08-formats-and-rules` | All 26 formats in two languages each, text hygiene, review rules |
| `09-migration-v1` | Upgrading a JobMech 1 data folder |
| `10-interview` | Interview preparation: questions, notes, languages, what the AI is told |
| `11-new-version` | The new-version note: comparison, once a day, links, failures, switch |
| `12-backup-restore` | Backup file, restore, refused and hostile archives, another copy's folder |
| `13-writing-style` | The writing sample: what is read from it, what the AI is told, what must not leak out of it |
| `14-radar` | Reading and scoring ads, set-up, all sources, keys, closed ads, the whole country, from an ad to an application |
| `15-radar-brazil` | Ads in Portuguese, Gupy, two countries side by side, taking over a search from before there were countries |
| `16-portuguese` | The dictionary against the code, every screen in Portuguese, dates, messages, what the AI is told |
| `17-robustness` | Damaged files, work that is cancelled or left halfway, broken connections, two things at once, the keyboard |
| `18-follow-up` | Daily backup, reminders, trash, going on after a failure, messages to the employer, response rate, CSV |
| `19-radar-precision` | What the Radar must not show or say: other career levels, look-alike jobs, needless warnings |
| `20-fact-check` | True documents in four languages pass, planted inventions are found, corrections and how to undo them |
| `21-radar-value` | Whether the first ads are worth reading: place, course, pay and work as the text has them, what the AI may decide and what it may not |
| `22-nothing-lost` | Text that was typed survives leaving, also in the Radar's set-up and in a posting that was analyzed before, clicks land while the page is drawn again, odd attachments, ads that could not be read |
| `23-radar-turns` | Which questions JSearch gets on a day, in which order and for which days, and that no board leaves out a name or a place without a word |

At the end the runner causes trouble on purpose: it closes the window in the middle of typing, damages the key
file, blocks a restore halfway, locks files the way virus scanners and cloud folders do, and kills the browser process behind the window. It also closes the window while
JobMech is to keep running, and starts it without one.

Nothing is sent to the internet and no account is needed: the AI is either the built-in offline test
engine or `tests\fake-ai.ps1`, a stand-in for a provider, for GitHub and for the job boards listening on
127.0.0.1. Your own data folder is never touched. All test data is fictional.

The same run happens on GitHub for every push (`.github\workflows\tests.yml`).

## Adding a language

The English text is written in the code itself, inside `tr()`. A language is one file in `app\js\i18n`
with the English text as the key, like `pt.js`, plus one line in `UI_LANGUAGES` (`app\js\i18n.js`).
A text without a translation is shown in English. `16-portuguese` compares the dictionary with the code
and looks for leftover English on every screen; a new language deserves a suite like it.

## Releasing a new version

```powershell
powershell -ExecutionPolicy Bypass -File release.ps1 2.1.1
```

The script writes the version number into the source, commits, tags `v2.1.1` and pushes. GitHub Actions
(`.github\workflows\release.yml`) then builds the program, runs every test suite and, only if they pass,
publishes the release with the zip. People who already use JobMech see a note in the sidebar the next
day. If the run fails, nothing is published.

## Project layout

```
src\            native host (C#, WinForms + WebView2): window, storage, secrets, HTTP, PDF printing
app\            the interface (plain ES modules, no build step, no dependencies to install)
  js\ai\        providers, the chat client, prompts and the writing pipeline
  js\radar\     job search: countries, sources, places, scoring, the second look by the AI, the search itself
  js\docs\      page layout and rendering, Word export
  js\i18n\      the screens in other languages than English
  js\views\     screens: radar, composer, studio, applications, memory, settings, first-run guide
  vendor\       pdf.js, used to read attached PDFs
tests\          test runner, suites and fixtures
.github\        test and release workflows
build.bat       builds JobMech.exe in place
package.ps1     builds the release folder and zip
release.ps1     publishes a new version
_legacy_v1\     JobMech 1, kept for reference
```

## License

JobMech is released under the [MIT License](LICENSE).

## Third-party software

These components are bundled with JobMech and keep their own licenses:

- [pdf.js](https://mozilla.github.io/pdf.js/) by Mozilla, Apache License 2.0 (`app\vendor\pdfjs\LICENSE`)
- Microsoft Edge WebView2 SDK (`app\vendor\WebView2-LICENSE.txt`)

The editing rules in `app\js\ai\prompts.js` and `app\js\humanizer.js` are adapted from
[humanizer](https://github.com/blader/humanizer) 5.0.2 (MIT License).

The German towns in `app\js\radar\towns-de.js` come from [Wikidata](https://www.wikidata.org) (CC0), the
Brazilian ones in `towns-br.js` from [IBGE](https://servicodados.ibge.gov.br). Job ads belong to the boards
and employers that publish them; ads marked "Jobs by Adzuna" are provided by [Adzuna](https://www.adzuna.de). JobMech is not affiliated with any of these services.
