/**
 * Texts of the README files put in the release packages: README.txt (English), LISEZMOI.txt (French) and
 * LIESMICH.txt (German). Keep the languages in step, and the page and button names in step with frontend/src/locales.
 */

/** File name -> text, for one platform. */
export function readmeFiles({ version, nodeVersion, platformName, dataDir }) {
    const isWindows = platformName.startsWith('win');
    const ctx = {
        version,
        nodeVersion,
        platformName,
        dataDir,
        isWindows,
        start: isWindows ? 'timing.exe' : './timing.sh',
        diagnose: isWindows ? 'diagnose.cmd' : './diagnose.sh',
    };
    const newline = isWindows ? '\r\n' : '\n';
    // Notepad shows accented letters right with a byte order mark
    const bom = isWindows ? '\uFEFF' : '';
    const format = (lines) => lines.filter((line) => line !== null).join('\n').replace(/\n/g, newline);
    return {
        'README.txt': format(english(ctx)),
        'LISEZMOI.txt': bom + format(french(ctx)),
        'LIESMICH.txt': bom + format(german(ctx)),
    };
}

/** File name -> text, for the package without Node: how to start the public mirror, and the timing app. */
export function nodeReadmeFiles({ version, nodeMajor }) {
    const mirror = 'node app/backend/dist/server.js --mirror --work-dir /srv/timing-mirror --port 3001 --host 127.0.0.1';
    const timing = 'node app/backend/dist/server.js --work-dir /srv/timing';
    return {
        'README.txt': `Timing ${version}, for a computer with Node.js ${nodeMajor} or later. Nothing to install nor to build.
Version française : LISEZMOI.txt
Deutsche Version: LIESMICH.txt

PUBLIC MIRROR (the live and results pages on the internet), from this folder:
  ${mirror}
  --work-dir  the folder of its key and of what is published, made at the first start. Always give the same one,
              outside this folder. The key, to type on the computer that publishes (Configuration page, Network tab),
              is in its file .mirror/key.
  --host      127.0.0.1 only lets the web server of the same computer in, which gives the HTTPS and passes everything
              to http://127.0.0.1:3001, WebSockets included. Leave it out when that web server is on another computer.
  --base-path /timing (optional) serves it below a path of the site rather than at its root. The web server passes the
              requests with this path.
  With Caddy, this whole Caddyfile is enough (the certificate is made by itself):
    results.example.org {
        reverse_proxy 127.0.0.1:3001
    }

UPDATE: unpack the new archive, stop the app and start it from the new folder, with the same --work-dir. Use the same
version on the mirror and on the computer that publishes.

TIMING APP: ${timing}
`,
        'LISEZMOI.txt': `Timing ${version}, pour un ordinateur qui a Node.js ${nodeMajor} ou plus récent. Rien à installer ni à compiler.
English version: README.txt
Deutsche Version: LIESMICH.txt

MIROIR PUBLIC (les pages Direct et Résultats sur Internet), depuis ce dossier :
  ${mirror}
  --work-dir  le dossier de sa clé et de ce qui est publié, créé au premier démarrage. Donnez toujours le même, hors de
              ce dossier. La clé, à saisir sur l'ordinateur qui publie (page Configuration, onglet Réseau), est dans son
              fichier .mirror/key.
  --host      127.0.0.1 ne laisse entrer que le serveur web du même ordinateur, qui fournit le HTTPS et transmet tout,
              WebSockets compris, à http://127.0.0.1:3001. À enlever si ce serveur web est sur un autre ordinateur.
  --base-path /timing (facultatif) le place sous un chemin du site plutôt qu'à sa racine. Le serveur web transmet les
              requêtes avec ce chemin.
  Avec Caddy, ce Caddyfile complet suffit (le certificat est obtenu automatiquement) :
    resultats.example.org {
        reverse_proxy 127.0.0.1:3001
    }

METTRE À JOUR : décompressez la nouvelle archive, arrêtez l'application et lancez-la depuis le nouveau dossier, avec le
même --work-dir. Utilisez la même version sur le miroir et sur l'ordinateur qui publie.

CHRONOMÉTRAGE : ${timing}
`,
        'LIESMICH.txt': `Timing ${version}, für einen Computer mit Node.js ${nodeMajor} oder neuer. Nichts zu installieren oder zu bauen.
English version: README.txt
Version française : LISEZMOI.txt

ÖFFENTLICHER SPIEGEL (die Live- und Ergebnisseiten im Internet), aus diesem Ordner:
  ${mirror}
  --work-dir  der Ordner seines Schlüssels und der veröffentlichten Daten, beim ersten Start angelegt. Immer denselben
              angeben, außerhalb dieses Ordners. Der Schlüssel, einzugeben am Computer, der veröffentlicht (Seite
              Konfiguration, Tab Netzwerk), steht in seiner Datei .mirror/key.
  --host      127.0.0.1 lässt nur den Webserver desselben Computers zu, der das HTTPS liefert und alles, auch
              WebSockets, an http://127.0.0.1:3001 weiterleitet. Weglassen, wenn er auf einem anderen Computer ist.
  --base-path /timing (optional) stellt ihn unter einem Pfad der Website bereit statt in ihrem Stammverzeichnis. Der
              Webserver leitet die Anfragen mit diesem Pfad weiter.
  Mit Caddy genügt dieses ganze Caddyfile (das Zertifikat wird automatisch geholt):
    ergebnisse.example.org {
        reverse_proxy 127.0.0.1:3001
    }

AKTUALISIEREN: das neue Archiv entpacken, die App beenden und aus dem neuen Ordner starten, mit demselben --work-dir.
Dieselbe Version auf dem Spiegel und auf dem Computer verwenden, der veröffentlicht.

ZEITMESSUNG: ${timing}
`,
    };
}

