# Real-Time USB HID Race Timing System

An event-driven, micro-service architecture built with **Node.js**, **TypeScript**, **WebSockets**, and **Vue.js** that monitors low-level USB HID hardware (mice) to record high-precision race line crossings (start and finish lines) across multiple race lanes.

---

## 📌 Features

- **Dynamic Hardware Monitoring**: Automatically enumerates USB HID devices by `usagePage` and `usage` parameters with hot-plugging detection.
- **YAML Configuration & Hot-Reloading**: Real-time configuration parsing (`config.yaml`) and live file watching: timing lines whose start and finish are device buttons (bitmask rules on the HID reports).
- **Several Lines per Computer**: One computer times several lines at once (e.g. two lanes side by side, each with its operator), one participant at a time on each. The configuration page is organised around the lines: pick the device of the start and of the finish of each line, and press its button to detect it. The race page has a tab per line.
- **State-Aware Edge Detection**: Eliminates false positives when multiple buttons are pressed simultaneously or released in complex sequences.
- **High-Precision Timing with `Temporal`**: Uses the modern ECMAScript `Temporal` API (`Temporal.Now.instant()`) for timezone-agnostic timing records.
- **Competitions & Participants**: The home page lists the competitions of the working directory, each one folding out its events: one click opens the race page on it, or the results page, or the live page (small race / results / live toggle in the navigation bar, which also switches between these pages on the same event). The live and results pages show the sponsor images of the working directory, the competition and the event (their `sponsors` folders), each at its place (at the bottom, on the left, on the right, or at the top on either side of the title), scrolling when they do not fit; they are added, renamed, placed and deleted on the _Sponsors_ tabs of the Configuration page and of the settings of an event, and synced, deletions included. The results page shows the whole ranking of the event, then the participants who did not run yet, with a search that goes to the row of a participant, and a click on a participant shows their details with all their runs; the title bar, the search and the header of the table stay at the top while the page scrolls. Unless the administration is locked, it also creates new competitions and events (_+ New competition_, _+ New event_). The pages of an event have its name in their address: `/<competition>/<event>/race`, `/<competition>/<event>/results`, `/<competition>/<event>/live`, and `/<competition>/<event>/config` for its settings (the gear beside the title of these pages, "CFM26 · 100m ▾", whose menu also changes the competition and event). The settings page has the settings tabs, then a data tab: the participant files (download and replace them; an event without one gets its file there, saved as `<competition>-<event>-competitors.csv`), the results files (download), and the backups (download). New participants reset the results, on every synced computer, after a backup of them, with their UDA export and the participant files they were timed for, in the event's `backup` folder; the results files are then removed, until the next run. The race page then finds a participant by partial bib or name (case and accents ignored), times their runs between the start and finish crossings, and keeps every result in the event's `<competition>-<event>-results.csv`.
- **Distance Events**: An event can measure a distance instead of a time (_Performance_ in its basic settings, `measure: distance` in its `config.yaml`). The operator types the distance in centimetres on the race page, on a manual line of the computer, which gets the participant ready, then validates it, or saves it as invalid or failed. A distance started must be validated before the participant changes distance (unless the advanced settings allow it, `allowDistanceChange`), and besides the total of attempts, the attempts at one distance can be limited (`attemptsPerDistance`): a participant who fails them all at a distance, since they last validated it, is eliminated. A minimum distance can be set (`minDistance`, in centimetres): no shorter distance can be tried, and the race page suggests it before the first run of the line. As a group of participants often runs in turn at the same distances, the race page suggests the distance of the last run of the line, whoever ran it, until the participant validated it, then 5 cm more than their best valid distance (also before the first run of the line), never less than the minimum distance. The longest valid distance is the best, and the UDA export holds it in centimetres (`bib,,345` for 3.45 m).
- **Finals**: An event can be knockout finals (_Format_ in its basic settings, `format: finals`): its participants are the first ones of the ranking of another event of the competition, without those set aside. The first meets the last, the second the one before the last, and so on, the first ones being exempt from the first round when the bracket is not full; the losers of the semifinals can meet in a small final, before the final; three finalists all meet each other. The race page only offers the participants of the current round, and the live and results pages show the bracket, which is exported as a one-page PDF; with a portrait for each finalist (else a funny generic one, in a chosen style), the live page announces each duel and its winner on the whole screen, and shows the portraits in the bracket and on the cards of the lines (both can be turned off), and the podium above the bracket, instead of the cards of the lines, once the finals are over; its bracket has a dash where there will be no value (a failed run, nobody facing a finalist) and no ✅, and a duel won without being run (against nobody, or qualified) is not announced. The start of a duel waits until its two finalists are selected, then ready, each on their line, and until its announcement is over, unless the operator allows it anyway. In finals only, 🚫 saves a failed run for a finalist absent at their start, and ✅ qualifies a finalist without a run (cancelled with ×), from the run panel or straight from the bracket (see _Finals_ in `backend/README.md`).
- **UDA Export**: Each write of the results also writes `<competition>-<event>-uda-results.csv`, the best result of each participant. By default it is the import format of the UDA (`bib,,minutes,seconds,fraction`, or `bib,,centimetres` for a distance; `bib,DQ,0…` or `bib,DNF,0…`). The _UDA export_ of the _Data_ tab of the settings (`udaHeader`, `udaColumns`, `udaSeparator`, `udaSort` in `config.yaml`) changes it, with a preview of the export of the moment: its columns, one by one (added, removed and moved, each with the template of its value and of its title), an optional header line of their titles, the separator of the columns and the order of the lines (e.g. `category, rank`; a `-` for descending). A template is text with `{expressions}`: variables (`{bib}`, `{name}`, `{firstName}`, `{lastName}`, `{category}`, `{status}` — OK, DQ, DNF or DNS —, `{rank}`, `{categoryRank}` — for the same result, the one reached at the earliest attempt ranks first —, `{runs}`, `{okRuns}`, `{attempts}`, `{bestRun}`, `{bestAttempt}`, `{minutes}`, `{seconds}`, `{fraction}`, `{units}`, `{timeMs}`, `{distance}`, `{col("Country")}` for any column of the participant file…), formulas on whole numbers (`{minutes * 60 + seconds}`; `/` is the whole division, `%` its remainder), functions (`pad`, `upper`, `lower`, `left`, `right`, `min`, `max`…) and conditions (`{if status == "OK"}…{elif status == "DQ"}…{else}…{end}`); `{{` and `}}` write a brace. A value holding the separator is quoted, as in CSV. For example, a column `{if status == "OK"}{minutes * 60 + seconds}.{pad(fraction, 2)}{else}{status}{end}` gives `73.24` for 1:13.24. A new event gets the format of the last event saved that measures a time (any competition), and a change of _Performance_ the format of the last one that measures the new one; the tab also copies the format of any other event.
- **Several Runs at Once on One Computer**: Each tab of the race page that times by hand or measures a distance takes its own manual line, `Manuel`, then `Manuel 2`… up to `Manuel 9`, kept on reload and freed when the tab closes, so several participants can run at once from one computer. The line is written in the line column of the results, and each tab lists the last runs of its own line.
- **Event Types**: The _Event types_ page of the administration (`/event-types`) keeps named settings ready, e.g. _Long jump_ or _Slow race_: every setting of an event (its basic, advanced and UDA export ones) but the period and access, which belong to each competition. A new type starts from the defaults or from the settings of an event. An event takes the settings of a type when it is created on the home page (a menu beside its name), or from the top of its basic settings (to save, or change first). It gets a copy: a type changed or removed later does not change it. The types are kept in `event-types.yaml` at the root of the working directory, which is not synced.
- **Themes**: The colours (a main and a second one, ready-made or chosen), the mode (light, dark, or that of the system), the background, the text, the title bar and its text, for the light and the dark pages, and the colour of the highlights (the winner of a duel in the bracket) of the pages: a general theme, on the _Theme_ tab of the Configuration page, and, for the pages of the events of a competition, the announcements of its finals and the PDF of their bracket, its own theme, on the _Theme_ tab of the settings of its events. Saved at once in a `theme.yaml` (of the working directory, of the competition), synced; a colour too light or too dark for text is adjusted to stay readable (see _Themes_ in `backend/README.md`).
- **Network Access**: The whole app works on the computer it runs on only. The other computers of the network can open the live and results pages of the open competitions, read-only; the synced ones exchange messages signed with the sync key (see `backend/README.md`).
- **Public Mirror**: The same app, started with `--mirror` on a server on the internet, shows the live and results pages to people who are not on the network. It only has what a computer of the competition publishes to it (see _Public mirror_ in `backend/README.md`).
- **Several Computers**: Instances on the same network with the same sync key in `config.yaml` find each other and keep their competitions, participants and results in sync (see `backend/README.md`).
- **Live Display**: The *Live* page shows the public what every synced computer is timing in an event (participant up next, running clocks, last times) and the ranking by best time (for the same time, the one reached at the earliest attempt first).
- **Real-Time UI Synchronization**: Low-latency WebSocket event distribution to connected Vue.js clients.
- **English, French and German**: The interface language is chosen with the flag at the right of the title bar, which opens the list of the languages, and remembered by the browser (the browser's language the first time). See *Translations* below to add one.

---

## 📂 Repository Structure

```
.
├── backend/                  # Node.js + TypeScript backend (see backend/README.md)
│   ├── src/
│   │   ├── middlewares/      # Serves the built frontend
│   │   ├── routes/           # REST API: a router for each domain (competitions, settings, results, lines...)
│   │   ├── services/         # What the app does: competitions/, results/ and runs/, hardware/ (USB devices), sync, finals...
│   │   ├── shared/           # Shared with the frontend (@shared): messages, API answers, settings, rules of the results
│   │   ├── tools/            # diagnose CLI to find devices and button bytes
│   │   ├── utils/            # Logger, files, working directory, browser opening
│   │   ├── websocket/        # Real-time WebSocket broadcasting server
│   │   ├── mirror/           # Public mirror of the live and results pages (--mirror)
│   │   └── server.ts         # Entry point: the timing app, or the mirror
│   ├── test/                 # Unit and API tests (Vitest)
│   ├── openapi.yaml          # OpenAPI 3.1 reference of the REST API
│   └── package.json
├── frontend/                 # Vue + TypeScript frontend (Vite)
│   ├── src/
│   │   ├── components/       # Navigation menu & competition switcher, device cards, race panels, line and device editors...
│   │   ├── composables/      # The state of the pages: lines, duels, ranking, announcements, WebSocket, dropdowns...
│   │   ├── config/           # Configuration form state
│   │   ├── event/            # Event settings form state
│   │   ├── race/             # Rules and texts of the race and live pages, without component
│   │   ├── locales/          # Interface texts: en.ts (the reference), fr.ts and de.ts
│   │   ├── api.ts            # Calls to the REST API: paths, answers and errors
│   │   ├── basePath.ts       # The path the app is served below (--base-path)
│   │   ├── i18n.ts           # Languages, the language choice and its memory
│   │   ├── selection.ts      # Selected competition & event, shared by the navigation bar and the race pages
│   │   ├── adminLock.ts      # Administration lock: hides the administration while the password is not typed
│   │   ├── pages/            # Race, live, diagnostics and configuration pages
│   │   └── main.ts           # Entry point
│   ├── scripts/
│   │   └── check-i18n.mjs    # Checks that the text keys used in the code exist (run by npm run build)
│   ├── test/                 # Unit and component tests (Vitest)
│   └── package.json
├── e2e/                      # End-to-end tests in a browser (Playwright), with simulated gates
├── sample-data/              # Example config.yaml, competition and sponsor images, copied into the data folder of the release packages
├── scripts/
│   └── package.mjs           # Builds standalone release packages (npm run package)
├── workdir/                  # Working directory in dev mode, not in git: config.yaml and the competitions
│   ├── config.yaml
│   ├── event-types.yaml      # Event types: settings ready to give an event (optional)
│   └── CFM26/                # One folder per competition...
│       └── 100m/             # ...one subfolder per event...
│           ├── config.yaml   # ...optional settings (time or distance, attempts, period, best time, time precision)...
│           ├── competitors.csv # ...with participant CSV files (UDA competitors export, or bib;name)
│           ├── CFM26-100m-results.csv     # Timed runs, written by the app
│           └── CFM26-100m-uda-results.csv # Best result of each participant, to import into the UDA
├── release/                  # Release packages, not in git
├── eslint.config.mjs         # Checks of the code beyond the compiler: import cycles, any, unused names
├── playwright.config.ts      # End-to-end test settings: server, browser
├── redocly.yaml              # Linter settings for backend/openapi.yaml (npx @redocly/cli lint)
├── package.json              # Root scripts: dev, dev:lan, build, start, package, lint, test, test:e2e
└── README.md                 # Root documentation
```

---

## ⚙️ Quick Start

### Prerequisites

- **Node.js**: v26 or higher (`nvm use` reads `.nvmrc`)
- **Linux Users**: USB HID access permissions (`udev` rules for non-root `/dev/hidraw*` access).

### Installation & Startup

1. **Configure Hardware Targets**:
   No configuration file is needed to start. Open the configuration page (`/config`) and add your devices (Vendor ID and Product ID): saving creates `config.yaml`, and its directory if needed.
   The file is kept in the directory the app runs from (`workdir/` with `npm run dev` from the root). To keep it elsewhere, set `TIMING_WORK_DIR=<dir>` or pass `--work-dir <dir>` (see `backend/README.md`).

2. **Run the Backend**:
   ```bash
   cd backend
   npm install
   npm run dev
   ```

   To open the dev app from the other computers of the network too, run `npm run dev:lan` from the root instead of
   `npm run dev`: it starts the backend and the frontend, and Vite shows the address to open (`Network: http://…:5173`).
   As with the built app, they only get the live and results pages.
   The firewall must let ports 5173 (frontend) and 3001 (backend, for the WebSocket) in.

---

## 📦 Packaging for Linux and Windows

```bash
nvm use
npm run package                      # the three packages
npm run package -- --platform win    # or only one: linux, win, node
```

This builds the app and creates, in `release/`:

- `timing-<version>-linux-x64.tar.gz`
- `timing-<version>-win-x64.zip`
- `timing-<version>-node.tar.gz`: the built app and its dependencies only, for a computer that has Node.js 26, e.g. the server of the public mirror. There is nothing to install nor to build: unpack it and start it with `node` (see its `README.txt`)

`<version>` is the date-time in UTC of the commit it was built from and that commit, e.g. `timing-20261116-1432-2beba2a-win-x64.zip`, so each package tells from which code it was made and when that code was committed; building the same commit again gives the same version. `-dirty` is added (e.g. `20261116-1432-2beba2a-dirty`) when the working tree had uncommitted changes: commit before building a release. Without git, or outside a git clone, the version is the build date-time alone (e.g. `20261116-1432`).

Each of the two others runs on a computer without Node.js or npm. It contains the built app, its production dependencies, the Node runtime (the same version as the one running the script, downloaded from nodejs.org and checked against the official checksums), a `data` folder, and a `README.txt` (English), `LISEZMOI.txt` (French) and `LIESMICH.txt` (German) that explain how to start the app and configure a device, with the Zadig procedure for mice on Windows. Their text is in `scripts/packageReadme.mjs`. Unpack it and run `timing.sh` / `timing.exe` (server) or `diagnose.sh` / `diagnose.cmd` (device diagnostics).

On Windows, the Node runtime is `timing.exe`, so the app starts from a file with its own icon (a `.cmd` file can only have the icon of all `.cmd` files). It is the Windows `node.exe` with the icon of the app (`frontend/public/favicon.svg`, turned into PNG images at each build with [resvg](https://github.com/thx/resvg-js)) and its name, changed with [resedit](https://github.com/jet2jet/resedit-js), and with `scripts/windowsLauncher.cjs` as its main script (a Node [single executable application](https://nodejs.org/api/single-executable-applications.html)): it starts the server, or the diagnostics with `diagnose` as its first argument (`diagnose.cmd`). Changing the file removes the Microsoft signature of `node.exe`: Windows SmartScreen may block the first start, which the README files explain.

The launchers open the app in its own window (Edge, Chrome or Chromium in app mode), which stops the app when it is closed and is closed when the app stops; on Windows, `timing.exe` runs without a console window, its logs in `%APPDATA%\cfm-timing\logs\timing.log` (see _The app window_ in `backend/README.md`).

The launchers use the `data` folder beside them as the working directory, whatever folder they are started from: `config.yaml` (devices) and the competition folders go there, and the results files are written there. It starts with the content of `sample-data/`, so the app has something to show on its first start: an example `config.yaml` (no sync key, three lines: two sharing the buttons of a mouse on a Logitech receiver, and a disabled one with a wired mouse for each gate, told apart by their USB port) an example competition (`Exemple`: two events with fictitious participants), and two sponsor images on the left (`sponsors`). Your own `workdir/` is never copied. Another folder chosen on the _Working folder_ tab of the configuration page is kept in the settings of the user, so it survives a restart and an update of the app (see `backend/README.md`); `TIMING_WORK_DIR` or `--work-dir <dir>` still select another folder, and win over it.

The script runs on Linux and Windows, but build the Linux package on Linux: archives made on Windows lose the executable permissions. Building the Windows zip on Linux needs `zip`.

---

## 🧪 Tests

```bash
npm test            # Checks the code (ESLint), then the unit tests of the backend and the frontend and the types of the tests
npm run lint        # Only the check of the code: import cycles, any, unused names
npm run test:e2e    # Builds the app, then runs the end-to-end tests in Chrome
```

- **Backend** (`backend/test`, Vitest): CSV and participant files, event settings and periods, the run from ready to result, attempts, the results file and its merge between computers, the runs of several lines at once, HID gate edges, device matching, `config.yaml` (lines and devices), and the HTTP API. Each test file works in its own temporary working directory.
- **Frontend** (`frontend/test`, Vitest in a simulated browser): participant search, time formats, the configuration form, the texts of every language (same keys and placeholders, plurals, language choice), and the participant picker and run panel components.
- **End-to-end** (`e2e`, Playwright): the built app in a browser against a server with its own temporary working directory, one for each worker of Playwright, so that the tests run side by side (`E2E_WORKERS`, by default half the processors and at most 6; `E2E_WORKERS=1` runs them one after the other): timing a run, two lines at once, failed and invalid runs, attempts, locked events, the live page and ranking, the results page, the configuration page, the language, and two computers syncing. There are no USB gates: the server is started with `TIMING_SIMULATE_GATES=1`, and the tests fire the start and finish crossings of the simulated lines over HTTP.

`npm run test:watch` in `backend` or `frontend` reruns the tests on each change. The end-to-end tests use the installed Google Chrome; with `E2E_CHANNEL=chromium` they use Playwright's Chromium instead (`npx playwright install chromium` once). On a failure, `npx playwright show-trace test-results/<test>/trace.zip` replays it step by step.

---

## 📄 License

Copyright (C) 2026 Bruno Macherel

This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version (`AGPL-3.0-or-later`). It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See [LICENSE](LICENSE) for the details.

If you let other people use a modified version over a network (e.g. its live page, or a public mirror), you must offer them its source code: change the address of the _Source code_ link of the app, `SOURCE_URL` in `frontend/src/sourceCode.ts`, to that of your version.

The dependencies keep their own licenses. Those bundled in the frontend are listed, with their texts, in `third-party-licenses.md`, written by the build in `frontend/dist`, and `THIRD-PARTY-LICENSES.md` in the release packages; those of the backend are in its `node_modules`. The license of the Node runtime is `NODE-LICENSE` in the packages that contain it.

The logos in `sample-data/sponsors` are not covered by this license: they belong to their respective owners.

---

## 🌐 Translations

The interface texts are in `frontend/src/locales`, with [vue-i18n](https://vue-i18n.intlify.dev/): `en.ts` is the reference, `fr.ts` the French translation and `de.ts` the German one. Components use `$t('race.participant')` in templates, `useI18n().t` in scripts, and `t` from `i18n.ts` in plain modules.

- **Change a text**: edit it in each language file. `{name}` is replaced by a value, `one | many` picks a form by count, and `{ } @ $ |` cannot be used as plain text.
- **Add a text**: add its key to `en.ts` and to every other language. `npm run build` fails when a key used in the code is missing from `en.ts` (`npm run check:i18n`), or when a language misses a key of `en.ts` (type check).
- **Add a language**: copy `en.ts` to `<code>.ts` (e.g. `es.ts`), translate it, then add it to `LOCALES` and `TEXTS` in `frontend/src/i18n.ts` (and a plural rule if it differs from English), and its flag to `frontend/src/components/nav/LanguageFlag.vue`. It then appears in the list of the languages of the title bar.

Only the texts of the language shown are loaded by the browser. Texts sent by the backend (validation problems, device errors and hints) are not translated.

