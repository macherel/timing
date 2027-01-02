# Hardware & Timing Backend Service

The backend reads USB HID devices (e.g. buttons or timing gates seen by the computer as a mouse, gamepad or custom HID device) with `node-hid`, turns byte patterns in their reports into race crossings, and pushes them live to the frontend over WebSockets. It runs on Windows and Linux.

---

## 🛠️ Tech Stack

- **Runtime**: Node.js 26+ (ES Modules). The project's `.nvmrc` selects it with `nvm use`
- **Language**: TypeScript
- **USB HID Interface**: `node-hid` (devices are rescanned every second to detect plug/unplug)
- **Config & Hot-Reload**: `yaml`, `fs.watchFile`
- **Timestamps**: ECMAScript `Temporal` API (built into Node 26, nanosecond precision)
- **Real-Time Transport**: `ws` (WebSockets)

---

## 📁 Project Structure

```
src/
├── server.ts                    # Entry point: starts the timing app, or the public mirror with --mirror
├── timingServer.ts              # The timing app: HTTP + WebSocket server, startup and shutdown
├── mirror/                      # The public mirror (see Public mirror)
│   ├── server.ts                # Its pages, its visitors and the computer that publishes
│   ├── store.ts                 # The published data, in memory and on the disk
│   ├── connection.ts            # The connection of the publisher to the mirror
│   └── protocol.ts              # The messages between the publisher and the mirror, and their signature
├── routes/                      # REST endpoints: api.ts puts together a router for each domain (lines.ts, results.ts...)
│   └── http.ts                  # What they share: the event of a request, the errors, the bodies read as bytes
├── middlewares/frontend.ts      # Serves the built frontend in production
├── websocket/wsServer.ts        # WebSocket server and broadcast to the UI
├── shared/                      # Shared with the frontend (@shared): messages, API answers, settings, rules of the results
├── utils/httpError.ts           # Why a request is refused, thrown by the services and the routes
├── utils/files.ts               # Writes a file whole or not at all, makes changes one after the other
├── utils/unknown.ts             # Reads values whose shape is not known (files, requests, other computers)
├── utils/logger.ts              # Scoped console logger
├── utils/networkAccess.ts       # What the other computers of the network may use of the API
├── utils/publicReads.ts         # The data of the live and results pages, for them and for the mirror
├── utils/port.ts                # The HTTP port asked for at the start
├── utils/basePath.ts            # The path the app is served below (--base-path / BASE_PATH)
├── utils/workDir.ts             # Working directory (--work-dir / TIMING_WORK_DIR) holding config.yaml
├── utils/openBrowser.ts         # Opens the default browser
├── utils/appWindow.ts           # The app window (--open): Edge, Chrome or Chromium in app mode, closed with the app
├── utils/shutdown.ts            # Stops the app, once (Ctrl+C, Quit the app, closing the app window)
├── tools/diagnose.ts            # `npm run diagnose`: find and test devices without the server
test/                            # Vitest tests (`npm test`), each file with its own temporary working directory
openapi.yaml                     # OpenAPI 3.1 reference of the REST API
└── services/
    ├── lines.ts                 # The timing lines of this computer (enabled lines of config.yaml, or simulated ones)
    ├── raceService.ts           # Routes the crossings of a line's gates to its run and broadcasts them
    ├── competitions/            # The competition folders
    │   ├── folders.ts           # Lists and creates the competitions and events
    │   ├── competitionState.ts  # competition.yaml: whether a whole competition is locked, or published
    │   ├── eventSettings.ts     # config.yaml of an event: what each setting must be, read, checked and written from one table
    │   ├── eventTypes.ts        # Event types: named settings to give an event (event-types.yaml)
    │   ├── participants.ts      # Reads the participant CSV files of an event
    │   ├── participantEdits.ts  # Adds, changes and removes a participant in them
    │   └── files.ts, eventFiles.ts  # Names of the files of an event; lists them, replaces a participant file
    ├── results/                 # The results of an event
    │   ├── eventResults.ts      # Every read and change of <competition>-<event>-results.csv, its resets and backups
    │   ├── rows.ts              # Its lines, and the time or distance they give
    │   ├── standings.ts         # What the rankings and the UDA export are made from
    │   └── udaExport.ts         # The text of the UDA export
    ├── runs/                    # The timed runs
    │   ├── runService.ts        # The steps of a run on a line: ready → running → result saved
    │   ├── lineRuns.ts          # The run and last result of each line
    │   ├── duelStarts.ts        # In finals, the starts that wait for the opponent
    │   ├── withoutRun.ts        # In finals, a duel decided without a run (absent, qualified)
    │   └── live.ts              # What this computer and the synced ones are doing
    ├── finals.ts, finalsBracket.ts  # Finals: the finalists, and their duels
    ├── syncService.ts           # Finds the other instances on the network and syncs the competition folders with them
    ├── openCompetitions.ts      # What the other computers of the network see: the open competitions
    ├── publicData.ts            # What the pages read about the published competitions
    ├── publishService.ts        # Publishes them on the public mirror: sends what changes
    ├── syncAuth.ts              # Signs the messages between synced computers with the sync key
    ├── adminLock.ts             # Administration lock: checks the adminPassword of config.yaml, gives the unlock tokens
    ├── hardwareService.ts       # Polls devices, opens those the lines use, routes reports to the line gates, tracks status
    └── hardware/
        ├── deviceConfig.ts      # config.yaml types, loading, validation and watching
        ├── deviceMatching.ts    # Matches system HID interfaces to config rules, explains mismatches
        ├── triggers.ts          # The gates of the lines on a device, edge detection on HID report bytes
        └── hidDiagnostics.ts    # Human-readable usages, hex dumps, bit diffs, failure hints
```

**Flow:** every second (and on a `config.yaml` change) `hardwareService` syncs devices → each HID report goes through the `triggers` of the device (the start and finish gates of the lines that use it) → a fired gate goes to `raceService` → `runService` times the run of the participant who is ready on that line, and `wsServer` broadcasts a `RACE_UPDATE`.

---

## 🔍 Setting Up a New Device

When you don't know yet how a device shows up, use the diagnose tool. It doesn't need the server running.

1. **List what the computer sees**

   ```bash
   npm run diagnose
   ```

   For each device: its VID/PID, every interface (path, HID usage, serial number, USB port), whether it can be opened (with the reason and a hint if not), and which `config.yaml` rule matches it.

2. **Find the button bits**

   ```bash
   npm run diagnose -- --listen 046d:c548          # every interface of a VID:PID
   npm run diagnose -- --listen <path>             # or one interface, path as shown by the list
   npm run diagnose -- --listen 046d:c548 --duration 30
   ```

   Keep the device still and press each button/gate 3 times, one at a time. Each changed report is printed with the bits that changed. On exit you get a summary that ignores movement bytes, with the `reportId`, `byteIndex`, `mask` and `value` of each button, to use as the `start` or `finish` of a line in `config.yaml`. The configuration page can also find them: _Detect the button_ on the start or finish of a line waits for a press on its device and fills them in.

3. **Check it live in the server**: open the diagnostics page of the frontend (`/diagnostics`, on `http://localhost:5173` with `npm run dev`, or `http://localhost:3001` after a build). It lists every HID interface on the computer, then has one tab per device, configured or not, with its interfaces grouped by USB interface number. Unfold an interface to see its state, the gates of the lines on it (pressed/idle) when a line uses it, the last report bit by bit and the last 50 changed reports. The interfaces that no line uses are opened only while their tab is shown (or while the configuration page detects a button on them), and never fire race events. Set `logReports: true` on a rule to also log every changed raw report in the backend console.

### Windows: mice and keyboards cannot be read

Windows opens mice and keyboards exclusively, so no application can read their reports. If the device shows up **only** as a mouse (usage `1/2`) or keyboard (`1/6`), the diagnose tool reports it as not readable on Windows. Options, in order of preference:

- the device often has **another interface** (vendor-defined usage page `65280`/`0xFF00` or higher) that carries the same data. Use it with `usagePage`/`usage` on the rule;
- switch the device to a **joystick/gamepad** or **raw HID** mode if it has one;
- otherwise, give its USB interface the **WinUSB** driver with Zadig, see below.

On Linux, everything can be read once the udev permission is set (see below).

### Windows: reading a mouse with WinUSB (Zadig)

Replacing the Windows driver of the mouse's USB interface with WinUSB hands it over to the app, which then reads it over USB (libusb) instead of HID. Windows no longer uses it as a mouse: it stops moving the pointer and clicking on screen, which is what you want for a mouse wired to a gate.

**Before you start**

- Use a mouse dedicated to timing, never the one you point with.
- Don't do it on a wireless receiver (Logitech Unifying or Bolt, etc.) that also serves your keyboard or your own mouse: they would stop working.
- You need administrator rights.
- The driver is installed for the model (VID:PID and interface), so every unit of this model plugged into this computer, on any USB port, gets WinUSB too.

**1. Find the USB interface of the mouse**

1. Plug in the mouse, start the app and open the diagnostics page (`/diagnostics`).
2. Open the tab of the mouse. Its interfaces table is grouped by **USB interface**: on Windows, each HID collection has its own row, so one USB interface can show several rows (mouse, media keys, vendor-defined…).
3. Note the number of the **USB interface** that holds the row with usage `1/2 (Mouse)`, and the **VID:PID** of the device. In the path, `MI_00` means interface 0, `MI_01` interface 1, and so on. A path without `MI_` means the device has a single interface (0).

**2. Install WinUSB with Zadig**

1. Download Zadig from <https://zadig.akeo.ie> and run it (accept the administrator prompt).
2. Menu **Options > List All Devices**.
3. In the list, pick the mouse. For a device with several interfaces, pick the entry ending with **(Interface N)**, N being the number noted above.
4. Check that **USB ID** shows the VID and PID of the device (and the interface number as third field for a device with several interfaces).
5. Choose **WinUSB** as the target driver (arrows on the right of the driver box), then click **Replace Driver** (or **Install Driver**). It takes a minute.

The other collections of the same USB interface (e.g. media keys) go with it. The other USB interfaces of the device keep their driver.

**3. Check it in the app**

1. Back on the diagnostics page, within about 3 seconds the interface shows up again under its USB interface, with a path like `usb:1-4:0` (bus-ports:interface) and the badge **read over USB (WinUSB)**. The app restarts nothing: it finds the interface while the page is open.
2. Unfold it and press the buttons: the reports and the changed bits are shown as on Linux. When the interface declares report IDs (or holds several collections), byte 0 of every report is the report ID: use `reportId` in the gates of the lines.
3. Click **+ Add to configuration** and use the device in the start or finish of a line as usual. Rules work the same as with HID: `usagePage`/`usage` (read from the HID report descriptor), `serialNumber`, and `usbPort`, which also works on Windows for these interfaces.

`npm run diagnose` does not list these interfaces yet: use the diagnostics page.

**If it doesn't work**