// Lines set to null are left out (platform-specific parts)
function english({ version, nodeVersion, platformName, dataDir, isWindows, start, diagnose }) {
    return [
        `Timing ${version} (${platformName}, Node ${nodeVersion} included)`,
        'Version française : LISEZMOI.txt',
        'Deutsche Version: LIESMICH.txt',
        '',
        'START',
        `  ${start}`,
        '  The app opens in its own window (Microsoft Edge, Google Chrome or Chromium without address bar; without',
        '  them, in the default browser) at http://localhost:3001 (to change the port, set it on the Configuration',
        '  page, then restart). The language of the pages is chosen with the flag at the right of the title bar.',
        isWindows ? '  Double-clicking the file also works. The app runs without a console window: its logs are in' : null,
        isWindows ? '  %APPDATA%\\cfm-timing\\logs\\timing.log, and an error that stops it is shown in a message box.' : null,
        isWindows ? '  timing.exe --console runs it in the console window instead, which shows the logs.' : null,
        isWindows ? '  If Windows SmartScreen blocks it ("Windows protected your PC"), click "More info", then "Run anyway".' : null,
        '  Closing the app window, or Quit the app in the menu of its pages (top left), stops the app and closes its',
        `  window. ${isWindows ? 'In the console (--console), Ctrl+C stops it too.' : 'Ctrl+C in its terminal window stops it too.'} Other browser windows on the app (e.g. the`,
        '  live page on another screen) cannot be closed by the app: they say the app is stopped.',
        '',
        'OTHER COMPUTERS OF THE NETWORK',
        '  They open the app at an HTTPS address of this computer, port 3002 (the port of the app + 1), e.g.',
        '  https://192.168.1.5:3002: browsers keep the screen on during a run only over HTTPS, or on localhost. The',
        '  Network tab of the Configuration page lists these addresses, and gives the certificate of this computer:',
        '  install it once on each of the other computers (as a trusted root authority), so that their browser opens',
        '  the app without a warning. The firewall of this computer must allow ports 3001 and 3002.',
        '',
        'DATA',
        `  The ${dataDir} folder beside this file holds everything the app reads and writes, whatever folder it is`,
        '  started from:',
        `    ${dataDir}/config.yaml                            lines, devices, port and sync key (Configuration page)`,
        `    ${dataDir}/<competition>/<event>/*.csv          participants: UDA competitors export (ID,LastName,FirstName,...,Age Group)`,
        `                                                      or one "bib;name" line each`,
        `    ${dataDir}/<competition>/<event>/config.yaml    event settings (attempts, period, access)`,
        `    ${dataDir}/<competition>/<event>/<competition>-<event>-results.csv      timed runs, written by the app`,
        `    ${dataDir}/<competition>/<event>/<competition>-<event>-uda-results.csv  best result of each participant, to import into the UDA`,
        '  Without config.yaml, the app starts with no line: add them on the Configuration page, which',
        '  creates it. To use another folder: the Working folder tab of the Configuration page (kept at the next',
        '  starts, and after an update of the app), or --work-dir <dir>, or the TIMING_WORK_DIR environment variable',
        `  (they win over the folder chosen on the page). Example: ${start} --work-dir ${isWindows ? 'C:\\timing' : '/srv/timing'}`,
        '  Changes to the files are applied while the app runs.',
        `  Sponsor images (png, jpg, svg, webp…) in a sponsors folder of ${dataDir}, of a competition or of an event`,
        '  are shown, all together, on the live and results pages of the event: each at its place, at the bottom, on',
        '  the left, on the right, or at the top beside the title (scrolling when there are too many). Add, rename,',
        '  place and delete them on the Sponsors tab of the Configuration page and of the settings of an event: the',
        `  changes are synced to the other computers. ${dataDir}/sponsors has two example images, on the left.`,
        `  ${dataDir}/Exemple is an example competition (two events, fictitious participants) to try the app:`,
        '  delete the folder once your own competitions are there.',
        '',
        'CONFIGURING A LINE AND ITS DEVICES (a gate, button or mouse marks the start or the finish of a line)',
        '  1. Plug in the device, start the app and open the Diagnostics page (menu, Administration section).',
        '     The page lists every HID interface of the computer, then has one tab per device.',
        '  2. Open the tab of the device. Its interfaces are grouped by USB interface; unfold one and press each',
        '     button or cross each gate: the last report is shown bit by bit, and "Recent changes" lists the bits',
        '     that changed, e.g. "byte 1 bit 0 ↑ (mask 0x01)".',
        isWindows
            ? '     A mouse or keyboard cannot be read by Windows apps: see "WINDOWS: MICE AND KEYBOARDS" below.'
            : '     If the interface cannot be opened, see "LINUX: PERMISSIONS" below.',
        '  3. Click "+ Add to configuration": the Configuration page opens with a new device that has',
        '     the Vendor ID and Product ID of this one. Give it a unique name (e.g. "Receiver").',
        '  4. Under Lines, add a line: one per track timed at the same time on this computer, each with one',
        '     participant at a time. For its Start and its Finish, choose the device, click "Detect the button"',
        '     and press the button (or cross the gate): Report ID, Byte, Mask and Value are filled in. Several',
        '     lines can share a device, one button each.',
        '     They can also be typed: from "byte 1 bit 0 ↑ (mask 0x01)", Byte 1, Mask 01, Value 01. When',
        '     "Recent changes" has a Report ID column, byte 0 of the reports is a report ID: also set Report ID',
        '     to the value shown there. "Crossing on: release" records the crossing when the button is released.',
        '  5. If the device has several interfaces, open "Interface and unit selection, debugging" and set',
        '     Usage page / Usage to the ones of the interface that changed (e.g. 1 / 2 for a mouse).',
        '     To tell identical devices apart, set the serial number or the USB port shown on the Diagnostics page.',
        '  6. Save. The new configuration applies within a second: on the Diagnostics page, the device is',
        '     "listening" and the start or finish of its lines turns "pressed" when you press. The Race page has a',
        '     tab per line: each operator picks theirs.',
        '',
        isWindows ? 'WINDOWS: MICE AND KEYBOARDS' : null,
        isWindows ? '  Windows keeps mice and keyboards to itself: no app can read them. Options, best first:' : null,
        isWindows ? '  - use another interface of the device (vendor-defined, usage page 65280 or higher) if it has one;' : null,
        isWindows ? '  - switch the device to a joystick/gamepad or raw HID mode if it has one;' : null,
        isWindows ? '  - give its USB interface the WinUSB driver with Zadig. The app then reads it over USB, and Windows' : null,
        isWindows ? '    no longer uses it as a mouse (it stops moving the pointer and clicking on screen).' : null,
        isWindows ? '' : null,
        isWindows ? '  With Zadig:' : null,
        isWindows ? '  - Use a mouse dedicated to timing. Never do it on a wireless receiver (Logitech Unifying, Bolt...)' : null,
        isWindows ? '    that also serves your keyboard or your own mouse. It needs administrator rights.' : null,
        isWindows ? '  - The driver goes to the model: every unit of this model plugged into this computer gets it.' : null,
        isWindows ? '  1. On the Diagnostics page, tab of the mouse: note the number N of the "USB interface" that holds' : null,
        isWindows ? '     the row with usage 1/2 (Mouse), and the VID:PID of the device (MI_0N in the path is interface N).' : null,
        isWindows ? '  2. Download Zadig from https://zadig.akeo.ie and run it. Menu Options > List All Devices.' : null,
        isWindows ? '  3. Pick the mouse, and for a device with several interfaces the entry ending with "(Interface N)".' : null,
        isWindows ? '     Check that USB ID shows its VID and PID. Choose WinUSB as the driver, click Replace Driver.' : null,
        isWindows ? '  4. Within about 3 seconds, the Diagnostics page shows the interface again, with a path like' : null,
        isWindows ? '     usb:1-4:0 and the badge "read over USB (WinUSB)". Configure it as above (steps 2 to 6).' : null,
        isWindows ? '  Errors on the Diagnostics page:' : null,
        isWindows ? '    LIBUSB_ERROR_NOT_SUPPORTED or _NOT_FOUND   no WinUSB driver on this interface (wrong interface?)' : null,
        isWindows ? '    LIBUSB_ERROR_BUSY or _ACCESS                another program uses the interface' : null,
        isWindows ? '  To undo: Device Manager > Universal Serial Bus devices > right-click the mouse > Update driver >' : null,
        isWindows ? '  Browse my computer for drivers > Let me pick from a list of available drivers on my computer >' : null,
        isWindows ? '  USB Input Device > Next. If Windows puts WinUSB back when the mouse is replugged: right-click the' : null,
        isWindows ? '  mouse > Uninstall device, tick "Attempt to remove the driver for this device", then replug it.' : null,
        isWindows ? '' : null,
        isWindows ? null : 'LINUX: PERMISSIONS',
        isWindows ? null : '  Reading /dev/hidraw* needs a udev rule. The Diagnostics page and the diagnose tool print the exact',
        isWindows ? null : '  rule for a device that cannot be opened, e.g.:',
        isWindows ? null : '    KERNEL=="hidraw*", ATTRS{idVendor}=="046d", ATTRS{idProduct}=="c548", MODE="0660", GROUP="plugdev"',
        isWindows ? null : '  Put it in /etc/udev/rules.d/99-timing.rules, then replug the device. Your user must be in the group.',
        isWindows ? null : '',
        isWindows ? null : 'LINUX: KEEPING A MOUSE FROM CLICKING ON SCREEN',
        isWindows ? null : '  The desktop also gets the reports of a mouse: a press on a gate clicks wherever the pointer is.',
        isWindows ? null : '  To make the desktop ignore it (the app still reads it), add a line to the same udev file, e.g.:',
        isWindows ? null : '    SUBSYSTEM=="input", KERNEL=="event*", ATTRS{id/vendor}=="046d", ATTRS{id/product}=="4055", ENV{LIBINPUT_IGNORE_DEVICE}="1"',
        isWindows ? null : '  then run: sudo udevadm control --reload && sudo udevadm trigger, and replug the device.',
        isWindows ? null : '  cat /proc/bus/input/devices shows the IDs of the input devices (Vendor= and Product=). A mouse behind',
        isWindows ? null : '  a Logitech Unifying receiver has its own product ID; other receivers (e.g. Bolt) give it theirs, and',
        isWindows ? null : '  the rule then affects every mouse paired to the receiver.',
        isWindows ? null : '  Use a mouse dedicated to timing, never the one you point with.',
        isWindows ? null : '',
        'COMMAND-LINE DIAGNOSE TOOL',
        `  ${diagnose}                          list HID devices and check config.yaml`,
        `  ${diagnose} --listen <vid:pid>       show raw reports, press each button 3 times, then Ctrl+C`,
        '  It prints the buttons found (byte, mask, value) for the start or finish of a line. It does not list',
        '  the interfaces given to WinUSB.',
        '',
    ];
}

