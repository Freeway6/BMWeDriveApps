# i4 EV Apps für den MGU Store

Vier Apps für BMW-Elektroautos mit iDrive 8 (OS 8) oder iDrive 7. Gemacht für den **i4 (G26)**, gedacht auch für
andere BMW mit eDrive der 5. Generation (iX3, iX). Installiert werden sie über den
[mgu-store](https://github.com/robertnisipeanu/mgu-store).

| App | Was sie zeigt |
|---|---|
| **Ladekurve** | Zeichnet jede Ladung auf: Leistung über Ladestand, Zelltemperatur, Energie, Kosten und die Zeit pro 10 %. Vergleicht jede Ladung mit deiner besten und lernt, was dein Auto bei welcher Temperatur wirklich lädt. Auf Wunsch **live auf iPhone und Apple Watch** (siehe unten). |
| **Vorkonditionierung** | Ist der Akku warm genug zum Schnellladen? Zeigt Zelltemperatur, Aufwärmrate, die erwartete DC-Leistung und die Zeit bis 80 % (jetzt und bei warmem Akku) und was eine Ankunft in 10, 20 oder 30 Minuten bringt. |
| **Rekuperation** | Zeigt die zurückgewonnene Energie pro Fahrt und insgesamt, ihren Anteil am Verbrauch und die gewonnene Reichweite. Für jede Bremsung: wie viel der Bewegungsenergie zurück in den Akku ging, je nach Bremsstärke. |
| **Effizienz-Coach** | Zeigt den Live-Verbrauch, den Durchschnitt der letzten Kilometer und die geschätzte Reichweite. Vergleiche deinen Verbrauch bei gleichem Tempo oder nach Außentemperatur, Fahrmodus und Klima. |

> Inoffizielles Hobbyprojekt ohne Verbindung zu BMW. Bitte die Apps nur im Stand oder als Beifahrer bedienen.
> Sie **lesen nur** (UDS `0x22 ReadDataByIdentifier`) und schreiben nichts ins Auto. Die Nutzung erfolgt auf eigenes Risiko.

## Bedienung im i4

Im Vollbild mit Touch-Unterstützung öffnet ein Tipp auf die obere Leiste die gewünschte Seite.
Unter **Jetzt** stehen die wichtigsten Werte links, Verlauf oder Vergleich rechts. Der weiße Punkt
im Bogen zeigt den Messwert. Der Strich markiert je nach App das Ladeziel, die
Temperaturgrenze oder den Nullpunkt.

| Aufgabe | So geht es |
|---|---|
| Eine Ladung vergleichen | In **Ladungen** auf eine Zeile tippen. Unter **Kurve** mit **Neuere** und **Ältere** wechseln oder **Als Referenz** wählen. **Referenz lösen** schaltet zurück zum automatischen Vergleich. |
| Den Ladestopp planen | In **Vorkonditionierung** unter **Planen** die erwartete Leistung und Dauer bei Ankunft prüfen. Ladeziel und Schnelllader stehen unter **Einstellungen**. Die App schaltet die Heizung nicht ein. |
| Bremsungen ansehen | In **Rekuperation** auf **Alle anzeigen** tippen. **Bremsstärke** vergleicht den geschätzten Anteil der Bremsenergie, der in den Akku zurückfloss. |
| Live-Verbrauch ablesen | Im **Effizienz-Coach** zeigt der Bogen unter **Jetzt** den Momentanverbrauch. Bei Rekuperation wird der Wert negativ und der Bogen grün. Unter 5 km/h oder bei fehlendem Tempo erscheint die Akkuleistung in kW. |
| Verbrauch vergleichen | Neben dem Bogen den Schnitt über 2, 5 oder 10 km wählen. Aus diesem Schnitt schätzt der Coach die Reichweite. Nach Fahrtende zeigt **Jetzt** die letzte Fahrt und bis zu vier frühere Fahrten. |
| Ältere Werte finden | In einer Liste nach oben wischen oder **Ältere** antippen. Der Zähler zeigt den sichtbaren Abschnitt. Auch die Diagnoseseite lässt sich durchblättern. |

Wenn der Store-Renderer die Controller-Eingaben weiterreicht, wechselt Drehen den Fokus und
Drücken bestätigt die Auswahl. Ohne Touch-Unterstützung bleiben die HMI-Tasten für Seitenwechsel,
Einstellungen und die jeweils verfügbaren Aktionen erhalten.

Unter **Einstellungen → Anzeige und Einheiten** stehen Farbschema und Einheiten. Neue Installationen
starten mit **eDrive Blau**. Eine gespeicherte Farbauswahl bleibt erhalten. **DEMO-DATEN** kennzeichnet
simulierte Werte. Wer ausschließlich Fahrzeugdaten sehen möchte, wählt unter **Diagnose und Demo →
Demodaten** die Option **Nie**. Ein Doppelstrich steht für einen fehlenden oder nicht berechenbaren Wert.

## Stand

- Frühere Versionen liefen auf einem i4 mit iDrive 8. Die überarbeitete Oberfläche (Ladekurve 0.5.1,
  Effizienz-Coach 0.4.1, Vorkonditionierung und Rekuperation 0.4.0) wurde im Simulator geprüft.
  Der Test dieser Versionen auf der Headunit steht aus.
- **Die DIDs** des Batteriesteuergeräts (SME, `0x07`) stammen aus Mitschnitten bei [OBDb](https://github.com/OBDb),
  inzwischen auch vom i4 ([BMW-i4](https://github.com/OBDb/BMW-i4)):
  - BMS-Ladestand `E5CE`, Spannung `E54D`, Strom `E561`, Energie `E5C7`, Zelltemperaturen `DDC0`, Zellspannungen
    `DDBF`, DC-Stecker `DEF7` – genau die, die die Apps fragen.
  - Den Strom `E561` liest OBDb beim i4 und iX nur aus seinen letzten zwei Bytes (16 Bit, höchstens 327 A), beim
    iX3 als einen 32-Bit-Wert. Die Apps kommen mit beidem zurecht.
  - Die Stromrichtung lernen die Apps selbst: daraus, ob der Ladestand steigt oder fällt.
- **Getestet:**
  - 32 Logiktests in `node test/run.js`, darunter der UDS-Weg gegen ein simuliertes Batteriesteuergerät der 5. und 4. Generation, abweichende Ladestände und Messausfälle, Live-Verbrauch im Coach, der Live-Weg zum iPhone (Verschlüsselung, Namensauflösung über das Uplink, TLS, Relay) und die Breite der Seiten auf iDrive 8,
  - die Ladekurve gegen ein simuliertes i4 (`node tools/sim_charge.js`): das Auto meldet „abgestellt“, obwohl jemand
    drin sitzt; AC-Laden mit andersherum gezähltem Strom; DC mit über 327 A;
  - 6 Tests des Relays in `node relay/test/run.mjs`;
  - Bedienung mit simulierten Touch-, Dreh- und HMI-Eingaben, Wechsel zwischen Seiten, Einstellungen und lange Listen (`node test/ui.js`),
  - die Vorschau mit und ohne Demodaten als PNG (`tools/preview.sh`) und auf den simulierten Displays von iDrive 8 und iDrive 7 (`tools/screens.sh`),
  - eine Prüfung auf Syntax, die die Headunit (Node 8.16) nicht kennt (`tools/check_node8.sh`).

**Welchen Ladestand zeigt die Ladekurve?** Unter **Jetzt** berechnet die App den nutzbaren Anteil aus
gespeicherter Energie und nutzbarer Kapazität derselben Batterieantwort (`E5C7`). Bei 56,49 von 80,70 kWh
ergibt das 70,0 %. Auch neue Ladekurven und die Zeit bis zum Ladeziel verwenden diesen Wert.
Die Berechnung nähert die Anzeige im Kombiinstrument an. Der interne Prozentwert des Batteriemanagements
(BMS) kann davon abweichen, wie ein [Messbeispiel vom i4](https://github.com/SenseiIssei/Caruspex/issues/117#issuecomment-7673661996) zeigt.

**Was passiert bei fehlenden Daten?** Die Zeitangabe unter **Jetzt** bezieht sich auf den Ladestand.
Fehlt ein plausibles Wertepaar, erscheint der **BMS-Ladestand** als gelber Ersatzwert. Bei einer laufenden
Kurve auf Basis der Energiedaten pausiert dann die Prognose. Liegen die Energiedaten erst nach Ladestart
vor, beginnt die Kurve beim ersten nutzbaren Messwert und die Ladung gilt als unvollständig.
Fehlen beide Quellen oder ist der Messwert älter als 15 Sekunden, zeigt die App „--“.
Die Aufzeichnung der geladenen kWh läuft bei gültiger Leistung weiter.

Unter **Einstellungen → Diagnose und Demo** lässt sich die **Diagnoseseite** einschalten. Die Zeile
**Ladestand jetzt** zeigt die Berechnung und, sofern verfügbar, den BMS-Wert zum Vergleich. Die Seite zeigt auch jede
UDS-Antwort mit Rohbytes, Wert oder Fehler, dazu den Fahrzeugzustand und wann zuletzt gelesen wurde. Wenn ein Wert
fehlt oder unplausibel ist, lassen sich DIDs und Skalierung pro App in `apps/<id>/app.json` unter `config.hv`
anpassen (Vorlage und alle Kandidaten: `lib/ev_hv.js`, `DEFAULTS`).

## Installation über den MGU Store

Voraussetzung: Der MGU Store ist auf der Headunit installiert. Dazu braucht man Root-SSH, siehe die
[README des Stores](https://github.com/robertnisipeanu/mgu-store#requirements).

1. Im Auto: Store → Settings → **Add source** → `Freeway6/BMWeDriveApps` eingeben → den Branch `main` wählen.
   Ist das Repository privat, braucht der Store dafür einen Zugang (Settings → **Accounts**: *Sign in with GitHub*
   oder ein Token mit Leserecht auf *Contents*).
2. Im Store die Apps öffnen und **Install** tippen. Die Headunit baut sie selbst aus dem Quelltext; das BMW-SDK nimmt sie von einer Original-App im Auto.
3. Auf iDrive 8 werden Installationen erst nach einem Neustart der Headunit wirksam: Settings → **Restart head unit**.
4. Neue Commits auf `main` erscheinen im Store als Update (Installed → **Update**).

Für eine Grafik mit 60 fps sorgt der Renderer, den der Store mitinstalliert. Ohne ihn zeichnen die Apps
langsamer (PNG, etwa 2 Bilder/s).

## Wie die Apps lesen

- **Batterie** (UDS am Batteriesteuergerät `0x07`; Kandidaten in dieser Reihenfolge):
  - gespeicherte Energie und nutzbare Kapazität `E5C7` (Grundlage des Ladestands in der Ladekurve),
  - BMS-Ladestand `E5CE` (sonst `DDBC`, in der Ladekurve als Ersatzwert und zur Diagnose),
  - Spannung `E54D` (sonst `DD68`/`DDB4`);
  - Strom `E561` (sonst `DD69`);
  - Zelltemperaturen `DDC0`;
  - Zellspannungen `E553`.
- **Kombi** (`0x60`): Kilometerstand `D10D`. **Ladeeinheit** (`0x14`): DC-Stecker `DEF7`.
- **Fahrzeugsignale** (SOME/IP, ohne Anfrage): Tempo, Außentemperatur, Fahrzeugzustand, Fahrmodus, Klima an/aus, Batterietemperatur.
- **Live-Verbrauch im Effizienz-Coach** ergibt sich aus der Akkuleistung in kW mal 100 geteilt durch das Tempo in km/h.
  Auf **Jetzt** fragt der Coach den Akkustrom etwa jede Sekunde ab und verwendet die Spannung für rund drei Sekunden.
  Fehlen aktuelle Messwerte für die Leistung, erscheint „Keine Messung“. Ohne aktuelle Restenergie entfällt die
  Reichweitenschätzung. Bei der Einheit mi/kWh zeigt der Coach bei null oder negativer Leistung den Wert in kW.
  Die Fahrtaufzeichnung nutzt weiterhin die Änderung der gespeicherten
  Energie im eingestellten Intervall von 5, 10 oder 20 Sekunden.
- **Stromrichtung:** Die Apps lernen sie selbst. Laden im Stand mit mehr als 12 kW heißt „in den Akku“. Erzwingen lässt sie sich mit der Einstellung *Stromrichtung des Akkus*.
- **Bus-Ruhe:** Ist das Auto abgeschlossen und verlassen (Fahrzeugzustand ≤ 3), lesen die Apps nicht, damit es einschlafen kann.
  - Ausnahme 1: eine laufende Ladung.
  - Ausnahme 2: die ersten 10 Minuten nach dem Verlassen, falls erst danach eingesteckt wird.
- Die Apps starten mit dem Auto (`autostart`) und zeichnen auf, solange die Headunit an ist. Eine Ladung, die die Headunit verschläft, wird beim nächsten Start mit dem dann gültigen Ladestand abgeschlossen und als „unvollständig“ markiert.
- **Daten** bleiben im Datenordner der App auf der Headunit. Ins Internet geht nur, was *Ladekurve* mit eingeschaltetem „Live“ sendet: verschlüsselt an dein eigenes Relay (Abschnitt unten). *Ladekurve* legt ihr gelerntes Ladeprofil zusätzlich unter `/tmp/i4ev-charge-grid.json` ab; *Vorkonditionierung* liest es dort.

Die Ladekurve, mit der *Vorkonditionierung* und *Ladekurve* rechnen, ist eine typische veröffentlichte Kurve für den
83,9-kWh-Akku: bis 205 kW, 10→80 % in etwa 31 min bei warmem Akku. Die Temperaturabhängigkeit ist eine
Schätzung. Sobald *Ladekurve* echte Ladungen gesehen hat, ersetzen die gelernten Werte die Schätzung.

## Live auf iPhone und Apple Watch

Die *Ladekurve* kann die laufende Ladung ans iPhone und an die Apple Watch geben. Dort erscheinen eine App, eine
Live-Aktivität (Sperrbildschirm, Dynamic Island, Smart Stack der Uhr) und Komplikationen fürs Zifferblatt.

```
Headunit (Ladekurve) ──HTTPS, Ende-zu-Ende verschlüsselt──▶ dein Relay (Cloudflare, kostenlos) ◀── iPhone, Apple Watch
```

- **Was gesendet wird:**
  - beim Laden alle 15 Sekunden (Einstellung): Ladestand, Leistung, Zelltemperatur, Energie, Kosten und die
    **Prognose** für den Rest der Ladung, nach der gelernten Ladekurve;
  - wenn sie sich ändert: die Kurve mit Referenz und erwarteter Kurve;
  - ohne Ladung: alle 5 Minuten der Ladestand.
- **Verschlüsselung:**
  - AES-256-GCM mit einem Schlüssel, den die Headunit selbst erzeugt und nur als QR-Code auf ihrer Seite „iPhone“
    zeigt. Er steht nicht im Repository.
  - Das Relay sieht nur Chiffretext.
- **Internet im Auto:** nur über das Uplink des MGU Stores (LTE-Stick, Handy-Hotspot per WLAN, ein iPhone per USB
  oder das WLAN zu Hause). Die Ladekurve meldet dazu `mguInternet` an. Die Headunit löst Namen über die
  DNS-Server des Uplinks auf, weil ihr eigener Resolver das Internet nicht erreicht.
- **Grenze:** Mit abgeschlossenem Auto schläft die Headunit nach kurzer Zeit, auch beim Laden; das zeigt auch
  idrive7-apps' eDrive-App. Dann kommen keine neuen Werte. iPhone und Uhr rechnen mit der Prognose weiter und
  zeigen das als „Prognose“ an. Bist du im Auto oder ist es offen, ist es live.

Einrichten:

1. Relay einrichten: `relay/README.md` (Cloudflare-Konto, `npx wrangler deploy`, etwa 5 Minuten).
2. Dessen Adresse in `apps/i4ev_charge/app.json` unter `config.live.relay` eintragen, committen und pushen. Im
   Auto die Ladekurve im Store aktualisieren (Version 0.3.0 oder neuer).
3. Im Auto ein Uplink verbinden (Store → Settings → Wi-Fi, oder LTE-Stick bzw. Handy per USB). Der Store zeigt dann
   `Online`.
4. In der Ladekurve unter **Einstellungen → iPhone und Apple Watch** die Option **Live auf iPhone und Apple Watch** einschalten.
5. iPhone- und Watch-App bauen und installieren: `ios/README.md` (Xcode, XcodeGen; ein kostenloser Apple-Account
   genügt).
6. Auf der Seite **iPhone** der Ladekurve **QR-Code anzeigen** antippen und den Code mit der iPhone-Kamera scannen.
   Der Code enthält den Zugangsschlüssel. Er wird nach 60 Sekunden oder beim Verlassen der Seite ausgeblendet.
   Die Kopplung bleibt bestehen. **Neu koppeln** ersetzt den Schlüssel nach einer zweiten Bestätigung innerhalb
   von acht Sekunden. Zuvor gekoppelte Geräte benötigen dann den neuen Code.

Ohne Auto ausprobieren: `node tools/live_demo.js <Relay-Adresse> --fast 10` sendet eine simulierte Ladung mit
demselben Code wie die Headunit und zeigt den QR-Code im Terminal.

![Einrichtung der Live-Anzeige auf iPhone und Apple Watch](docs/screenshots/charge-phone.png)

## Bildschirme (Vorschau mit Demo-Daten)

Die Bilder zeigen die simulierte App-Fläche unter der Statusleiste von **iDrive 8** (2880 × 764 Pixel,
hier verkleinert). Im Auto bestimmt der Renderer die tatsächliche Fläche. Auf dem breiten Display
enthält die Ladungsliste zusätzlich die Zelltemperaturen. Auf iDrive 7 (1920 × 720) passt sich die
Aufteilung an den verfügbaren Platz an. Ohne Renderer zeichnen die Apps eine 1600 × 520 Pixel große PNG.

**Ladekurve**

![Ladekurve: laufende Ladung mit Kurve, Referenz und erwarteter Kurve](docs/screenshots/charge-now.png)
![Ladekurve: eine Ladung im Detail, Leistung und Zelltemperatur über Ladestand](docs/screenshots/charge-curve.png)
![Ladekurve: Liste der Ladungen mit Dauer, Energie, Leistung, Zeit und Kosten](docs/screenshots/charge-log.png)

**Vorkonditionierung**

![Vorkonditionierung: Zelltemperatur, Aufwärmrate, DC-Leistung jetzt und warm](docs/screenshots/precond-now.png)
![Vorkonditionierung: erwartete Ladekurve und Ankunft in 10, 20, 30 Minuten](docs/screenshots/precond-plan.png)
![Vorkonditionierung: Zell- und Außentemperatur der letzten 6 Stunden](docs/screenshots/precond-history.png)

**Rekuperation**

![Rekuperation: diese Fahrt, Leistung, zurückgewonnen, Anteil, Reichweite](docs/screenshots/regen-now.png)
![Liste der Bremsungen mit Tempo, Dauer und zurückgewonnener Energie](docs/screenshots/regen-events.png)
![Rekuperation: Rückgewinnung nach Bremsstärke, jede Bremsung als Punkt](docs/screenshots/regen-braking.png)
![Rekuperation: Liste der Fahrten](docs/screenshots/regen-drives.png)

**Effizienz-Coach**

![Live-Verbrauch und Durchschnitt der letzten 5 km im Effizienz-Coach](docs/screenshots/coach-now.png)
![Effizienz-Coach: Verbrauch nach Tempo](docs/screenshots/coach-speed.png)
![Effizienz-Coach: Verbrauch nach Außentemperatur, Fahrmodus und Klima](docs/screenshots/coach-conditions.png)
![Effizienz-Coach: Liste der Fahrten gegen den üblichen Verbrauch](docs/screenshots/coach-drives.png)

Die Oberfläche ist deutsch: Dezimalkomma, €, deutsche Wochentage. Die Fahrmodi heißen wie im Auto (Personal,
Sport, Efficient). Für die Umlaute bringen die Apps eigene Schriftatlanten mit (`i18n/fonts/de`): die des Kits,
um ÄÖÜäöüß ergänzt, mit `tools/bake_german.py` aus derselben Ubuntu-Schrift erzeugt. Alle übrigen Zeichen sind
pixelgleich, das Skript prüft das. Die Texte, die das Kit selbst zeichnet („Settings“, „Back“, „On/Off“ …),
übersetzt der Katalog `i18n/de.json`.

## Entwicklung

Voraussetzungen: Python 3, Node.js. Ein Auto ist dafür nicht nötig.

```sh
node test/run.js            # Logiktests (lib/), inkl. UDS-Weg gegen ein simuliertes Steuergerät und Live-Weg
node test/ui.js             # Vorschau bauen und Bedienung aller vier Apps auf iDrive 8 testen
MGU_RENDERD_SCREEN=1920x720 node test/ui.js --built  # denselben Build auf iDrive 7 prüfen
node tools/sim_charge.js    # die Ladekurve gegen ein simuliertes i4 (Zeit 20-fach): Auto "abgestellt", AC, DC
node relay/test/run.mjs     # Tests des Relays
tools/preview.sh            # baut alle Apps ohne SDK und speichert jede Seite als PNG in preview/<id>/
tools/screens.sh            # dasselbe auf dem ganzen Bildschirm: preview/id8/<id>/ (2880 × 960) und preview/id7/<id>/
DEMO=off tools/screens.sh   # Seiten ohne Fahrzeugverbindung und ohne Demodaten
tools/screens.sh --docs     # Bilder im README erneuern (benötigt ImageMagick mit convert)
node tools/live_demo.js <relay> --fast 10   # eine simulierte Ladung ans Relay, für iPhone und Watch
tools/check_node8.sh        # Syntax, die Node 8.16 auf der Headunit nicht kennt
node tools/make_icons.js    # die vier Kachel-Icons
```

| Pfad | Inhalt |
|---|---|
| `apps/<id>/` | `app.json` (Signale, Bildschirme, Einstellungen, `config.hv`), `main.js`, `icon.png` |
| `lib/` | gemeinsamer Code, beim Bau flach in jede App kopiert: Batterie lesen (`ev_hv`), Signale, Ladesitzungen, Fahrten, Bremsungen, Verbrauch, Lademodell, Demo; Live zum iPhone (`ev_live`: Uplink, DNS, HTTPS, Verschlüsselung; `ev_livedoc`: was gesendet wird; `ev_roots`: Stammzertifikate) |
| `relay/` | das Relay für Live (Cloudflare Worker), Tests und ein lokaler Testserver; siehe `relay/README.md` |
| `ios/` | die iPhone- und Watch-App „i4 Laden“ (SwiftUI, XcodeGen); siehe `ios/README.md` |
| `kit/` | MGU App Kit aus [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT) mit lokalen Anpassungen für Display, Diagramme und Einstellungen. Details in [kit/README.md](kit/README.md). |
| `i18n/` | Deutsch: Katalog für die Texte des Kits (`de.json`) und die Schriftatlanten mit Umlauten (`fonts/de/`) |
| `tools/build.py` | baut eine App als deutsches Paket: `lib/` hinein kopieren, dann der Bau des Kits mit den deutschen Atlanten und dem Katalog; `"internet": true` in `app.json` wird `mguInternet` im Paket. Der Store ruft das auf der Headunit auf (`mgu-repo.json`) |
| `tools/screen.js` | zeigt eine gebaute App auf dem ganzen Bildschirm des Autos wie der Renderer: Kopfzeile, Leiste, Seite; `--screen 2880x960` für iDrive 8 (`tools/screens.sh` ruft es für jede App auf) |
| `tools/bake_german.py` | erzeugt `i18n/fonts/de` neu (Pillow mit raqm, Ubuntu-Schrift: `apt-get install fonts-ubuntu`) |
| `mgu-repo.json` | Beschreibung für den Store: Apps in `apps/*`, Bau auf der Headunit |

Der Code läuft auf der Headunit mit Node 8.16. Darum gibt es kein `?.`, kein `??`, kein `Array.flat` und kein
rekursives `mkdir`.

## Lizenz

MIT (`LICENSE`). Drittanbieter-Teile: `THIRD_PARTY_NOTICES.md`.