| Shown on the diagnostics page                 | Meaning                                                                                                          |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| The mouse still shows as usage `1/2` (HID)    | WinUSB went on another interface: check the interface number, or the device in Zadig.                            |
| `LIBUSB_ERROR_NOT_SUPPORTED` or `…_NOT_FOUND` | This interface has no WinUSB driver: install it on this interface (the hint gives the number).                   |
| `LIBUSB_ERROR_BUSY` or `…_ACCESS`             | Another program uses the interface (e.g. another copy of the app, or a virtual machine it is passed through to). |
| Name or usage unknown                         | The app could not read the device descriptors. It retries every few seconds. Replug the device if it lasts.      |

**Undo**

Give the interface its original driver back:

1. Open the **Device Manager** (right-click the Start button, or `devmgmt.msc`): the mouse is under **Universal Serial Bus devices**. If it is not there, plug it in, or tick **View > Show hidden devices**.
2. Right-click it > **Update driver** > **Browse my computer for drivers** > **Let me pick from a list of available drivers on my computer**.
3. Pick **USB Input Device**, then **Next**. Windows uses the interface as a mouse again (unplug and replug it if the pointer does not move yet).

If Windows puts WinUSB back when the mouse is replugged, remove the driver instead:

1. In the Device Manager, right-click the mouse > **Uninstall device**, tick **Attempt to remove the driver for this device**, confirm, then unplug and replug the mouse.
2. If WinUSB still comes back, the driver package made by Zadig is still installed. In an administrator command prompt, `pnputil /enum-drivers` lists it with provider **libwdi**: note its published name (`oemNN.inf`), run `pnputil /delete-driver oemNN.inf /uninstall /force`, then replug the mouse.

Do it for every USB interface you gave to WinUSB. The interface then shows up again as HID on the diagnostics page, and the app can no longer read it.

**Timing**

Listing USB devices blocks the app for a moment on Windows. So the app only looks for these interfaces every 3 seconds, only while a device used by a line is missing, while one of them fails, or while the diagnostics page is open, and never while a participant is ready or running: nothing then delays the timestamps of the crossings. Marking a participant ready waits for the end of a search already running (usually a fraction of a second). The interfaces already found keep working during a run, but a WinUSB device plugged in (or replugged) during a run is only found once the run ends.

---

## 🔧 Configuration (`config.yaml`)

The timing lines and the devices they use are declared in `config.yaml`, in the working directory. It can be edited in any text editor or with the form of the frontend's configuration page, in tabs: _Lines_ (`/config`), _Devices_ (`/config/devices`, with the discovery filter), _Network_ (`/config/network`: port, sync and public mirror) and _Access_ (`/config/access`: the administration password); the _Working folder_ tab (`/config/folder`) chooses the directory holding `config.yaml` (see _Working directory_). Each change is saved when its field is left, or a second later, without a button. What is wrong, e.g. a new line not complete yet, stays as it is in the file while the rest is saved, and the page says why: a change not saved yet is highlighted in orange, a field to correct in red. The page follows the file when it is changed outside it. Saving from the page rewrites the file in a standard layout, so comments are not kept. Changes made while the server is running are applied immediately. An invalid file is reported in the logs and ignored, and the current connections are kept.

A **line** is a track where one participant at a time is timed, from a crossing of its start gate to a crossing of its finish gate. A computer can time several lines at once (e.g. two lanes side by side, each with its operator). Each gate is a button of a **device** (a pattern of bits in its HID reports). Several lines can share a device, one button each, and one button can be the gate of several lines (e.g. one start for two lanes). Every computer also has the **manual line**, `Manuel`, after the lines of `config.yaml`: the line of the events timed by hand (see `trigger` in _Event settings_). It has no device, so no line of `config.yaml` can take its name.

### Working directory

The working directory is chosen in this order:

1. the `--work-dir <dir>` argument: `npm run dev -- --work-dir /srv/timing`, `node dist/server.js --work-dir /srv/timing`, `npm run diagnose -- --work-dir /srv/timing`;
2. the `TIMING_WORK_DIR` environment variable: `TIMING_WORK_DIR=/srv/timing npm run dev` (on Windows PowerShell: `$env:TIMING_WORK_DIR="C:\timing"; npm run dev`);
3. the directory chosen on the config page (_Working folder_ tab), when it exists;
4. the `TIMING_DEFAULT_WORK_DIR` environment variable (set by the packaged launchers to the `data` folder beside them);
5. the directory the app is started from (`backend/` with `npm run dev`, run from the root or from `backend/`; the repository root with the root `npm start`).

The _Working folder_ tab of the config page shows the directory in use and browses the disks of the computer to choose another one. _New folder_ creates a folder in the one shown, and a folder typed that does not exist is created on demand (on _Open_ or _Use this folder_). The change applies at once: the lines, devices, sync and administration password of its `config.yaml` (none without one) and its competitions replace the current ones, the lines forget their last results, and the open pages reload. It is refused while a participant is ready or running on a line. The port stays the one read at startup. The directory is saved in a settings file of the user, outside the app folder, so it is kept at the next starts and after an update of the app (a new package unpacked anywhere): `%APPDATA%\cfm-timing\settings.json` on Windows, `~/Library/Application Support/cfm-timing/settings.json` on macOS, `$XDG_CONFIG_HOME/cfm-timing/settings.json` (by default `~/.config/cfm-timing/settings.json`) elsewhere; `TIMING_SETTINGS_FILE` chooses another file (the tests use it). A saved directory not found at startup (e.g. on a USB stick that is not plugged in) is skipped, with a warning in the logs and on the tab. `--work-dir` and `TIMING_WORK_DIR` win over it: a directory chosen on the page while one of them is set is used until the next start only, which the tab tells.

A relative path is resolved against the directory the command is started from. The server logs the directory at startup, and the diagnostics page shows the config path. If the directory or `config.yaml` is missing, the server keeps running and picks up the file once it is created.

### The app window

With `--open` (the packaged launchers), the server shows the app in its own window once it listens: Microsoft Edge (always there on Windows), Google Chrome or Chromium in app mode (no address bar nor tabs), with a profile of its own in the folder of the user settings (`cfm-timing/browser`, beside `settings.json`), so the window keeps its size and the pages their choices across updates. `TIMING_BROWSER` chooses the browser (its path), or `default` for the default browser, which is also used when none of them is found.

The app owns this window: closing it stops the app, and stopping the app (_Quit the app_ in the menu, Ctrl+C) closes it, once the pages had half a second to close themselves. On Windows, the system also ends it when the app ends, even on a crash. A browser that ends within 5 seconds handed the window over to one already open with the same profile (code `0`, the app keeps running), or could not start (another code: the default browser opens). Other windows on the app, e.g. the live page on another screen or computer, cannot be closed by the app: they say it is stopped.

On Windows, `timing.exe` runs without a console window: it is a console program (`diagnose.cmd` needs one), so it starts itself again hidden and ends at once, its console window closing with it. The logs go to `%APPDATA%\cfm-timing\logs\timing.log` (the previous start in `timing.previous.log`), and an error that stops the server (e.g. a port already used) is shown in a message box with the last lines of the log. `timing.exe --console` keeps the console window, with the logs (Ctrl+C stops the app).

### Example `config.yaml`

```yaml
port: 3001           # Optional port of the app, read at startup (default 3001)
httpsPort: 3002      # Optional HTTPS port, for the other computers (default: port + 1; false: no HTTPS), see "HTTPS"
sync:                # Optional: sync with other computers, see "Syncing Several Computers"
  key: amber-otter-glide
mirror:              # Optional, on one computer only: publish on the public mirror, see "Public mirror"
  url: https://results.example.org
  key: the-key-of-the-mirror
adminPassword: "1234" # Optional: hides the administration pages and the event settings until it is typed
discoveryFilter:     # Optional default interface for all devices (1/2 = mouse)
  usagePage: 1
  usage: 2

lines:
  - name: "Line 1"          # Shown on the race and live pages, must be unique
    enabled: true
    start:
      device: "Receiver"    # Name of a device below
      reportId: 2           # Only reports starting with this byte (when several collections share a path)
      byteIndex: 1          # Byte of the HID report to inspect
      mask: 0x01            # Bits of that byte to compare
      value: 0x01           # Pressed while (byte & mask) === value
    finish:
      device: "Receiver"
      reportId: 2
      byteIndex: 1
      mask: 0x02
      value: 0x02

  - name: "Line 2"
    enabled: true
    start:
      device: "Receiver"
      reportId: 2
      byteIndex: 1
      mask: 0x04
      value: 0x04
    finish:
      device: "Finish gate 2"
      byteIndex: 0
      mask: 0x01
      value: 0x01
      edge: release         # Optional: record the crossing when the button is released

devices:
  - name: "Receiver"        # Device name: the lines refer to it, must be unique
    vendorId: 0x046d
    productId: 0xc548
    usbPort: "3-5"          # Optional: physical USB port (Linux, or Windows over WinUSB), shown on the diagnostics page

  - name: "Finish gate 2"
    vendorId: 0x1234
    productId: 0x0001
```

**Line fields**

| Field              | Required | Meaning                                                                                       |
| ------------------ | -------- | --------------------------------------------------------------------------------------------- |
| `name`             | yes      | Line name, shown on the race and live pages. Must be unique.                                  |
| `enabled`          | yes      | Whether the line is used. A disabled line is kept in the file but not shown or timed.         |
| `start`, `finish`  | yes      | The gate that starts the run, and the one that ends it (see _Gate fields_).                    |

**Gate fields** (`start` and `finish` of a line)

| Field                        | Required | Meaning                                                                                                                                                                                                                     |
| ---------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `device`                     | yes      | Name of a device of `devices`.                                                                                                                                                                                              |
| `reportId`                   | no       | Only check reports whose byte 0 has this value. Use it when several collections share one interface, otherwise reports of another collection can fire false presses/releases. The diagnose tool tells you when it's needed. |
| `byteIndex`, `mask`, `value` | yes      | The button is pressed while `(report[byteIndex] & mask) === value`.                                                                                                                                                         |
| `edge`                       | no       | `press` (default): the crossing is recorded when the button gets pressed; `release`: when it gets released.                                                                                                               |

**Device fields**

| Field                   | Required | Meaning                                                                                                                                              |
| ----------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                  | yes      | Device name, used by the gates of the lines. Must be unique.                                                                                         |
| `vendorId`, `productId` | yes      | USB IDs of the device.                                                                                                                               |
| `usagePage`, `usage`    | no       | Which HID interface of the device to use. Overrides `discoveryFilter` for this rule. Without both, the rule matches any interface of the device.     |
| `serialNumber`          | no       | Binds the rule to one unit. Many devices report an empty serial number, so use `usbPort` for those.                                                  |
| `usbPort`               | no       | Binds the rule to a physical USB port (Linux, and Windows for the interfaces given to WinUSB). Needed when several identical devices are plugged in. |
| `logReports`            | no       | `true` logs every changed raw report with the changed bits. For debugging only.                                                                      |