function french({ version, nodeVersion, platformName, dataDir, isWindows, start, diagnose }) {
    return [
        `Timing ${version} (${platformName}, Node ${nodeVersion} inclus)`,
        'English version: README.txt',
        'Deutsche Version: LIESMICH.txt',
        '',
        'DÉMARRER',
        `  ${start}`,
        '  L’application s’ouvre dans sa propre fenêtre (Microsoft Edge, Google Chrome ou Chromium sans barre',
        '  d’adresse ; à défaut, dans le navigateur par défaut) à l’adresse http://localhost:3001 (pour changer le',
        '  port, modifiez-le sur la page Configuration, puis redémarrez). La langue des pages se choisit avec le',
        '  drapeau à droite de la barre de titre.',
        isWindows ? '  Un double-clic sur le fichier fonctionne aussi. L’application tourne sans fenêtre de console : son journal' : null,
        isWindows ? '  est dans %APPDATA%\\cfm-timing\\logs\\timing.log, et une erreur qui l’arrête s’affiche dans une boîte de' : null,
        isWindows ? '  dialogue. timing.exe --console la lance plutôt dans la fenêtre de console, qui affiche le journal.' : null,
        isWindows ? '  Si Windows SmartScreen le bloque (« Windows a protégé votre ordinateur »), cliquez sur' : null,
        isWindows ? '  « Informations complémentaires », puis sur « Exécuter quand même ».' : null,
        '  Fermer la fenêtre de l’application, ou Quitter l’application dans le menu de ses pages (en haut à gauche),',
        `  arrête l’application et ferme sa fenêtre. ${isWindows ? 'Dans la console (--console), Ctrl+C l’arrête aussi.' : 'Ctrl+C dans sa fenêtre de terminal l’arrête aussi.'} Les autres`,
        '  fenêtres de navigateur sur l’application (par exemple la page Direct sur un autre écran) ne peuvent pas être',
        '  fermées par l’application : elles indiquent que l’application est arrêtée.',
        '',
        'AUTRES ORDINATEURS DU RÉSEAU',
        '  Ils ouvrent l’application à une adresse HTTPS de cet ordinateur, port 3002 (le port de l’application + 1),',
        '  par exemple https://192.168.1.5:3002 : les navigateurs ne gardent l’écran allumé pendant une course qu’en',
        '  HTTPS, ou sur localhost. L’onglet Réseau de la page Configuration liste ces adresses et donne le certificat',
        '  de cet ordinateur : installez-le une fois sur chacun des autres ordinateurs (comme autorité racine de',
        '  confiance), pour que leur navigateur ouvre l’application sans avertissement. Le pare-feu de cet ordinateur',
        '  doit autoriser les ports 3001 et 3002.',
        '',
        'DONNÉES',
        `  Le dossier ${dataDir} à côté de ce fichier contient tout ce que l’application lit et écrit, quel que soit`,
        '  le dossier depuis lequel elle est lancée :',
        `    ${dataDir}/config.yaml                            lignes, appareils, port et clé de synchronisation (page Configuration)`,
        `    ${dataDir}/<compétition>/<épreuve>/*.csv         participants : export des compétiteurs de l’UDA (ID,LastName,FirstName,...,Age Group)`,
        `                                                      ou une ligne « dossard;nom » chacun`,
        `    ${dataDir}/<compétition>/<épreuve>/config.yaml   réglages de l’épreuve (essais, période, accès)`,
        `    ${dataDir}/<compétition>/<épreuve>/<compétition>-<épreuve>-results.csv passages chronométrés, écrits par l’application`,
        `    ${dataDir}/<compétition>/<épreuve>/<compétition>-<épreuve>-uda-results.csv meilleur résultat de chaque participant, à importer dans l’UDA`,
        '  Sans config.yaml, l’application démarre sans ligne : ajoutez-les sur la page Configuration,',
        '  qui le crée. Pour utiliser un autre dossier : l’onglet Dossier de travail de la page Configuration (gardé',
        '  aux démarrages suivants, et après une mise à jour de l’application), ou --work-dir <dossier>, ou la variable',
        `  d’environnement TIMING_WORK_DIR (qui l’emportent sur le dossier choisi dans la page). Exemple : ${start} --work-dir ${isWindows ? 'C:\\timing' : '/srv/timing'}`,
        '  Les modifications des fichiers sont prises en compte pendant que l’application tourne.',
        `  Les images des sponsors (png, jpg, svg, webp…) placées dans un dossier sponsors de ${dataDir}, d’une`,
        '  compétition ou d’une épreuve s’affichent, toutes ensemble, sur les pages Direct et Résultats de',
        '  l’épreuve : chacune à son emplacement, en bas, à gauche, à droite ou en haut à côté du titre (en défilant',
        '  quand il y en a trop). Ajoutez, renommez, placez et supprimez-les dans l’onglet Sponsors de la page',
        '  Configuration et des réglages d’une épreuve : les changements sont synchronisés avec les autres ordinateurs.',
        `  ${dataDir}/sponsors contient deux images d’exemple, à gauche.`,
        `  ${dataDir}/Exemple est une compétition d’exemple (deux épreuves, participants fictifs) pour essayer`,
        '  l’application : supprimez le dossier quand vos propres compétitions sont en place.',
        '',
        'CONFIGURER UNE LIGNE ET SES APPAREILS (une cellule, un bouton ou une souris marque le départ ou l’arrivée',
        'd’une ligne)',
        '  1. Branchez l’appareil, démarrez l’application et ouvrez la page Diagnostic (menu, section',
        '     Administration). Elle liste toutes les interfaces HID de l’ordinateur, puis a un onglet par appareil.',
        '  2. Ouvrez l’onglet de l’appareil. Ses interfaces sont groupées par interface USB ; dépliez-en une et',
        '     appuyez sur chaque bouton ou franchissez chaque cellule : le dernier rapport s’affiche bit par bit,',
        '     et « Changements récents » liste les bits modifiés, par ex. « byte 1 bit 0 ↑ (mask 0x01) ».',
        isWindows
            ? '     Windows ne laisse pas les applications lire une souris ou un clavier : voir « WINDOWS : SOURIS ET\n     CLAVIERS » plus bas.'
            : '     Si l’interface ne peut pas être ouverte, voir « LINUX : DROITS D’ACCÈS » plus bas.',
        '  3. Cliquez sur « + Ajouter à la configuration » : la page Configuration s’ouvre avec un nouvel',
        '     appareil qui a le Vendor ID et le Product ID de celui-ci. Donnez-lui un nom unique (par ex.',
        '     « Récepteur »).',
        '  4. Dans Lignes, ajoutez une ligne : une par piste chronométrée en même temps sur cet ordinateur, avec',
        '     un participant à la fois sur chacune. Pour son Départ et son Arrivée, choisissez l’appareil, cliquez',
        '     sur « Détecter le bouton » et appuyez sur le bouton (ou franchissez la cellule) : Report ID, Octet,',
        '     Masque et Valeur sont remplis. Plusieurs lignes peuvent partager un appareil, un bouton chacune.',
        '     Ils peuvent aussi être saisis : à partir de « byte 1 bit 0 ↑ (mask 0x01) », Octet 1, Masque 01,',
        '     Valeur 01. Quand « Changements récents » a une colonne Report ID, l’octet 0 des rapports est un',
        '     numéro de rapport : renseignez aussi Report ID avec la valeur affichée. « Passage enregistré : au',
        '     relâchement » enregistre le passage quand le bouton est relâché.',
        '  5. Si l’appareil a plusieurs interfaces, ouvrez « Choix de l’interface et de l’unité, débogage » et',
        '     renseignez Usage page / Usage avec ceux de l’interface qui a changé (par ex. 1 / 2 pour une souris).',
        '     Pour distinguer des appareils identiques, renseignez le numéro de série ou le port USB affichés sur',
        '     la page Diagnostic.',
        '  6. Enregistrez. La nouvelle configuration s’applique dans la seconde : sur la page Diagnostic,',
        '     l’appareil est « à l’écoute » et le départ ou l’arrivée de ses lignes passe à « appuyé » quand vous',
        '     appuyez. La page Course a un onglet par ligne : chaque opérateur choisit la sienne.',
        '',
        isWindows ? 'WINDOWS : SOURIS ET CLAVIERS' : null,
        isWindows ? '  Windows garde les souris et les claviers pour lui : aucune application ne peut les lire. Solutions,' : null,
        isWindows ? '  de la meilleure à la moins bonne :' : null,
        isWindows ? '  - utiliser une autre interface de l’appareil (constructeur, usage page 65280 ou plus) s’il en a une ;' : null,
        isWindows ? '  - passer l’appareil en mode joystick/manette ou HID brut s’il en a un ;' : null,
        isWindows ? '  - donner à son interface USB le pilote WinUSB avec Zadig. L’application la lit alors directement en' : null,
        isWindows ? '    USB, et Windows ne l’utilise plus comme souris (elle ne bouge plus le pointeur et ne clique plus).' : null,
        isWindows ? '' : null,
        isWindows ? '  Avec Zadig :' : null,
        isWindows ? '  - Utilisez une souris réservée au chronométrage. Jamais sur un récepteur sans fil (Logitech Unifying,' : null,
        isWindows ? '    Bolt…) qui sert aussi votre clavier ou votre propre souris. Il faut les droits administrateur.' : null,
        isWindows ? '  - Le pilote s’applique au modèle : tous les exemplaires de ce modèle branchés sur cet ordinateur.' : null,
        isWindows ? '  1. Sur la page Diagnostic, onglet de la souris : notez le numéro N de l’« Interface USB » qui contient' : null,
        isWindows ? '     la ligne d’usage 1/2 (Mouse), et le VID:PID de l’appareil (MI_0N dans le chemin = interface N).' : null,
        isWindows ? '  2. Téléchargez Zadig sur https://zadig.akeo.ie et lancez-le. Menu Options > List All Devices.' : null,
        isWindows ? '  3. Choisissez la souris, et pour un appareil à plusieurs interfaces l’entrée qui finit par' : null,
        isWindows ? '     « (Interface N) ». Vérifiez que USB ID montre son VID et son PID. Choisissez le pilote WinUSB,' : null,
        isWindows ? '     puis cliquez sur Replace Driver.' : null,
        isWindows ? '  4. En 3 secondes environ, la page Diagnostic affiche de nouveau l’interface, avec un chemin du type' : null,
        isWindows ? '     usb:1-4:0 et le badge « lu en USB direct (WinUSB) ». Configurez-la comme plus haut (étapes 2 à 6).' : null,
        isWindows ? '  Erreurs sur la page Diagnostic :' : null,
        isWindows ? '    LIBUSB_ERROR_NOT_SUPPORTED ou _NOT_FOUND   pas de pilote WinUSB sur cette interface (mauvaise interface ?)' : null,
        isWindows ? '    LIBUSB_ERROR_BUSY ou _ACCESS                un autre programme utilise l’interface' : null,
        isWindows ? '  Pour annuler : Gestionnaire de périphériques > Périphériques USB (Universal Serial Bus) > clic droit' : null,
        isWindows ? '  sur la souris > Mettre à jour le pilote > Parcourir mon poste de travail pour rechercher des pilotes >' : null,
        isWindows ? '  Choisir parmi une liste de pilotes disponibles sur mon ordinateur > Périphérique d’entrée USB >' : null,
        isWindows ? '  Suivant. Si Windows remet WinUSB quand la souris est rebranchée : clic droit sur la souris >' : null,
        isWindows ? '  Désinstaller l’appareil, cochez « Tenter de supprimer le pilote de ce périphérique », puis rebranchez-la.' : null,
        isWindows ? '' : null,
        isWindows ? null : 'LINUX : DROITS D’ACCÈS',
        isWindows ? null : '  Lire /dev/hidraw* demande une règle udev. La page Diagnostic et l’outil diagnose affichent la règle',
        isWindows ? null : '  exacte pour un appareil qui ne peut pas être ouvert, par ex. :',
        isWindows ? null : '    KERNEL=="hidraw*", ATTRS{idVendor}=="046d", ATTRS{idProduct}=="c548", MODE="0660", GROUP="plugdev"',
        isWindows ? null : '  Mettez-la dans /etc/udev/rules.d/99-timing.rules, puis rebranchez l’appareil. Votre utilisateur doit',
        isWindows ? null : '  être dans le groupe.',
        isWindows ? null : '',
        isWindows ? null : 'LINUX : EMPÊCHER UNE SOURIS DE CLIQUER À L’ÉCRAN',
        isWindows ? null : '  Le bureau reçoit aussi les rapports d’une souris : un appui sur une cellule clique là où est le',
        isWindows ? null : '  pointeur. Pour que le bureau l’ignore (l’application la lit toujours), ajoutez une ligne au même',
        isWindows ? null : '  fichier udev, par ex. :',
        isWindows ? null : '    SUBSYSTEM=="input", KERNEL=="event*", ATTRS{id/vendor}=="046d", ATTRS{id/product}=="4055", ENV{LIBINPUT_IGNORE_DEVICE}="1"',
        isWindows ? null : '  puis lancez : sudo udevadm control --reload && sudo udevadm trigger, et rebranchez l’appareil.',
        isWindows ? null : '  cat /proc/bus/input/devices affiche les identifiants des périphériques d’entrée (Vendor= et Product=).',
        isWindows ? null : '  Une souris derrière un récepteur Logitech Unifying a son propre identifiant produit ; d’autres',
        isWindows ? null : '  récepteurs (par ex. Bolt) lui donnent le leur, et la règle touche alors toutes les souris appairées.',
        isWindows ? null : '  Utilisez une souris dédiée au chronométrage, jamais celle avec laquelle vous pointez.',
        isWindows ? null : '',
        'OUTIL DE DIAGNOSTIC EN LIGNE DE COMMANDE',
        `  ${diagnose}                          liste les appareils HID et vérifie config.yaml`,
        `  ${diagnose} --listen <vid:pid>       affiche les rapports bruts : appuyez 3 fois sur chaque bouton, puis Ctrl+C`,
        '  Il affiche les boutons trouvés (octet, masque, valeur) pour le départ ou l’arrivée d’une ligne. Il ne',
        '  liste pas les interfaces passées en WinUSB.',
        '',
    ];
}