**Administration lock**: with `adminPassword`, the pages no longer show the links to the diagnostics and configuration pages, nor the event settings, until someone types the password with the discreet lock button at the right of the navigation bar. The same button locks them again. Each browser is unlocked on its own; changing the password or restarting the app locks them all again. It keeps the operators away from the settings, it is not a security barrier: the API stays open on this computer (not to the others, see _Network access_), but for locking and publishing a whole competition, which the server refuses while the administration is locked, and the password is stored as plain text in `config.yaml`.

Only the devices used by an enabled line are opened. A file without `lines` is valid but times nothing.

### Network access

The API answers in full only on the computer the app runs on, without a key. This is always on, there is no setting for it:

- **Other computers of the network**: only the live and results pages, and only to read. They have no menu nor list of the competitions: the address of the app leads to the live page of the last event shown in the browser, or of the first open one, and the title of the page changes the competition and event. The server gives them the few routes these pages read (`src/utils/publicReads.ts`, and `OTHER_READS` in `src/utils/networkAccess.ts`) and answers `403` (`code: localOnly`) to everything else: timing, results changes, `config.yaml`, files, shutdown. What their pages send over the WebSocket is ignored. A new route is closed to them until it is added there. Of the columns of the participant files, they only get those shown by the columns of the rankings (`col("…")` in `liveColumns` and `resultsColumns`), besides the bib, name and category: the other cells, such as a birth date or an e-mail, are never sent to them.
- **Open competitions only**: Only the open competitions are shown to them: those with at least one open event (during its period, or with `access: open`; an event without a period is open). All the events of an open competition are shown, so the results of those already over stay readable until its last event closes. A competition locked as a whole (see _Competition lock_) is not open. The others do not exist for them (`404`), and what is timed in them is left out of the live page.
- **Synced computers**: also the `/api/sync/…` routes, with each request signed with the sync key (see _Syncing Several Computers_).
- **Other websites** open in a browser of this computer: refused as well, by their `Origin` header and the host name they ask for.

A program or a person using this computer has the whole API. The live and results pages of the open competitions are open to anyone on the network, without a key.

### Public mirror

`node dist/server.js --mirror` starts the app as a public mirror, on a server on the internet: the live and results pages, read-only, for people who are not on the network of the competition. The mode is chosen when the app starts, and nothing of the timing app is loaded in it: no devices, administration, sync nor competition folders.

- **Published data**: one computer of the competition, the publisher, opens a connection to the mirror and sends what these pages read (the same answers another computer of its network gets), each time it changes, with the messages that refresh the pages. The mirror gives it as it is. When the publisher is away, the pages show what it sent last.
- **Only what changed**: a page reads the results and the ranking again after each run. It tells the mirror which version it has (`?since=` with its `ETag`), and only gets the lines and values changed since (`X-Timing-Delta`), or everything when its version is more than 20 changes old. The publisher sends its data the same way.
- **Publishing**: the publisher has the address and the key of the mirror in the `mirror` section of its `config.yaml` (the _Network_ tab of the configuration page, `/config/network`, which also shows the state of the connection; read again every few seconds). It sends the competitions with `published: true` in their `competition.yaml` (the globe on their row in the list of the competitions, shown once this computer has a mirror, and on the competitions already published), with all their events, whether they are open or not, until they are withdrawn. The results of an event are sent as soon as they change. Everything else (sponsors, portraits, themes, settings, files changed by hand) is compared with what the mirror has, at once after a change made on a page and every 30 s, and the differences are sent.
- **Without the internet**: the timing does not wait for the mirror. Once the connection is back, what is missing is sent, and what was withdrawn meanwhile is deleted. When the working directory cannot be read, the mirror is left as it is; with another working directory, it shows the competitions published there.
- **State of the publication**: `GET /api/mirror`.
- **Mirror key**: both have the same key, never sent. The mirror makes one at its first start, in the file `.mirror/key` of its working directory; `TIMING_MIRROR_KEY` gives another one, of at least 16 characters. The connection and each message are signed with it, so nobody else can publish. One computer publishes at a time.
- **Not encrypted by the app**: the mirror listens over HTTP only (`--port`, `PORT`, 3001 by default; on every address, or that of `--host`). Put it behind a web server that gives it HTTPS.
- **Storage**: the folder `.mirror` of its working directory (`--work-dir`, `TIMING_WORK_DIR`). What is withdrawn is deleted from it at once.
- **State**: `GET /api/status` also gives `mirror`: whether a computer publishes now (`connected`) and when the data last changed (`updatedAt`). The pages get it as `MIRROR_UPDATE`, 10 s after the publisher is gone: they then say until when they are up to date (after half a day, only the date), and the live page no longer shows the running clocks. They do the same when they lose the mirror.

#### Starting the mirror

On a server with Node.js 26, either from the archive `timing-<version>-node.tar.gz` (`npm run package -- --platform node`, see _Packaging_ in the main `README.md`), with nothing to install nor to build:

```bash
tar -xzf timing-<version>-node.tar.gz
cd timing-<version>-node
node app/backend/dist/server.js --mirror --work-dir /srv/timing-mirror --port 3001 --host 127.0.0.1
```

or from a copy of this repository:

```bash
npm ci --prefix backend
npm ci --prefix frontend
npm run build
node backend/dist/server.js --mirror --work-dir /srv/timing-mirror --port 3001 --host 127.0.0.1
```