function german({ version, nodeVersion, platformName, dataDir, isWindows, start, diagnose }) {
    return [
        `Timing ${version} (${platformName}, Node ${nodeVersion} enthalten)`,
        'English version: README.txt',
        'Version française : LISEZMOI.txt',
        '',
        'STARTEN',
        `  ${start}`,
        '  Die App öffnet sich in ihrem eigenen Fenster (Microsoft Edge, Google Chrome oder Chromium ohne',
        '  Adressleiste; sonst im Standardbrowser) unter http://localhost:3001 (um den Port zu ändern, auf der Seite',
        '  Konfiguration einstellen, dann neu starten). Die Sprache der Seiten wird mit der Flagge rechts in der',
        '  Titelleiste gewählt.',
        isWindows ? '  Ein Doppelklick auf die Datei funktioniert auch. Die App läuft ohne Konsolenfenster: ihr Protokoll ist in' : null,
        isWindows ? '  %APPDATA%\\cfm-timing\\logs\\timing.log, und ein Fehler, der sie beendet, wird in einem Meldungsfenster gezeigt.' : null,
        isWindows ? '  timing.exe --console startet sie stattdessen im Konsolenfenster, das das Protokoll zeigt.' : null,
        isWindows ? '  Blockiert Windows SmartScreen sie („Der Computer wurde durch Windows geschützt“), klicke auf' : null,
        isWindows ? '  „Weitere Informationen“ und dann auf „Trotzdem ausführen“.' : null,
        '  Das Schließen des App-Fensters oder App beenden im Menü ihrer Seiten (oben links) beendet die App und',
        `  schließt ihr Fenster. ${isWindows ? 'In der Konsole (--console) beendet Strg+C sie auch.' : 'Strg+C in ihrem Terminalfenster beendet sie auch.'} Andere Browserfenster`,
        '  auf der App (z. B. die Live-Seite auf einem anderen Bildschirm) kann die App nicht schließen: sie zeigen,',
        '  dass die App beendet ist.',
        '',
        'ANDERE COMPUTER IM NETZWERK',
        '  Sie öffnen die App unter einer HTTPS-Adresse dieses Computers, Port 3002 (der Port der App + 1), z. B.',
        '  https://192.168.1.5:3002: Browser halten den Bildschirm während eines Laufs nur über HTTPS oder auf',
        '  localhost eingeschaltet. Der Reiter Netzwerk der Seite Konfiguration listet diese Adressen und gibt das',
        '  Zertifikat dieses Computers: installiere es einmal auf jedem der anderen Computer (als vertrauenswürdige',
        '  Stammzertifizierungsstelle), damit ihr Browser die App ohne Warnung öffnet. Die Firewall dieses Computers',
        '  muss die Ports 3001 und 3002 erlauben.',
        '',
        'DATEN',
        `  Der Ordner ${dataDir} neben dieser Datei enthält alles, was die App liest und schreibt, egal aus welchem`,
        '  Ordner sie gestartet wird:',
        `    ${dataDir}/config.yaml                            Bahnen, Geräte, Port und Synchronisierungsschlüssel (Seite Konfiguration)`,
        `    ${dataDir}/<Wettkampf>/<Disziplin>/*.csv          Teilnehmer: Teilnehmerexport der UDA (ID,LastName,FirstName,...,Age Group)`,
        `                                                      oder je eine Zeile „Startnummer;Name“`,
        `    ${dataDir}/<Wettkampf>/<Disziplin>/config.yaml    Einstellungen der Disziplin (Versuche, Zeitraum, Zugang)`,
        `    ${dataDir}/<Wettkampf>/<Disziplin>/<Wettkampf>-<Disziplin>-results.csv gezeitete Läufe, von der App geschrieben`,
        `    ${dataDir}/<Wettkampf>/<Disziplin>/<Wettkampf>-<Disziplin>-uda-results.csv bestes Ergebnis jedes Teilnehmers, zum Import in die UDA`,
        '  Ohne config.yaml startet die App ohne Bahnen: füge sie auf der Seite Konfiguration hinzu, die',
        '  die Datei erstellt. Für einen anderen Ordner: der Reiter Arbeitsordner der Seite Konfiguration (bleibt bei',
        '  den nächsten Starts und nach einem Update der App erhalten), oder --work-dir <Ordner>, oder die',
        `  Umgebungsvariable TIMING_WORK_DIR (sie haben Vorrang vor dem auf der Seite gewählten Ordner). Beispiel: ${start} --work-dir ${isWindows ? 'C:\\timing' : '/srv/timing'}`,
        '  Änderungen an den Dateien werden übernommen, während die App läuft.',
        `  Sponsorenbilder (png, jpg, svg, webp…) in einem Ordner sponsors von ${dataDir}, eines Wettkampfs oder einer`,
        '  Disziplin werden alle zusammen auf den Seiten Live und Ergebnisse der Disziplin gezeigt: jedes an seinem',
        '  Platz, unten, links, rechts oder oben neben dem Titel (laufend, wenn es zu viele sind). Füge sie im Reiter',
        '  Sponsoren der Seite Konfiguration und der Einstellungen einer Disziplin hinzu, benenne, platziere und',
        '  lösche sie dort: die Änderungen werden mit den anderen Computern synchronisiert.',
        `  ${dataDir}/sponsors enthält zwei Beispielbilder, links.`,
        `  ${dataDir}/Exemple ist ein Beispielwettkampf (zwei Disziplinen, erfundene Teilnehmer) zum Ausprobieren:`,
        '  lösche den Ordner, sobald deine eigenen Wettkämpfe da sind.',
        '',
        'EINE BAHN UND IHRE GERÄTE KONFIGURIEREN (Lichtschranke, Taster oder Maus markiert Start oder Ziel einer Bahn)',
        '  1. Schließe das Gerät an, starte die App und öffne die Seite Diagnose (Menü, Bereich Verwaltung).',
        '     Die Seite listet alle HID-Schnittstellen des Computers auf und hat dann einen Tab pro Gerät.',
        '  2. Öffne den Tab des Geräts. Seine Schnittstellen sind nach USB-Schnittstelle gruppiert; klappe eine auf',
        '     und drücke jeden Taster oder durchquere jede Lichtschranke: der letzte Report wird Bit für Bit',
        '     angezeigt, und „Letzte Änderungen“ listet die geänderten Bits, z. B. „Byte 1 Bit 0 ↑ (Maske 0x01)“.',
        isWindows
            ? '     Eine Maus oder Tastatur kann von Windows-Apps nicht gelesen werden: siehe unten „WINDOWS: MÄUSE UND\n     TASTATUREN“.'
            : '     Wenn die Schnittstelle nicht geöffnet werden kann, siehe unten „LINUX: ZUGRIFFSRECHTE“.',
        '  3. Klicke auf „+ Zur Konfiguration hinzufügen“: die Seite Konfiguration öffnet sich mit einem',
        '     neuen Gerät, das die Hersteller-ID und Produkt-ID dieses Geräts hat. Gib ihm einen eindeutigen Namen',
        '     (z. B. „Empfänger“).',
        '  4. Füge unter Bahnen eine Bahn hinzu: eine pro Strecke, die auf diesem Computer gleichzeitig gemessen',
        '     wird, mit jeweils einem Teilnehmer. Wähle für ihren Start und ihr Ziel das Gerät, klicke auf „Taste',
        '     erkennen“ und drücke die Taste (oder durchquere die Lichtschranke): Report-ID, Byte, Maske und Wert',
        '     werden ausgefüllt. Mehrere Bahnen können sich ein Gerät teilen, mit je einer Taste.',
        '     Sie können auch eingegeben werden: aus „Byte 1 Bit 0 ↑ (Maske 0x01)“ Byte 1, Maske 01, Wert 01.',
        '     Wenn „Letzte Änderungen“ eine Spalte Report-ID hat, ist Byte 0 der Reports eine Report-ID: stelle',
        '     dann auch Report-ID auf den dort angezeigten Wert. „Durchgang beim: Loslassen“ erfasst den',
        '     Durchgang, wenn die Taste losgelassen wird.',
        '  5. Wenn das Gerät mehrere Schnittstellen hat, öffne „Auswahl von Schnittstelle und Gerät, Fehlersuche“',
        '     und setze Usage Page / Usage auf die Werte der Schnittstelle, die sich geändert hat (z. B. 1 / 2 für',
        '     eine Maus). Um identische Geräte zu unterscheiden, setze die Seriennummer oder den USB-Anschluss, die',
        '     auf der Seite Diagnose angezeigt werden.',
        '  6. Speichern. Die neue Konfiguration gilt innerhalb einer Sekunde: auf der Seite Diagnose ist das Gerät',
        '     „empfangsbereit“, und Start oder Ziel seiner Bahnen wechseln beim Drücken auf „gedrückt“. Die Seite',
        '     Rennen hat einen Tab pro Bahn: jeder Bediener wählt seine.',
        '',
        isWindows ? 'WINDOWS: MÄUSE UND TASTATUREN' : null,
        isWindows ? '  Windows behält Mäuse und Tastaturen für sich: keine App kann sie lesen. Möglichkeiten, die beste zuerst:' : null,
        isWindows ? '  - eine andere Schnittstelle des Geräts verwenden (herstellerdefiniert, Usage Page 65280 oder höher),' : null,
        isWindows ? '    falls es eine hat;' : null,
        isWindows ? '  - das Gerät in einen Joystick-/Gamepad- oder Raw-HID-Modus schalten, falls es einen hat;' : null,
        isWindows ? '  - seiner USB-Schnittstelle mit Zadig den Treiber WinUSB geben. Die App liest sie dann über USB, und' : null,
        isWindows ? '    Windows verwendet sie nicht mehr als Maus (sie bewegt den Zeiger nicht mehr und klickt nicht mehr).' : null,
        isWindows ? '' : null,
        isWindows ? '  Mit Zadig:' : null,
        isWindows ? '  - Verwende eine Maus, die nur für die Zeitnahme dient. Nie mit einem Funkempfänger (Logitech Unifying,' : null,
        isWindows ? '    Bolt…), der auch deine Tastatur oder deine eigene Maus bedient. Administratorrechte sind nötig.' : null,
        isWindows ? '  - Der Treiber gilt für das Modell: jedes an diesen Computer angeschlossene Exemplar dieses Modells.' : null,
        isWindows ? '  1. Auf der Seite Diagnose, Tab der Maus: notiere die Nummer N der „USB-Schnittstelle“, die die Zeile' : null,
        isWindows ? '     mit Usage 1/2 (Mouse) enthält, und die VID:PID des Geräts (MI_0N im Pfad ist Schnittstelle N).' : null,
        isWindows ? '  2. Lade Zadig von https://zadig.akeo.ie herunter und starte es. Menü Options > List All Devices.' : null,
        isWindows ? '  3. Wähle die Maus, bei einem Gerät mit mehreren Schnittstellen den Eintrag, der auf „(Interface N)“' : null,
        isWindows ? '     endet. Prüfe, dass USB ID ihre VID und PID zeigt. Wähle WinUSB als Treiber, klicke auf Replace Driver.' : null,
        isWindows ? '  4. Nach etwa 3 Sekunden zeigt die Seite Diagnose die Schnittstelle wieder an, mit einem Pfad wie' : null,
        isWindows ? '     usb:1-4:0 und dem Hinweis „über USB gelesen (WinUSB)“. Konfiguriere sie wie oben (Schritte 2 bis 6).' : null,
        isWindows ? '  Fehler auf der Seite Diagnose:' : null,
        isWindows ? '    LIBUSB_ERROR_NOT_SUPPORTED oder _NOT_FOUND   kein WinUSB-Treiber auf dieser Schnittstelle (falsche Schnittstelle?)' : null,
        isWindows ? '    LIBUSB_ERROR_BUSY oder _ACCESS                ein anderes Programm verwendet die Schnittstelle' : null,
        isWindows ? '  Rückgängig machen: Geräte-Manager > USB-Controller (Universal Serial Bus) > Rechtsklick auf die Maus >' : null,
        isWindows ? '  Treiber aktualisieren > Auf meinem Computer nach Treibern suchen > Aus einer Liste verfügbarer Treiber' : null,
        isWindows ? '  auf meinem Computer auswählen > USB-Eingabegerät > Weiter. Wenn Windows WinUSB wieder einsetzt, sobald' : null,
        isWindows ? '  die Maus neu angeschlossen wird: Rechtsklick auf die Maus > Gerät deinstallieren, „Treiber für dieses' : null,
        isWindows ? '  Gerät entfernen“ ankreuzen, dann die Maus neu anschließen.' : null,
        isWindows ? '' : null,
        isWindows ? null : 'LINUX: ZUGRIFFSRECHTE',
        isWindows ? null : '  Das Lesen von /dev/hidraw* braucht eine udev-Regel. Die Seite Diagnose und das Tool diagnose zeigen die',
        isWindows ? null : '  genaue Regel für ein Gerät, das nicht geöffnet werden kann, z. B.:',
        isWindows ? null : '    KERNEL=="hidraw*", ATTRS{idVendor}=="046d", ATTRS{idProduct}=="c548", MODE="0660", GROUP="plugdev"',
        isWindows ? null : '  Lege sie in /etc/udev/rules.d/99-timing.rules ab und schließe das Gerät neu an. Dein Benutzer muss in',
        isWindows ? null : '  der Gruppe sein.',
        isWindows ? null : '',
        isWindows ? null : 'LINUX: VERHINDERN, DASS EINE MAUS AUF DEM BILDSCHIRM KLICKT',
        isWindows ? null : '  Der Desktop bekommt die Reports einer Maus ebenfalls: ein Druck auf eine Lichtschranke klickt dort,',
        isWindows ? null : '  wo der Zeiger steht. Damit der Desktop sie ignoriert (die App liest sie weiterhin), füge der',
        isWindows ? null : '  gleichen udev-Datei eine Zeile hinzu, z. B.:',
        isWindows ? null : '    SUBSYSTEM=="input", KERNEL=="event*", ATTRS{id/vendor}=="046d", ATTRS{id/product}=="4055", ENV{LIBINPUT_IGNORE_DEVICE}="1"',
        isWindows ? null : '  dann: sudo udevadm control --reload && sudo udevadm trigger, und schließe das Gerät neu an.',
        isWindows ? null : '  cat /proc/bus/input/devices zeigt die IDs der Eingabegeräte (Vendor= und Product=). Eine Maus hinter',
        isWindows ? null : '  einem Logitech-Unifying-Empfänger hat eine eigene Produkt-ID; andere Empfänger (z. B. Bolt) geben ihr',
        isWindows ? null : '  ihre eigene, und die Regel betrifft dann alle gekoppelten Mäuse.',
        isWindows ? null : '  Nimm eine Maus nur für die Zeitmessung, nie die, mit der du zeigst.',
        isWindows ? null : '',
        'DIAGNOSE-TOOL FÜR DIE KOMMANDOZEILE',
        `  ${diagnose}                          listet die HID-Geräte auf und prüft config.yaml`,
        `  ${diagnose} --listen <vid:pid>       zeigt die rohen Reports: drücke jeden Taster 3 Mal, dann Strg+C`,
        '  Es zeigt die gefundenen Tasten (Byte, Maske, Wert) für Start oder Ziel einer Bahn. Es listet die an',
        '  WinUSB übergebenen Schnittstellen nicht auf.',
        '',
    ];
}