- `--work-dir` is the folder that keeps the key and what is published, in its `.mirror` folder: always give the same one, outside the sources. Without it, the folder is chosen as for the timing app (see _Working directory_), in the end the one the command is run from: a mirror started from elsewhere would have another key and no data. Its key, to type on the computer that publishes, is in `.mirror/key`.
- `--host 127.0.0.1` only lets the web server of the same computer in. Leave it out when that server is on another one.
- `--base-path /timing` serves it below a path of the site rather than at its root (see _Base path_).
- The app runs until it is stopped (`Ctrl+C`, `SIGTERM`); what is published is found again at the next start.
- The web server that gives the HTTPS passes every request to it, WebSockets included. With [Caddy](https://caddyserver.com), which gets the certificate by itself, this whole `Caddyfile` is enough:

  ```
  results.example.org {
      reverse_proxy 127.0.0.1:3001
  }
  ```

  With nginx, the WebSockets need `proxy_http_version 1.1`, `proxy_set_header Upgrade $http_upgrade` and `proxy_set_header Connection "upgrade"`.
- To update it: get the new archive or sources, run the same commands again and restart it, with the same `--work-dir`. Use the same version on the computer that publishes.

### HTTPS

The other computers of the network open the app over HTTPS: browsers allow some features only in a secure context, which over HTTP is only `localhost` (e.g. keeping the screen on during a run, see `frontend/src/composables/useWakeLock.ts`). Beside its HTTP port, the app listens over HTTPS on the HTTP port + 1 (3002 by default): `httpsPort` in `config.yaml` (the _Network_ tab of the configuration page), `--https-port <n>` or `HTTPS_PORT` choose another one, `false` (or `off`) none. The HTTP port stays for this computer and for the sync between computers.

Its certificate is signed by an authority of this computer, made at the first start and kept with the settings of the user (the `https` folder beside `settings.json`, see _Working directory_): `ca.crt` and `ca.key`, valid 10 years, then `server.crt` and `server.key`, for `localhost`, the name of the computer (and `<name>.local`) and its IPv4 addresses, made again at startup when one of them changes or when it expires within a month (397 days at most), signed by the same authority. The _Network_ tab lists the HTTPS addresses to open on the other computers, and downloads the certificate of the authority (`GET /api/https/ca.crt`, with its SHA-256 fingerprint): installed once on each of them as a trusted root authority, their browser opens the app without a warning. Without it, the browser warns before opening the page.

### Linux permissions

The backend opens `/dev/hidrawN` directly. Give your user access with a udev rule, for example in `/etc/udev/rules.d/99-timing.rules` (the diagnose tool prints the exact line for a device it cannot open):

```
KERNEL=="hidraw*", ATTRS{idVendor}=="046d", ATTRS{idProduct}=="c548", MODE="0660", GROUP="plugdev"
```

Windows needs no permission setup for readable devices. For a mouse or keyboard, see [Windows: reading a mouse with WinUSB (Zadig)](#windows-reading-a-mouse-with-winusb-zadig).

### Linux: keeping a mouse from clicking on screen

On Linux, the kernel sends the reports of a mouse both to `/dev/hidrawN`, which the app reads, and to the desktop, which moves the pointer and clicks with them. A press on a gate then also clicks wherever the pointer is. To stop that, tell libinput (used by Wayland and by X11 by default) to ignore the mouse with another udev rule, for example in the same file:

```
SUBSYSTEM=="input", KERNEL=="competition*", ATTRS{id/vendor}=="046d", ATTRS{id/product}=="4055", ENV{LIBINPUT_IGNORE_DEVICE}="1"
```

Then run `sudo udevadm control --reload && sudo udevadm trigger` and replug the device (or log in again). The app keeps reading it through hidraw.

- `id/vendor` and `id/product` are those of the input device: `cat /proc/bus/input/devices` lists the input devices, each with its IDs (`I:` line, `Vendor=` and `Product=`), its name (`N:`) and its `eventN` (`H:`).
- A wireless mouse behind a Logitech Unifying receiver has its own product ID (e.g. `Logitech Wireless Device PID:4055`): the rule then only affects that mouse. Other receivers (e.g. Logitech Bolt) give the mouse the product ID of the receiver: the rule then affects every mouse paired to it.
- To check: `udevadm info /dev/input/eventN | grep LIBINPUT` shows `LIBINPUT_IGNORE_DEVICE=1`.
- To undo: remove the line, reload the rules and replug the device.
- Use a mouse dedicated to timing, never the one you point with.

---

## 🏁 Competitions and Participants

The home page of the app lists the competitions found in the working directory. Each competition is a folder, each event a subfolder, and an event holds one or more participant CSV files (e.g. one per category), merged in the app. The folders can be created by hand, or from the home page unless the administration is locked (_+ New competition_, _+ New event_; a new event gets a `config.yaml` of default settings, so the sync copies it to the other computers, while a competition without an event stays on this computer). The _Data_ tab of the settings page of an event downloads and replaces its participant files (5 MB at most each); an event without one gets its file there, saved as `<competition>-<event>-competitors.csv` whatever its name, and none is added to an event that has some. A CSV file can also be dropped on the _Participants_ of this tab: it is the first file of the event, or replaces the only one, or the one of the row it is dropped on when there are several (new participants reset the results: the runs timed so far are first saved, with their UDA export and the participant files they were timed for, to a folder of the event's `backup` folder named by the last change of the results, each file suffixed by that date and the participant files prefixed as the results files, e.g. `backup/2026-11-05_08-03-09/CFM26-100m-men-2026-11-05_08-03-09.csv`, then dropped, and the results file and its UDA export removed until the next run; `results-reset.yaml` records when, and the sync takes both to the other computers, which drop the runs started before too, after saving any their backup lacks); the same tab downloads its results and their UDA export, and the files of each backup; a file removed by hand comes back from a synced computer that still has it:

```
<working directory>/
├── config.yaml
├── theme.yaml                # optional general theme, written by the app
├── sponsors/                 # optional sponsor images of every competition
├── CFM26/
│   ├── theme.yaml            # optional theme of the competition, written by the app
│   ├── sponsors/             # optional sponsor images of the competition
│   ├── 100m/
│   │   ├── sponsors/         # optional sponsor images of the event
│   │   ├── config.yaml       # optional event settings
│   │   ├── femmes.csv
│   │   ├── hommes.csv
│   │   ├── CFM26-100m-results.csv      # written by the app
│   │   ├── CFM26-100m-uda-results.csv  # written by the app, for the UDA
│   │   ├── results-reset.yaml          # written by the app: when the participants last changed
│   │   └── backup/                     # written by the app: results, UDA export and participants saved
│   │       └── 2026-11-05_08-03-09/    # before the participants changed
│   └── Lenteur/
│       └── CFM26-Lenteur-competitors.csv
└── UNICON22/
    └── ...
```

A CSV file has a header row naming its columns, as the competitors export of the UDA (Unicycling Data Application):

```csv
ID,LastName,FirstName,Country,Gender,Age Group
1,Vasseur,Ninon,France,Female,Junior F
2,Guérin,Hugo,France,Male,Sénior M
```

- Columns are found by their name, ignoring case, accents, spaces, `-` and `_`: the bib is `ID`, `bib`, `dossard`, `number` or `numéro`; the name is `FirstName` (`prénom`) and `LastName` (`surname`), shown as "Ninon Vasseur" with the first letter of each word in uppercase and the others in lowercase (`VASSEUR` → `Vasseur`, `jean-luc` → `Jean-Luc`), or a single `name` (`nom`, `full name`) column; the category is `Age Group`, `category` or `catégorie`. Other columns are ignored.
- The category is shown next to the name on the race and live pages. It comes from the `Age Group` (`category`, `catégorie`) column; without this column, or when the cell is empty, the participant has none.
- Without a header row naming a bib and a name, the bib is in the first column and the name in the second:

  ```csv
  bib;name
  1;Ninon Vasseur
  2;Hugo Guérin
  ```

- The separator is detected from the first line: semicolon (French Excel), comma or tab. Quoted cells (`"Dupont, Jean"`) are supported.
- The first line is skipped when its bib is not a number (header row).
- `<competition>-<event>-results.csv` and `<competition>-<event>-uda-results.csv` are not participant lists, nor is any file in the UDA results format (`bib,status,minutes,seconds,fraction` lines, see below), whatever its name.
- UTF-8 (with or without BOM) and Windows-1252 (Excel on Windows) are both read correctly.
- Rows with a bib that is not a number, without a name, or with a bib already used in the event are skipped and listed on the race page.
- Files are read on every request: reload the page after adding or editing them by hand.

### Themes

The colours and the mode of the pages. The general theme is that of every page; a competition can have its own, for the pages of its events (race, results, live and settings), the announcements of its finals and the PDF of their bracket. Unless the administration is locked, the general theme is changed on the _Theme_ tab of the Configuration page, and that of a competition on the _Theme_ tab of the settings of any of its events: a ready-made theme, or each colour chosen, and the mode; a preview shows it with the title of the event (on the Configuration page, of the first competition). Each change is shown at once, saved at once, followed by the open pages and synced. A competition uses the general theme until its own is changed, and goes back to it with _Use the general theme_.

- **Main colour**: buttons, links, the first finalist (on the left) of the announcement of a duel, the PDF of finals. **Second colour**: the second finalist (on the right) of the announcement of a duel. With another theme than the default one, a band of both colours runs under the title bar. The icon of the app (the stopwatch of the menu button and of the browser tab) takes the main colour.
- A colour too light (or too dark) for text is darkened on a light page, lightened on a dark one, its hue and saturation kept, until it is readable (a contrast of 4.5 at least); the large areas of colour take it as it is. The buttons and links take the main colour, else the second one, else a charcoal grey: the first that does not look red, as chosen or once made readable on the pages of the mode (a pink darkened for a light page turns red).
- **Mode**: `auto` (that of the system, the default), `light` or `dark`.
- **Page**: the background of the pages (the cards and the lines follow it), the colour of their text (kept readable on the background) the background of the title bar (its menus keep the colours of the page) and its text (automatic: white or black, whichever is readable; a colour chosen is adjusted to stay readable on the bar). Each is _Automatic_ (that of the mode), or a colour for the light pages and one for the dark pages: _Propose_ beside one gives it a colour from that of the other mode (a background or a text of the same hue with its lightness the other way round, a title bar darker for the dark pages, lighter for the light ones, the text of the title bar the same made readable on the other bar).
- **Highlights**: the winner of a duel in the bracket, the run that just ended on the live page, the participant searched for in the results page: a tint and a line in the second colour (the default) or the main one, or a colour for the light pages and one for the dark pages, adjusted to stand out on the background (a contrast of 3 at least).
- **Ready-made themes**: Violet, Ocean, Forest, Fire, Night (dark pages), Candy and CFM (the red and the pink of its logo), each with its two colours, its title bar and its background, light and dark.

They are kept in a `theme.yaml`, in the working directory (the general theme) and in the competition folder (its own), written by the app:

```yaml
primary: '#0b6bcb'   # the main colour, #rrggbb
secondary: '#f5a623' # the second colour
mode: dark           # auto, light or dark
background:          # auto, or a colour for each mode (one colour: for both)
  light: '#f3f8fd'
  dark: '#0b1622'
text: auto
titleBar:
  light: '#0a3d6e'
  dark: '#062440'
titleBarText: auto   # auto (white or black), or a colour for each mode
highlight: secondary # secondary or primary (that colour of the theme), or a colour for each mode
```

A setting missing or invalid is the one of the general theme (for a competition), else the default one (`#7a1fd1`, `#e8590c`, `auto`, the highlights in the second colour); what is invalid is shown on the _Theme_ tab. A competition back to the general theme keeps a `theme.yaml` without settings: a removed file would come back from a synced computer.

### Sponsors

The live and results pages of an event show sponsor images: those of the `sponsors` folders of the working directory (every competition), of the competition and of the event, all sorted by name, whatever their folder. Each image has its place: at the bottom (the default), on the left or on the right (columns), or at the top, on the left or on the right of the title. Each zone has its settings: the size of its images, their height in a row (64 px at the bottom, 32 px at the top by default) or their width in a column (120 px by default); and, when they do not fit, the speed of their scrolling (40 px/s by default, 0 for none: those that do not fit are cut) and its direction (from right to left in a row, from top to bottom in a column by default, or the other way). A folder can set each of them for a zone, the folder of the event winning over the one of the competition, which wins over the one of the working directory. The images (`.png`, `.jpg`, `.jpeg`, `.gif`, `.svg`, `.webp`, `.avif`, 5 MB at most) of a zone are centred when they fit, else they scroll continuously. Unless the administration is locked, they are managed on the _Sponsors_ tab of the Configuration page (the folder of the working directory) and on the _Sponsors_ tab of the settings of an event (the folders of its competition and of itself). There, each folder shows its zones laid out as on the pages, with the images of the wider folders greyed (they are changed in their own folder): an image is dragged from one zone to another to move it, images of the computer are dropped on a zone to add them there, and the cross on an image deletes it. The centre changes the image chosen (its name, the extension kept; its zone; its deletion) and its zone (its settings, adding images to it). Each change is saved at once, and the open pages follow it. They can also be copied by hand into the folders (reload the page then). The places and the settings of the zones are kept in the `sponsors.yaml` of the folder, written by the app:

```yaml
images:
  club.png: bottom # bottom, left, right, top-left or top-right
  town.svg: top-right
# Settings of a zone, each one, when not set, the one of the wider folder, else the default one: the size in pixels
# of its images, height at the bottom (24 to 240) and at the top (16 to 120), width on the left and the right (40 to
# 400); the speed of their scrolling in pixels per second (0 to 400, 0: none); its direction, forward (from right to
# left, from bottom to top) or backward (the other way)
zones:
  bottom: { size: 80, speed: 60 }
  left: { direction: forward }
# Images deleted or renamed, so that the sync removes them on the other computers too
removed:
  - old-logo.png
```

On a phone (a window at most 720 px wide or 500 px high), every image is in a single thin band at the bottom, 28 px high, whatever its place: the columns and the title bar leave no room to the page.

An image missing from `images` is at the bottom. A `sponsors` folder is not a competition nor an event (no competition or event can be named so), and its subfolders and other files are ignored. An uploaded image must be what its extension says (checked on its first bytes); an SVG image is served without running anything.

### Competition lock (`competition.yaml`)

Unless the administration is locked, a whole competition can be locked at once, with the padlock on its row in the list of the competitions (_Competitions_ in the menu); while the administration is locked, the padlock only shows on the locked competitions. Whatever the period and the access of its events (`access: open` included), no run can be timed and no result changed in any of them, and the other computers of the network no longer see it. The settings of the events are kept: each one follows them again once the competition is unlocked. It is saved in the `competition.yaml` of the competition folder (`locked: true` or `false`), which is synced: the other timing computers lock it too.

### Event settings (`config.yaml`)

An event folder can hold a `config.yaml` with its settings (not to be confused with the device `config.yaml` at the root of the working directory). They are edited on the settings page of the event, `/<competition>/<event>/config` (the gear beside the title of its pages), or by hand. Every setting is optional:

```yaml
# How the event is won: ranking (default) or finals (see Finals below)
format: ranking

# Runs allowed per participant. Remove for unlimited attempts.
attempts: 3

# Period when runs can be timed and results changed, from start (included) to end (excluded).
start: 2026-11-05T07:00Z
end: 2026-11-06T17:00Z

# When runs can be timed and results changed: auto (during the period), open (always) or locked (never)
access: auto

# Which time is the best: shortest (a race) or longest (a slow race)
best: shortest

# Unit of the times: second, tenth, hundredth or thousandth
precision: hundredth
# How a time is brought to that unit: truncate, nearest or up
rounding: up

# The title of the pages of the event (also in full screen), instead of the competition and event (empty by default)
displayName: ""
# How many of the last runs of a line the race page shows (0: none)
recentRuns: 3
# How many participants the ranking of the live page shows (5 by default)
rankingRows: 5
# How many seconds a participant who just ran stays highlighted in that ranking (15 by default, 0: never)
highlightSeconds: 15
# Or until another participant finishes a run on the same line (false by default)
highlightUntilNext: false
# Whether, during a run, that ranking shows the participant at their virtual rank (false by default)
virtualRanking: false
# The columns of that ranking, and of the ranking of the results page, as those of the UDA export (the usual ones
# by default)
#liveColumns:
#  - title: "#"
#    value: "{rank}"
#  - title: Name
#    value: "{name}"
#  - title: Time
#    value: "{liveBest}"
#resultsColumns: …
# What starts and finishes the runs: gates (default) or keyboard (timed by hand)
trigger: gates
# The key of an event timed by hand (the code of a key in the browser), Space by default
triggerKey: Space
# How the race page alerts that it lost the focus during a run: it flashes, it beeps (both true by default)
focusFlash: true
focusSound: true
```

- `attempts`: how many runs each participant may do. `OK` and `DQ` runs use up an attempt; `INVALID` runs do not (the participant is not at fault, so they run again). Once all attempts are used, the participant cannot be made ready: the race page shows "All 3 attempt(s) used" and disables _Ready to start_. Setting a run back to `INVALID` frees an attempt.
- `start`, `end`: the period when the event is open, from `start` until `end` (excluded), as ISO 8601 date-times in UTC (`2026-11-05T07:00Z`), so they mean the same moment whatever the time zone of the server or the browser. Any offset is accepted (`2026-11-05T08:00+01:00`) and saved converted to UTC. Either can be left out. Seconds are ignored. A date-time without an offset (`2026-11-05T08:00` or `2026-11-05 08:00`) is read in the server's time zone; a date alone means the whole day (`start: 2026-11-05` opens at 00:00, `end: 2026-11-06` closes at the end of that day). The settings form and the messages show them in local time; the form saves them in UTC. Outside the period (with `access: auto`), getting a participant ready and changing a result's status are refused, so nothing is changed by accident; the race page says the event is closed and disables these actions. A run already in progress can still end. The settings themselves can always be edited, to correct the period. A `start` that is not before `end` is ignored.
- `access`: when runs can be timed and results changed, one of:
  - `auto` (default): during the `start` - `end` period;
  - `open`: always, ignoring the period, e.g. to correct a result after the competition (the race page reminds that the event is forced open while the period would close it);
  - `locked`: never, the results are final (the race page says they are locked).

  It is the _Runs and result changes_ choice on the settings page of the event.

- `best`: which time is a participant's best result, and ranks first: `shortest` (default, a race) or `longest` (a slow race, where the slowest participant wins). It decides the run highlighted as best on the race page, the ranking of the live page and the time written to `<competition>-<event>-uda-results.csv`, which is rewritten when the setting changes. It is the _Best time_ choice on the settings page of the event.
- `precision`, `rounding`: the unit of the times (`second`, `tenth`, `hundredth` or `thousandth`, default `hundredth`) and how the measured time is brought to it: `truncate` (the digits beyond are dropped), `nearest` (a half goes up) or `up` (any fraction counts as a whole unit, the default). In hundredths, 12.3401 s gives 12.34 truncated or to the nearest, and 12.35 up. The rounding is done on the exact time between the two hardware timestamps (to the nanosecond). This time is the one shown on the race and live pages, compared to find the best run and the ranking (two times equal at this precision are tied), and written to `<competition>-<event>-uda-results.csv`. `<competition>-<event>-results.csv` keeps the exact start and finish, so a change applies to the runs already timed too, and `<competition>-<event>-uda-results.csv` is rewritten. They are the _Time precision_ and _Rounding_ choices on the settings page of the event.
- `displayName`: the name shown as the title of the pages of the event (e.g. `100 m Men – Final`), instead of the competition and event; empty by default (they are shown). At most 100 characters. An event type does not keep it, as the period and access. In full screen (F11, or the button of the title bar on the race, live and results pages; Escape to leave), the pages of an event show only that title, as text: no menu, buttons nor arrow to change the event. It is the _Display name_ field of the _Display · All pages_ group of the _Advanced settings_ tab.
- `recentRuns`: how many of the last runs of the line the race page shows, below the participant (default `3`, `0` hides them). They are the runs of the event whose `computer` and `line` columns in `<competition>-<event>-results.csv` are this computer and the chosen line, the latest start first, with their bib, name, time, start and status. The list is read only: a status is changed in the results of the participant. It is the _Last runs shown_ field on the settings page of the event.
- `rankingRows`: how many participants the ranking of the live page shows, the best first (default `5`). A participant whose run just ended (highlighted for `highlightSeconds`) is always shown with the participants just before and after them in the ranking: below the first ones when not among them, and the one after the last of them when they are that last one; an ellipsis row stands for the participants left out.
- `highlightSeconds`: how many seconds a participant whose run just ended stays highlighted in the ranking of the live page, and shown with their neighbours (default `15`, `0`: never). While highlighted, the result of the run that just ended is shown for information, smaller, beside their best when it is not their best: its time or distance, or its status (_Failed_, _Invalid_). It is the _Highlight of a participant who just ran_ field on the _Advanced settings_ tab.
- `highlightUntilNext`: with `true`, a participant whose run just ended stays highlighted (and shown) until another participant finishes a run on the same line of the same computer, however long it takes; `highlightSeconds` is then ignored. `false` by default. It is the _Until the next participant finishes on the same line_ choice beside `highlightSeconds`.
- `virtualRanking`: with `true`, during a run, the ranking of the live page shows the participant running at their virtual rank, while their time so far is better than their best (or for their first time): where it would rank among the best results of the others, with the running clock in the colour of the card (green, orange or red). They are then shown twice: also with their best, at their real rank. Otherwise they stay at their real rank only, with their best as the main time and the time so far smaller before it, as once the run ended. The ranks of the other participants do not change during the run. The rows of the participant are shown with the participants before and after them, as for a participant who just ran. `false` by default: the ranking shows the best of each participant only. It is the _Virtual rank in the ranking during a run_ choice of the _Advanced settings_ tab.
- `liveColumns`, `resultsColumns`: the columns of the ranking of the live page and of the results page, written as those of the UDA export (`udaColumns`, see below): each has a `title` (a template with the variables of the header, and `lang`, the language of the page: `fr`, `en` or `de`, to write a title in each language, e.g. `{if lang == "fr"}Rang{elif lang == "de"}Platz{else}Rank{end}`) and a `value` (a template with the variables of a line of the UDA export, `col("…")` included). An empty title is the usual title of the variable of the value, in the language of the page (`#` for `rank`, _Bib_ for `bib`, _Name_ for `name`, _Best time_ for `best` or `liveBest`, _Number of runs_ for `attempts`…), when the value uses that variable only. More variables: `lang`, the language of the page, in values too; `best`, the best result as the page shows it (e.g. `12.35`), and, for the live page only, `liveBest`: alone in the value of its column, the cell of the best result as the page shows it (during a run at the virtual rank, the running clock in colour; for a participant who just ran, the result of that run smaller before the best); in a longer value, the best result, or during a run the time so far. On the live page, the rank of a run at its virtual rank is its virtual rank. Not set (`null`): the usual columns (rank, bib, name, best result, number of runs), with empty titles, so in the language of the page. They are the _Ranking columns_ lists of the _Display · Live page_ and _Display · Results page_ groups of the _Advanced settings_ tab, where the columns are added, removed and moved.
- `trigger`: what starts and finishes the runs. `gates` (default): the start and finish gates of the line chosen on the race page. `keyboard`: the event is timed by hand, on the manual line `Manuel` of the computer, and the race page asks for no line. While a participant is ready, a press on its `triggerKey` starts their run; while they run, the next press finishes it. The press is sent to the server at once (`POST /api/lines/{line}/key`) and timestamped when it arrives, so the time includes the reaction of the operator and a few milliseconds of network, the same at the start and the finish. The key is not taken while no participant is ready, nor in a text field; during a run it never clicks the focused button. As there is one keyboard, a computer times one run by hand at a time. A participant of an event timed by hand cannot be made ready on a line of gates, nor one of an event timed by the gates on the manual line. It is the _Trigger_ choice on the settings page of the event.
- `triggerKey`: the key of an event timed by hand, `Space` (the space bar) by default. It is the `KeyboardEvent.code` of the browser, that names the key by its place on the keyboard whatever its layout: `Enter`, `NumpadEnter`, `ArrowDown`, `KeyA` (the key of A on a QWERTY keyboard, of Q on an AZERTY one), `Digit1`… The settings page shows it when the trigger is _Manual_: _Change the key_, then press the new one: any key, Tab, Esc, Shift, Ctrl, Alt or Menu too, but the Windows key, whose release opens the Start menu of the system (a modifier key then starts and finishes the runs on its own; another key pressed with Ctrl, Alt or Meta is a shortcut, not a press).
- `focusFlash`, `focusSound`: while a participant is ready or running on the line of a race page, that page cannot be left for another one until the run ends (the menu and the race / live switch are disabled, the links and the back button of the browser do nothing but say why). If the page loses the focus meanwhile (another window or tab is clicked), the trigger key and the screen are no longer followed, so it alerts it until it is clicked again: a red frame and a message, flashing with `focusFlash`, and the title of its tab alternating with a warning; a beep every second with `focusSound`. Both are `true` by default. The beep needs the page to have been clicked or typed in once, as browsers only play sound after that. They are the _Page out of focus during a run_ choices on the _Advanced settings_ tab.

- The file is read on every request. A wrong or unknown setting is ignored and listed on the race page.
- The settings page of the event (`/<competition>/<event>/config`, the gear beside the title "CFM26 · 100m ▾" of its pages) edits these settings and saves the file (created if needed). Each change is saved when its field is left, or a second later, without a button. They are in two tabs: _Basic settings_ (`attempts`, `best`, `trigger`, `triggerKey`, and the lock: `start`, `end`, `access`) and _Advanced settings_ (`/config/advanced`: `precision`, `rounding`, `recentRuns`, `focusFlash`, `focusSound`); the UDA export is in the _Data_ tab (`/config/data`). A setting that is wrong, in red, stays as it is in the file while the others are saved, and the page says why; a change not saved yet is in orange. Saving from the page rewrites the file in a standard layout: comments are not kept, other settings are. Every open page gets the new settings.

### Rules

The rules of an event, which the race page shows (_Rules_, beside the line): on the _Rules_ tab of its settings, either a text written in Markdown (titles, bold, lists, links, tables…, with a preview) or a PDF (20 MB at most). Each change is saved a moment later, followed by the open pages and synced; a text only replaces a PDF once confirmed. They are in the event folder: `rules.md` or `rules.pdf`. Removing them, or choosing the other kind, empties the file rather than deleting it, so the other computers get the change; an empty file is no rules.

### Finals

With `format: finals`, an event is run in duels, the winners going on to the next round. Its participants are the first ones of the ranking of another event of the same competition: it needs no participant file (those it has are ignored).

```yaml
format: finals
# The event whose ranking gives the finalists (an event won by its ranking)
finalsSource: 100m
# How many of its first participants (2 to 64, 8 by default)
finalists: 8
# Bibs set aside: the next participants of the ranking take their places
finalsExcluded: ["12"]
# The finalists who have a place of their own in the ranking of the finals (all when not set)
rankedFilter: { column: Nation, match: equals, value: FRA }
# Whether the losers of the semifinals meet in a small final, before the final (false by default)
smallFinal: true
# Whether a finalist can only start once their opponent is ready too (true by default)
waitForOpponent: true
# Whether the live page shows the portraits of the finalists, in the bracket and on the lines (true by default)
livePortraits: true
# The places of the finalists in the qualification beside them in the brackets: none, first (round, the default) or all
bracketSeeds: first
# Whether the live page announces each duel and its winner on the whole screen (true by default)
announcements: true
# How long it announces a duel (its finalists cannot get ready meanwhile) and its winner, and animates the podium, in
# seconds (3 to 30; 6.5, 7.5 and 9 by default)
duelSeconds: 6.5
winnerSeconds: 7.5
podiumSeconds: 9
# Runs of each finalist in a duel, the best one counts (1 when not set)
attempts: 1
```

- **Filter**: _Filter of the participants_ (`finalsFilter`) keeps only the participants of the source whose cell of a column of their file, written by its title, contains, starts with, ends with or is a value, case sensitive (`column: category` is their category, whatever the title of its column); the finalists are then the first ones of the ranking among them, e.g. `finalsFilter: { column: Age Group, match: endsWith, value: F }`. The settings say how many ranked participants match.
- **Ranking of a part of the finalists**: _Finalists with a place in the ranking_ (`rankedFilter`, the same kind of filter) gives a place of their own to the finalists who match only, e.g. a national ranking (and podium) with foreigners among the finalists: `rankedFilter: { column: Nation, match: equals, value: FRA }`. The others share the place of the next one behind who matches (ex aequo): with A (FRA) first, B (BEL) second and C (FRA) third, A is 1st, C 2nd, then B 2nd too, listed after C. Their name is followed by a `*` on the race, live and results pages and in the bracket of the PDF. It applies to the rankings of the pages, the `{rank}` and `{categoryRank}` of the UDA export (those who do not match are left out of the places of their category too) and the PDF.
- **Bracket**: the first finalist meets the last one, the second the one before the last, and so on; the first two can only meet in the final. When the number of finalists is not a power of two, the first ones are exempt from the first round (with 6 finalists, the first two).
- **Three finalists**: a round robin, each meets the two others, the duels in any order. When a finalist has two to meet, the race page offers to choose the opponent, unless the start waits for them (`waitForOpponent`, for a time): the first one ready is then the opponent. By default the one who had their run in the duel, else the one on another line. Two finalists ready on two lines meet each other, whoever was chosen. The ranking is by duels won, then (e.g. one each) by duels finished with a valid result, then by the average of these results.
- **Duels**: the best valid result wins (`best` and `measure` as usual), and a finalist without a valid result loses. For the same result, each runs once more until one wins. A duel without any valid result (both disqualified) has no winner: no one has another run, and no one goes on from it, to the small final either; the opponent in the next duel wins it without a run (shown facing _Nobody_ on the race page and in the PDF, a dash on the live page; an exempt finalist faces a dash), and both are placed after those who lost in that round. For a distance, `attemptsPerDistance` applies to each duel.
- **Current round**: only its finalists who have a run left can get ready; the next round opens once all its duels are decided. The small final is a round of its own, before the final.
- **Start**: with `waitForOpponent` (the default), the start crossings of a finalist are ignored until their opponent is ready too, on another line of this computer or of a synced one; the race and live pages say who is waited for. An opponent already running, or who had their run (e.g. the other one runs again after an invalid run), is not waited for. The race page does not let a finalist get ready either until their opponent is selected on another line, then while their duel is announced on the live page (`announcements`); _Allow anyway_ lets them, e.g. when the page of the opponent has a problem. Set it to false to run the duels one finalist after the other, e.g. with a single line. It does not apply to a distance, which has no start.
- **Absent**: a finalist who does not show up at their start is disqualified with 🚫 (_Absent_), next to _Ready to start_ for the finalist selected, or on each finalist of the bracket of the race page who has a run left (no need to select them): a failed run (DQ) is saved for them in their duel, without start nor finish (`POST /api/lines/{line}/disqualify-absent`). It counts as their run, so their opponent no longer waits for them and runs alone. Changing its status in the last runs (e.g. to invalid) undoes it. Only in finals.
- **Qualified without a run**: ✅ (_Qualify_), at the same places, makes a finalist win their duel at once, without a run, e.g. when their opponent does not show up (`POST /api/competitions/{competition}/{event}/finals/duels/{duel}/qualified`). The bracket shows ✅ (_Qualified_) beside them; × beside it (or `DELETE` on the same path) cancels it, and the duel is run again. It is saved in the results file, as a row with `qualified: yes`, without start nor finish: no run, so not in the results nor the rankings. Only in finals, for a duel of the current round not decided yet, while none of its finalists is ready or running.
- **End of a duel**: once a duel is decided, its two participants are no longer selected on their race pages, ready for the next one. They stay selected while a run is left in it (more attempts, a tie), and can be opened again from the last runs or the bracket to change their results.
- **Opponent highlighted**: once a finalist is selected, ready or running on a line, the race pages of the other lines, on synced computers too, highlight their opponent in the list of the participants, which opens on them, and in the duels of the round.
- **Places**: the losers of a round are placed after those who went on, by their rank in the ranking of the source. They are the `{rank}` and `{categoryRank}` of the UDA export and of the columns of the rankings, empty until they are known.
- **Podium**: once the finals are over (knockout or round robin), the live page shows the podium above the bracket, instead of the cards of the lines: the first three places, with their portraits (see `livePortraits`), two being third without a small final. The finalists who have no place of their own (`rankedFilter`) are under the name of the one whose place they share, smaller (without the `*`). When the finals get over while the page is open, it comes up after the announcement of the last winner, with an animation (the third, the second, then the first, with confetti) of `podiumSeconds` (9 by default), slower when it is longer; without it with `announcements: false`, or when the system asks for less movement.
- **Portraits**: in the list of the finalists of the settings, a click on the circle of a finalist adds their portrait (a photo, preferably upright, made smaller by the page: a JPEG of at most 900 pixels) or changes it; × removes it. They are saved at once, as `portraits/<bib>.jpg` (or `.png`, `.webp`) in the event folder (synced, with a `portraits.yaml` that lists those removed, so the other computers delete them too).
- **Announcements on the live page**: on the whole screen, for the spectators, once the two finalists of a duel are on lines (selected, ready or running): the name of the duel, their portraits (else a generic one: a cartoon creature in a jersey with their bib, always the same for a bib) and "VS"; once a duel is decided: its winner, with their result and that of the other one. A duel is announced each time it is formed: again after one of them was let go and selected again, or for a run that decides a tie. Each lasts `duelSeconds` (6.5 by default) or `winnerSeconds` (7.5), or ends with a click or Escape; several follow one another. What was there already when the page opened is not announced. A duel run one finalist after the other (e.g. on a single line) has no "VS" announcement, only that of its winner. Without movement when the system asks for less of it; none at all with `announcements: false`.
- **Qualification places**: beside each finalist in the brackets (race, results and live pages), their place in the ranking that qualified them: in the first round only (`bracketSeeds: first`, the default; every duel of a round robin), in every round (`all`) or in none (`none`). It is _Qualification places in the brackets_, after the list of the finalists in the settings of the event.
- **Portraits on the live page**: with `livePortraits` (the default), each finalist has their portrait (else the generic one) next to their name in the bracket and on the card of their line, and in the announcements; with `livePortraits: false`, none anywhere on the live page, the announcements showing only the bibs and names.
- **Finalists kept**: they follow the ranking of the source until the first run of the finals, which writes them to `finals.yaml` in the event folder (synced). A finalist set aside afterwards forfeits: their opponent wins the duels not decided yet. _Start the finals over_, on the settings page, saves the runs in a backup, drops them, and follows the ranking again.
- **Export**: _Export the bracket (PDF)_, on the results page (not on the other computers of the network) and in the _Data_ tab of the settings, downloads the bracket on a landscape page as `<competition>-<event>-finals.pdf`, titled by the names of the competition and of the event (its display name), in the language of the page, with the podium once the finals are over, then the ranking on a second page (the places known, then the finalists still running; a round robin has its places under its duels, on one page); what is not known yet is left blank. The page makes it (`frontend/src/race/finalsPdf.ts`). It takes the place of the UDA export in the settings of finals, though `<competition>-<event>-uda-results.csv` is still written in the event folder.
- The duel of each run is written in the `duel` column of `<competition>-<event>-results.csv` (`quarterfinal-1`, `semifinal-2`, `small-final`, `final`, `round-robin-1`…), which only finals have. The winners are worked out from the results each time: correcting the status of a run changes the duels that depend on it.

### Event types (`event-types.yaml`)

Settings ready to give an event, each with a name, in `event-types.yaml` at the root of the working directory (beside the device `config.yaml`, and like it not synced). A type holds the settings of an event `config.yaml` but `start`, `end` and `access`, which belong to each competition, `displayName` and `finalsExcluded`:

```yaml
types:
  - name: Long jump
    measure: distance
    attempts: 12
    attemptsPerDistance: 3
    minDistance: 100
  - name: Slow race
    best: longest
```

- A setting not written has its default value; a wrong one is ignored (its default is used), and a type without name or with the name of an earlier one (case ignored) is left out: the _Event types_ page lists these problems. A file that cannot be read as a list of types is never written over.
- The _Event types_ page of the administration (`/event-types`) lists them, removes them, and edits one (`/event-types/edit/<type>`, or `/event-types/new`) in the _Basic settings_, _Advanced settings_, _UDA export_ and _Rules_ tabs, as those of an event. A new type can start from the settings of an event; the preview of its UDA export shows the results of an event chosen beside it. Saving there rewrites the file without its comments.
- An event takes the settings of a type when it is created on the home page (the menu beside its name; its period and access are the default ones), or from the menu at the top of its basic settings, which replaces its settings (but the period and access) once confirmed. It is a copy: a type changed or removed later does not change the events that took it.
- For finals, a type has every setting but the participants set aside. `finalsSource` is the name of an event, looked for in the competition of the event that takes the type (e.g. a type _Final 100 m_ whose finalists come from `100m`): from the settings page of an event, it is taken when the competition has it, else the page says so and keeps the one chosen. The column of a filter is written by its title, as in an event, which also lists those of the participant files of its source, to choose one.
- A type can have rules (see _Rules_), a text or a PDF, on its _Rules_ tab once it has a name. An event that takes its settings gets a copy of them; its settings page asks first when the event has rules already; a type without rules leaves those of the event. In the same way, a type that starts from the settings of an event gets its rules. They are kept in the hidden `.event-types` folder of the working directory, not synced, a folder for each type.

### Timed runs and `<competition>-<event>-results.csv`

On the race page, choose the line (one tab per line when the computer has several; each browser remembers its own), select a participant and click _Ready to start_. The next crossing of the line's start gate starts the run, the next crossing of its finish gate ends it. The time is the difference between the two hardware timestamps. Then the participant can run again: every run is kept, and the page lists the participant's runs with the best one highlighted.

- A line is _ready_ when it is enabled and the app listens to the devices of its start and finish. The race page first asks which line to time on. Every line can be chosen, to see and change its results, but a run can only start on a ready line: a line that is not ready or is disabled has a red dot, and _Ready to start_ is disabled on it. Each browser remembers its line; when the line is removed from `config.yaml`, the page goes back to the choice of a line. `POST /api/lines/:line/ready` refuses a line that is not ready. The configuration page shows the state of each line.
- One run at a time on each line; the lines are independent, and can time different events. A participant cannot be ready or running on two lines at once. The runs are kept by the backend, so every open page shows them, and reloading the page does not lose them. They are lost if the server restarts before the finish, and the run of a line removed from `config.yaml` is dropped.
- While a participant is ready or running on the line, the competition, event and participant cannot change on the page (another line can be chosen). Before the start, _Cancel_ takes the participant off the line without saving anything; once the run has started, the page offers no cancel: the run ends at the finish, or invalidated or failed.
- While running, _Invalidate_ or _Failed_ ends the run at once (no need to wait for the finish) and saves it as `INVALID` or `DQ`, without finish or time. Such a run is listed but never counts as the best.
- A saved run has a status, changed from the participant's results on the race page: `OK` (counts), `INVALID` (does not count, without the participant being at fault, e.g. a timing problem) or `DQ` (failed: the participant failed this attempt, it counts as an attempt but never as a result; shown _Failed_). A run keeps its time whatever its status (shown struck through when it does not count). A run ended before the finish has no time, so it cannot be set back to `OK`.
- Each finished run is appended to `<competition>-<event>-results.csv` in the event folder, e.g. `CFM26/100m/CFM26-100m-results.csv` (this file is not read as a participant list):

  ```csv
  bib;name;start;finish;status;computer;line;updated
  3;Gaspard Lacombe;2026-11-05T20:30:34.108928955Z;2026-11-05T20:30:35.337341064Z;OK;Finish line;Line 1;2026-11-05T20:30:35.340Z
  4;Margaux Perrin;2026-11-05T20:49:57.848684082Z;;DQ;Finish line;Line 2;2026-11-05T20:50:02.511Z
  ```

  `start` and `finish` are UTC instants with nanoseconds, `status` is `OK`, `INVALID` or `DQ`, `computer` and `line` are the computer (its sync `name` when sync is on, its host name otherwise) and the line that timed the run, `updated` is when the line was last changed (used by the sync). The time is not stored: it is computed as `finish` − `start` (rounded to the millisecond), so editing a date by hand changes the time. A run is identified by `bib` and `start` together. Lines can be deleted by hand to remove a run. Columns are found by their header name, in any order (a missing `status` is read as `OK`).
- Each write of `<competition>-<event>-results.csv` also rewrites `<competition>-<event>-uda-results.csv` beside it: the results in the import format of the UDA, to upload them there. One line per participant, sorted by bib, no header, comma separated:

  ```csv
  7,,0,29,92
  23,DQ,0,0,0
  40,DNF,0,0,0
  98,,1,13,23
  ```

  The columns are the bib, the status (empty, `DQ` or `DNF`), then minutes, seconds and the fraction of a second in the unit of the event's `precision`: tenths, hundredths (the default) or thousandths, `0` in seconds. Every participant of the event is listed (and any other bib with runs). Each participant's best `OK` run is written (the shortest, or the longest with `best: longest`; `98,,1,13,23` is 1:13.23), the time measured with the `precision` and `rounding` of the event: `98,,1,13,2` in tenths, `98,,1,13,234` in thousandths). Without an `OK` run, the participant is `DQ` when they have a `DQ` run, else `DNF` (only `INVALID` runs, or none), with a zero time. The file is not synced: each computer writes it from its own merged `<competition>-<event>-results.csv`.


## 🔄 Syncing Several Computers

Instances of the app on the same local network (e.g. one computer at the start line, one at the finish) find each other and keep their competition folders in sync. It is enabled by the `sync` section of the device `config.yaml`, also editable on the configuration page:

```yaml
sync:
  # Only instances with the same key sync together
  key: amber-otter-glide
  # Optional: the name shown to the other computers (the computer name by default)
  name: Finish line
```

- Without a `sync` section, or without a key, sync is off. The file is read again every few seconds, so sync can be turned on or off without restarting.
- **Discovery**: every instance announces itself every 3 s by UDP broadcast on port 41234 (its name, HTTP port and time, signed with its key, never the key itself). The firewall must let UDP 41234 and the HTTP port (3001 by default) through; Windows asks the first time.
- **What is synced**: everything in the competition folders, the `sponsors` folders (of the working directory, the competitions and the events), and the `theme.yaml` of the working directory and of the competitions.
  - Participant CSV files, event `config.yaml`, the `competition.yaml` of a competition, `results-reset.yaml` and `finals.yaml`, the backups of an event (`backup/<date>/`), the sponsor images with their `sponsors.yaml`, and the themes: the most recently modified copy wins, and keeps its modification time on the other computers.
  - The portraits of the finalists (`portraits/` of an event) likewise, a portrait removed in the app being listed in its `portraits.yaml`.
  - The rules of an event (`rules.md`, `rules.pdf`) likewise, emptied rather than deleted when removed.
  - A sponsor image deleted or renamed in the app is listed in the `removed` of its `sponsors.yaml`, so the other computers delete it too, and do not send it back.
  - `<competition>-<event>-results.csv`: merged line by line. A run is identified by its bib and start; when a line was changed on both computers, the most recently changed (`updated` column) wins. The page of every computer updates live. Runs started before the last results reset (`results-reset.yaml`, written when the participants change) are dropped on every computer, after a backup of those not saved yet, and never taken from another computer.
  - Not synced: `<competition>-<event>-uda-results.csv` (each computer writes it from its `<competition>-<event>-results.csv`), the root `config.yaml` (devices, port and name differ per computer), and the run in progress (each computer times its own runs).
- Changes are sent at once to the other computers, which also check every 3 s, so a computer that was off catches up when it comes back.
- Every computer must run a version of the app with the same sync protocol (`timing-sync/10`): a peer with another protocol is ignored, so update every computer together.
- The latest change wins, so the computers' clocks must roughly agree: the navigation bar warns when they differ by more than 2 s.
- A deleted file (but a sponsor image deleted in the app) or result line comes back from a computer that still has it: delete it on every computer while they are not connected, or mark the run `INVALID` instead.
- The key keeps other timing apps apart, and protects the results: every announcement, request and response is signed with it (HMAC-SHA256, see `src/services/syncAuth.ts`), and a request is accepted once and for 30 s at most. Someone on the network without the key can neither read the sync routes nor pass for a synced computer. Choose a long key: a short one can be guessed from the signatures. The messages are signed, not encrypted: someone who listens to the network can read what the computers exchange.

The navigation bar shows the sync state ("Synced with 1 computer"); its tooltip lists the computers found and any problem.

### Live page

_Live_ (in the Race part of the title menu, `/live`) is a public display of the selected competition and event, for a screen facing the audience:

- **On track**: one card per line (of this computer and the synced ones) that a race page shows with this event, or that times a run in it: _Waiting_, the participant _Ready_, a running clock, or the time (or Failed / Invalid) of the run that just ended. The card also shows the participant's best time and its rank (or _No time yet_), whether ready, running or just finished. While running, the card shows the virtual rank of the run (where it would rank, among the best results of the others, if it ended now), and the clock is green when better than the first of the ranking, orange when better than the participant's own best (or for their first time), and red otherwise.
- **Provisional ranking**: the participants with a run, by best valid time, then, for the same time, the one reached at the earliest attempt first (equal times at the same attempt share a rank), in the columns of `liveColumns` (rank, bib, name, best result and number of runs by default); a small note says that it is given for information only, not official. A run that just ended is highlighted. Only the first `rankingRows` (5 by default) are shown, and a participant whose run just ended below them, with the participants before and after them; an ellipsis stands for the participants left out. Invalid runs are left out (not counted, no time): a participant whose runs are all invalid is not listed. Failed (`DQ`) runs are counted, without a time.
- **Finals**: in an event whose format is finals, the bracket takes the place of the ranking: every duel with its results, the current round highlighted, the running clocks, and the places at the end. The card of a line shows the opponent and their result.

Each computer shares its activity (the competition, event and line open on its race pages, and the run and last result of each of its lines) with the synced ones at once when it changes, and in every announcement. The live page counts on the clock of the server, measured every minute, so a phone whose clock is wrong shows the right times. A running clock on another computer is corrected by the difference between the clocks; the saved time is always measured by the computer that times the run.

## 🩺 Troubleshooting in the Logs

- **Device list**: logged at startup and whenever a relevant device appears, disappears, or the config changes.
- **Rule matches no device**: the log explains why: the VID/PID is not plugged in, or the device is there but none of its interfaces fit the rule (the available interfaces are listed).
- **Open/read failure**: logged once with a hint (Windows mouse/keyboard, missing udev rule…). The device is retried every second and the error is repeated about once a minute. Recovery is logged.

---

## 🔌 API & WebSocket Documentation

HTTP and WebSocket share the same port, chosen at startup in this order: the `--port <n>` option, the `PORT` environment variable, `port` in `config.yaml` (also editable on the config page, applied after a restart), then `3001`. If the port is already used, the server logs it and stops.

### Base path

The app is served at the root (`/`) by default. `--base-path <path>`, else the `BASE_PATH` environment variable, puts everything below another path, e.g. beside other sites behind the same web server: the pages, the API (`/timing/api/…`) and the WebSocket (`/timing/`).

```bash
node dist/server.js --base-path /timing   # http://localhost:3001/timing/
BASE_PATH=/timing npm run dev             # from the root, for the backend and Vite
```

- The same build is used whatever the path, written with letters, digits, `-`, `_`, `.` and `~` (and `/` between its parts); another one is logged and ignored. On Windows, Git Bash changes an argument that starts with `/`: write `timing`.
- The root of the server leads to the path; anything else outside of it is a 404.
- It applies to the public mirror (`--mirror`) too: `mirror.url` of the computer that publishes is then its whole address, e.g. `https://example.org/timing`. The synced computers tell each other their path, so each one can have its own; they all need a version of the app that knows it.
- The web server in front of the app passes the requests with their path, without taking it off: `reverse_proxy /timing* 127.0.0.1:3001` with Caddy, `location /timing/ { proxy_pass http://127.0.0.1:3001; … }` (no path after the port) with nginx.
- The URLs in the answers of the API (images, PDF of the rules) start with `/api`, without the path: the pages add it.

### WebSocket Events

- **Endpoint**: `ws://localhost:3001`
- **Payload Structure** (see `src/shared/messages.ts`):

  ```json
  {
    "type": "RACE_UPDATE",
    "line": "Line 1",
    "gate": "start",
    "deviceName": "Receiver",
    "timestamp": "2026-11-04T12:15:30.123456789Z"
  }
  ```

  Sent for every crossing of a gate of a line, whether or not a run uses it (`deviceName` is `Simulator` for the simulated gates).

- `RUN_UPDATE` `{ line, run }`: the run of a line changed. `run.status` is `idle`, `ready` (with `competition`, `event`, `participant`) or `running` (also with `startedAt`).
- `LINES_UPDATE` `{ lines }`: the lines of this computer changed (`config.yaml`), see `GET /api/lines`.
- `RUN_RESULT` `{ line, competition, event, result }`: a run finished or the participant was disqualified. `result` has `bib`, `name`, `start`, `finish`, `timeMs` and `status` (`ok`, `invalid` or `dq`) (`finish` and `timeMs` are `null` when the run was ended before the finish).
- `RESULT_UPDATE` `{ competition, event, result }`: the status of a saved run changed.
- `SETTINGS_UPDATE` `{ competition, event, settings }`: the settings of an event were saved from the race page.
- `PORTRAITS_UPDATE` `{ competition, event }`: the portraits of an event changed, from a page or by the sync.
- `RULES_UPDATE` `{ competition, event }`: the rules of an event changed from a page of this computer (by the sync: `SYNC_UPDATE`).
- `THEME_UPDATE` `{ competition }`: the theme of a competition, or the general one (`competition` null), changed, from a page or by the sync.
- `SYNC_UPDATE` `{ competition, event }`: files of an event were changed by the sync with another computer.
- `COMPETITIONS_UPDATE`: a competition or event was created from a page, or a competition was locked, unlocked, published or withdrawn.
- `MIRROR_UPDATE`: from the public mirror only, when a page connects and when it changes: whether the computer of the competition publishes (`connected`), and until when the data is up to date (`seenAt`).
- `SHUTDOWN`: the app is closed from a page and stops right after; the pages try to close their window, else say the app is stopped.
- `WORK_DIR_CHANGED` `{ workDir }`: another working directory was chosen from the config page; the pages reload.
- `LIVE_UPDATE` `{ instances }`: the activity of this computer or of a synced one changed (see `GET /api/live`).
- From the page: `VIEWING` `{ competition, event, line, participant }` tells which competition and event a race page shows, the line it times on and the participant selected (`null` for none).

### REST Endpoints

The other computers of the network only get the routes of the live and results pages, see _Network access_.

The full reference, with every request and response schema, is [`openapi.yaml`](openapi.yaml) (OpenAPI 3.1): open it in any OpenAPI viewer (e.g. the Swagger Editor, or an editor extension). `npm test` checks that it lists exactly the routes of `src/routes/`, so a new or removed route must be documented there too. To lint it with the rules of `redocly.yaml` (at the repository root), run `npx @redocly/cli lint` from the repository root. In short:

- `GET /api/status`: Health check (status, uptime, server time).
- `GET /api/config`: `config.yaml` parsed as `config`, with its path and modification time. `config` is `null` when the file is missing, or invalid (then `problems` says why and `content` holds the text).
- `PUT /api/config` `{ config, modifiedAt }`: writes the config to `config.yaml`. `422` with the problems if it is invalid; `409` if the file changed since `modifiedAt` (the value returned by `GET`).
- `GET /api/work-dir`: the working directory (`workDir`), where it comes from (`source`: `argument`, `environment`, `saved` or `default`), the saved directory not found at startup (`savedNotFound`), the settings file it is saved in (`settingsPath`) and whether it holds a `config.yaml` (`hasConfig`).
- `PUT /api/work-dir` `{ path, create }`: uses another working directory, now and at the next starts (see _Working directory_). `400` for a path that is not absolute, not a directory or not writable, `404` (`code: notFound`) when it does not exist and `create` is not `true`, `409` (`code: runActive`) while a participant is ready or running on a line.
- `GET /api/work-dir/browse?path=`: a directory (the working directory by default) with its `parent` (`null` at the root), its `directories` (hidden ones left out), whether it holds a `config.yaml` (`hasConfig`), and the `roots` (the drives on Windows, `/` elsewhere), to choose a working directory.
- `POST /api/work-dir/directories` `{ parent, name }`: creates the folder `name` in `parent` (absolute) and returns its `path` (`201`), to choose it as the working directory. `400` for a parent that is not absolute or a name that is not valid (empty, `.`, `..`, or with `/ \ : * ? " < > |`), `404` when the parent does not exist, `409` when the folder already exists.
- `POST /api/shutdown` `{ force }`: closes the app (_Quit the app_ in the menu of the pages, offered even while the administration is locked): the pages are told (`SHUTDOWN`), then the server stops once the results being written are written, as with Ctrl+C. `409` (`code: runActive`) while a participant is ready or running on a line, unless `force` is `true` (their run is lost).
- `GET /api/admin/lock?token=`: whether `config.yaml` has an `adminPassword` (`protected`), and whether the token unlocks the administration (`unlocked`), and whether the page is opened from another computer (`remote`).
- `POST /api/admin/unlock` `{ password }`: the `token` for the right password, `401` otherwise.
- `GET /api/competitions`: the working directory (`workDir`) and its `competitions`, each with its `events`, and `locked: true` when it is locked as a whole.
- `PUT /api/competitions/:competition/lock` `{ locked }`: locks a whole competition, or unlocks it. With `adminPassword`, needs the token of `POST /api/admin/unlock` in the `X-Admin-Token` header (`403` without). `400` when `locked` is not a boolean, `404` for an unknown competition.
- `GET /api/competitions/:competition/:event/participants`: the event's `participants` (`bib`, `name`, `category`: from the `Age Group` column, empty without it), sorted by bib, its `settings` (`attempts`, `null` when unlimited, `start`, `end`, `access`, `best`) and the `problems` of ignored settings and skipped rows. `404` for an unknown competition or event.
- `GET /api/competitions/:competition/:event/settings`: the event's `settings` from its `config.yaml`, and the `problems` found in it.
- `PUT /api/competitions/:competition/:event/settings` `{ settings: { attempts, start, end, access, best } }`: saves the event's `config.yaml` (`attempts`: a whole number from 1, or `null` for unlimited; `start`, `end`: ISO 8601 date-times, saved in UTC, or `null`; `access`: `auto`, `open` or `locked`; `best`: `shortest` or `longest`) and returns the `settings` read back with their `problems`. `422` for an invalid value.
- `POST /api/competitions/:competition/events` `{ name, type? }`: creates an event, with the settings of the event type `type` when given (`422` for an unknown one).
- `GET /api/event-types`: the `types` of event (`name` and `settings`), in alphabetical order, and the `problems` found in `event-types.yaml`.
- `POST /api/event-types` `{ name, settings }`, `PUT /api/event-types/:name` `{ name, settings }`, `DELETE /api/event-types/:name`: adds, changes (renames too) or removes a type. `409` for a name taken (case ignored) or a file that cannot be read, `422` for invalid settings, `404` for an unknown type.
- `GET /api/competitions/:competition/:event/sponsors`: the sponsor images of the event, `{ sponsors: [{ name, placement, url }], zones: { <zone>: { size, speed, direction } } }` (see Sponsors).
- `/api/sponsors/all`, `/api/sponsors/competition/:competition`, `/api/sponsors/event/:competition/:event`: a sponsors folder. `GET` lists its images and those of the wider folders, with the settings of zones set in it and those it inherits, `{ images: [{ file, placement, url }], inheritedImages: [{ scope, file, placement, url }], zones, inheritedZones }`; `PATCH` with `{ zones: { <zone>: { size?, speed?, direction? } } }` changes settings of zones (null: the inherited one); `GET …/:file` serves one (an SVG file without running anything); `PUT …/:file[?placement=<place>]` adds or replaces one (the raw image as body, 5 MB at most; `201` when added), at the place given; `PATCH …/:file` with `{ name?, placement? }` renames or places one; `DELETE …/:file` deletes one (`204`).
- `GET /api/competitions/:competition/:event/results`: every run of the event from `<competition>-<event>-results.csv`, oldest first.
- `PATCH /api/competitions/:competition/:event/results` `{ bib, start, status }`: sets the status (`ok`, `invalid` or `dq`) of the saved run of `bib` that started at `start` (bib and start together identify a run, as several participants can share a start). `404` when there is no such run, `409` to set `ok` on a run without a time, or when the event is closed (outside its period with `access: auto`, or `access: locked`).
- `GET /api/lines`: the `computer` name (as written in the results files) and the `lines` of this computer (the enabled lines of `config.yaml`, in its order), each with its `run` (see `RUN_UPDATE`) and `lastResult`.
- `POST /api/lines/:line/ready` `{ competition, event, bib }`: the participant is ready on the line, its next start crossing starts their run. `404` for an unknown line or participant, `409` while a run is in progress on the line, when the participant is ready or running on another line, has no attempt left, or when the event is closed.
- `POST /api/lines/:line/invalidate`, `POST /api/lines/:line/disqualify`: ends the running run of the line now and saves it as `INVALID` or `DQ`. `409` when no run is in progress on it.
- `POST /api/lines/:line/cancel`: abandons the run of the line, nothing is saved.
- `POST /api/simulate/crossing` `{ gate: "start" | "finish", line? }`, `POST /api/simulate/reset`: simulated gates, only when the server is started with `TIMING_SIMULATE_GATES=1` (the end-to-end tests do, and it can be used for training without hardware). A crossing acts as if the gate of the line (the first one by default) was crossed now; reset reads `config.yaml` again and forgets the runs in progress and the last results. Without lines in `config.yaml`, the server then has two simulated lines, `Line 1` and `Line 2`. The server logs a warning when they are on.
- `GET /api/live`: the `instances` shown on the live page: this computer and the synced ones, each with its `name`, `viewing` (competition, event and line open on its race pages), `lines` (each with its `run` and `lastResult`) and `clockOffsetMs`.
- `PUT /api/competitions/:competition/published` `{ published }`: publishes a competition on the public mirror, or withdraws it. With `adminPassword`, needs the token of `POST /api/admin/unlock` in the `X-Admin-Token` header (`403` without). `400` when `published` is not a boolean, `404` for an unknown competition.
- `GET /api/mirror`: whether this computer publishes on the public mirror (`enabled`, `url`, `connected`), why not (`problem`, `detail`), and whether the mirror has everything (`upToDate`, `publishedAt`).
- `GET /api/sync`: whether sync is on, this computer's `name`, and the `peers` found (name, address, port, last sync, error, clock offset).
- `GET /api/sync/manifest`, `GET /api/sync/file?path=`, `GET /api/sync/results?competition=&event=`, `POST /api/sync/notify`, `POST /api/sync/activity`: used between instances, only with requests signed with the same key (`403` otherwise).
- `GET /api/hardware/status`: Device diagnostics, used by the frontend diagnostics page. Lists each device used by a line (`deviceName`) as `listening` (report count, last report, last 50 changed reports, the state of the line gates on it) or `failing` (error, hint, attempts), every HID interface found by the last scan with the rule using it (and `transport: usb` for the ones read with libusb), and explanations for the used devices that match nothing connected. `?monitor=0x046d:0xc548,…` also opens the interfaces of these models that no line uses, and returns their reports in `monitor`: they stay open while requests keep asking, and close 5 seconds after the last one.

---

## 🚀 Running the Backend

```bash
# Use the Node version from .nvmrc
nvm use

# Install dependencies
npm install

# Start development mode with hot-reloading
npm run dev

# Open the app in its own window once the server listens (see "The app window")
npm run dev -- --open

# Find and test devices
npm run diagnose

# Type-check without building
npm run typecheck

# Build for production
npm run build
```
