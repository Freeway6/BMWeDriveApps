# i4 EV Apps für den MGU Store

[English](README.md) · [Veröffentlichung und Fahrzeugtest](docs/STORE.md) · [Problem melden](https://github.com/Freeway6/BMWeDriveApps/issues)

Vier unabhängige Apps für den **BMW i4 (G26) mit iDrive 8** und den [MGU Store](https://github.com/robertnisipeanu/mgu-store).
Alle vier Apps gibt es auf Deutsch und Englisch. Der Store prüft, ob iDrive 8 vorhanden ist. Die verfügbaren Batteriesignale hängen vom Fahrzeug und seinem Softwarestand ab.

| Symbol | App | Was sie zeigt | Version |
| :---: | --- | --- | --- |
| <img src="apps/i4ev_charge/icon.png" width="56" alt=""> | **Charge Curve** | Zeichnet AC- und DC-Ladungen auf. Vergleicht Ladekurven und zeigt Ladestand, Leistung, Zelltemperatur, Energie, geschätzte Kosten und Zeit pro 10 % an. | 0.6.2 |
| <img src="apps/i4ev_coach/icon.png" width="56" alt=""> | **Efficiency Coach** | Zeigt Live-Verbrauch, Durchschnitt und geschätzte Reichweite. Vergleicht Fahrten nach Tempo, Außentemperatur, Fahrmodus und Klima. | 0.5.2 |
| <img src="apps/i4ev_precond/icon.png" width="56" alt=""> | **Preconditioning** | Zeigt Zelltemperatur und Aufwärmrate. Schätzt DC-Ladeleistung und Zeit bis 80 % für den aktuellen Zeitpunkt und bei Ankunft in 10, 20 oder 30 Minuten. | 0.5.2 |
| <img src="apps/i4ev_regen/icon.png" width="56" alt=""> | **Regeneration** | Zeigt zurückgewonnene Energie, ihren Anteil am Verbrauch und den Reichweitengewinn. Vergleicht die Rekuperation nach Bremsstärke. | 0.5.2 |

> Unabhängiges Projekt ohne Verbindung zu BMW. Bitte die Apps nur im Stand oder als Beifahrer bedienen.
> Die Apps lesen Fahrzeugwerte. Schätzungen dienen der Orientierung. Maßgeblich sind die Anzeigen und Hinweise des Fahrzeugs.

## Installation über den MGU Store

1. Im geparkten Auto mit stabiler Stromversorgung den bereits installierten [MGU Store](https://github.com/robertnisipeanu/mgu-store#requirements) öffnen.
2. Unter **Sources → Add source** die Quelle `Freeway6/BMWeDriveApps` eingeben. Unter **Branch** den Zweig `main` wählen. Für einen laufenden Test den zugehörigen Zweig über **Find branch** auswählen.
3. Die Versionen mit der Tabelle oben vergleichen. Die gewünschten Apps einzeln auswählen und **Install** antippen. Der Store baut die Apps im Fahrzeug mit dem SDK einer bereits vorhandenen Original-App.
4. Die Installation im Stand über **Settings → Restart head unit** abschließen. Aktualisierungen stehen unter **Installed** bereit. Bis zum Update kann der Store noch das bisherige Symbol anzeigen.

Das Repository lässt sich als eigene Quelle hinzufügen. Über die Aufnahme in die Liste der vorinstallierten Quellen entscheidet das Store-Team gesondert.

## Sprache auswählen

In jeder App unter **Einstellungen → Sprache / Language** eine der drei Optionen wählen. Auf Englisch heißt der Menüpunkt **Settings → Language / Sprache**.

- **Automatisch (iDrive)** übernimmt Deutsch bei deutscher Displaysprache. Für andere Sprachen oder ein fehlendes Sprachsignal ist Englisch voreingestellt.
- **Deutsch** und **English** wechseln die Sprache sofort und bleiben für diese App gespeichert. Messwerte, Aufzeichnungen, Einheiten und Farbschema bleiben erhalten.
- Die App-Namen bleiben im Store, in der iDrive-App-Liste und in der Kopfzeile auf Englisch. Die Beschreibungen im Store folgen der Store-Sprache.

## Bedienung im i4

Im Vollbild mit Touch-Unterstützung öffnet ein Tipp auf die obere Leiste die gewünschte Seite.
Unter **Jetzt** stehen die wichtigsten Werte links, Verlauf oder Vergleich rechts. Der weiße Punkt
im Bogen zeigt den Messwert. Der Strich markiert je nach App das Ladeziel, die
Temperaturgrenze oder den Nullpunkt.

| Aufgabe | So geht es |
|---|---|
| Eine Ladung vergleichen | In **Charge Curve** unter **Ladungen** auf eine Zeile tippen. Unter **Kurve** mit **Neuere** und **Ältere** wechseln oder **Als Referenz** wählen. **Referenz lösen** schaltet zurück zum automatischen Vergleich. |
| Den Ladestopp planen | In **Preconditioning** unter **Planen** die erwartete Leistung und Dauer bei Ankunft prüfen. Ladeziel und Schnelllader stehen unter **Einstellungen**. Die App schaltet die Heizung nicht ein. |
| Bremsungen ansehen | In **Regeneration** auf **Alle anzeigen** tippen. **Bremsstärke** vergleicht den geschätzten Anteil der Bremsenergie, der in den Akku zurückfloss. |
| Live-Verbrauch ablesen | In **Efficiency Coach** zeigt der Bogen unter **Jetzt** den Momentanverbrauch. Bei Rekuperation wird der Wert negativ und der Bogen grün. Unter 5 km/h oder bei fehlendem Tempo erscheint die Akkuleistung in kW. |
| Verbrauch vergleichen | Neben dem Bogen den Schnitt über 2, 5 oder 10 km wählen. Aus diesem Schnitt schätzt der Coach die Reichweite. Nach Fahrtende zeigt **Jetzt** die letzte Fahrt und bis zu vier frühere Fahrten. |
| Ältere Werte finden | In einer Liste nach oben wischen oder **Ältere** antippen. Der Zähler zeigt den sichtbaren Abschnitt. Auch die Diagnoseseite lässt sich durchblättern. |

Wenn der Store-Renderer die Controller-Eingaben weiterreicht, wechselt Drehen den Fokus und
Drücken bestätigt die Auswahl. Ohne Touch-Unterstützung bleiben die HMI-Tasten für Seitenwechsel,
Einstellungen und die jeweils verfügbaren Aktionen erhalten.

Unter **Einstellungen → Anzeige und Einheiten** stehen Farbschema und Einheiten. Neue Installationen
starten mit **eDrive Blau**. Eine gespeicherte Farbauswahl bleibt erhalten. **DEMO-DATEN** kennzeichnet
simulierte Werte. Wer ausschließlich Fahrzeugdaten sehen möchte, wählt unter **Diagnose und Demo →
Demodaten** die Option **Nie**. Ein Doppelstrich steht für einen fehlenden oder nicht berechenbaren Wert.

## Stand und Messwerte

Ein i4-Fahrer hat [alle vier Apps mit den neuen Symbolen und englischen Namen](https://github.com/Freeway6/BMWeDriveApps/tree/29a4dd88c334a30c1a31db47d6755a27f722106f) auf iDrive 8 getestet.
Die [Testübersicht](docs/STORE.md#checks-before-distribution) beschreibt die lokalen Prüfungen der aktuellen Pakete und die nächsten Tests im Fahrzeug.

Die Kennungen für das Batteriesteuergerät (SME, `0x07`) stammen unter anderem aus den
[OBDb-Mitschnitten zum BMW i4](https://github.com/OBDb/BMW-i4).
Für den Stromwert `E561` verwendet OBDb beim i4 und iX die letzten zwei Bytes (16 Bit, höchstens 327 A)
und beim iX3 einen 32-Bit-Wert. Die Apps unterstützen beide Varianten.

**Welchen Ladestand zeigt Charge Curve?** Unter **Jetzt** berechnet die App den nutzbaren Anteil aus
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

Preconditioning verwendet für die Ankunftsprognose dieselbe Berechnung. Ein BMS-Ersatzwert ist in der Kopfzeile gekennzeichnet.
Bei sichtbarer App wird der Ladestand ungefähr alle 30 Sekunden gelesen. Nach 45 Sekunden ohne gültigen Wert entfällt die Ankunftsprognose.
**Aktualisieren** fordert eine neue Messung an.

## Fahrzeugdaten und Datenschutz

- Die Apps lesen Fahrzeugsignale und Diagnosedaten über UDS `0x22 ReadDataByIdentifier`. Sie steuern weder die Heizung noch den Ladevorgang.
- Die Messwerte, Einstellungen, Verläufe und Protokolle bleiben auf der Headunit. *Charge Curve* legt das gelernte Ladeprofil zusätzlich unter `/tmp/i4ev-charge-grid.json` ab. *Preconditioning* liest es dort.
- Alle vier Store-Apps kommen ohne Internetzugang, Benutzerkonto oder Smartphone aus. Charge Curve bietet seit Version 0.6.0 keine Kopplung mit dem iPhone oder der Apple Watch mehr an. Der Live-Verbrauch in Efficiency Coach bleibt direkt im Auto sichtbar.
- Das **QR-Protokoll** dient dem freiwilligen manuellen Export lokaler Diagnoselogs. Vor dem Teilen die Inhalte prüfen. Der MGU Store hat eigene Einstellungen für Downloads und Nutzungsberichte.

## Wie die Apps lesen

| Steuergerät | Messwert | Kennung oder Ersatzkennung |
| --- | --- | --- |
| Batterie `0x07` | Gespeicherte Energie und nutzbare Kapazität | `E5C7` |
| Batterie `0x07` | BMS-Ladestand | `E5CE`, `DDBC` |
| Batterie `0x07` | Spannung | `E54D`, `DD68`, `DDB4` |
| Batterie `0x07` | Strom | `E561`, `DD69` |
| Batterie `0x07` | Zelltemperaturen | `DDC0` |
| Batterie `0x07` | Zellspannungen | `E553`, `DDBF` |
| Kombiinstrument `0x60` | Kilometerstand | `D10D` |
| Ladeeinheit `0x14` | DC-Stecker | `DEF7` |

- **Fahrzeugsignale** über SOME/IP umfassen Tempo, Außentemperatur, Fahrzeugzustand, Fahrmodus, Klima, Batterietemperatur und optional die Displaysprache.
- **Live-Verbrauch in Efficiency Coach** ergibt sich aus der Akkuleistung in kW mal 100 geteilt durch das Tempo in km/h.
  Auf **Jetzt** fragt der Coach den Akkustrom etwa jede Sekunde ab und verwendet die Spannung für rund drei Sekunden.
  Fehlen aktuelle Messwerte für die Leistung, erscheint „Keine Messung“. Ohne aktuelle Restenergie entfällt die
  Reichweitenschätzung. Bei der Einheit mi/kWh zeigt der Coach bei null oder negativer Leistung den Wert in kW.
  Die Fahrtaufzeichnung nutzt weiterhin die Änderung der gespeicherten
  Energie im eingestellten Intervall von 5, 10 oder 20 Sekunden.
- Die Apps lernen die **Stromrichtung** selbst. Laden im Stand mit mehr als 12 kW heißt „in den Akku“. Erzwingen lässt sie sich mit der Einstellung *Stromrichtung des Akkus*.
- Für die **Busruhe** pausieren die Hintergrundabfragen nach dem Abstellen und Verlassen des Fahrzeugs (Fahrzeugzustand ≤ 3).
  Charge Curve liest während einer laufenden Ladung, bei sichtbarer App und in den ersten zehn Minuten nach dem Verlassen weiter.
- Die Apps starten mit dem Auto (`autostart`) und zeichnen auf, solange die Headunit an ist. Eine Ladung, die die Headunit verschläft, wird beim nächsten Start mit dem dann gültigen Ladestand abgeschlossen und als „unvollständig“ markiert.

Preconditioning und Charge Curve rechnen mit einer typischen Ladekurve für den 83,9-kWh-Akku des i4.
Bei warmem Akku erreicht das Modell bis zu 205 kW und schätzt für 10 bis 80 % etwa 31 Minuten.
Die Temperaturabhängigkeit ist eine Schätzung. Charge Curve verfeinert sie mit eigenen Messungen des Fahrzeugs.

## Bildschirme (Vorschau mit Demo-Daten)

Die Bilder zeigen die simulierte App-Fläche unter der Statusleiste von **iDrive 8** (2880 × 764 Pixel,
hier verkleinert). Im Auto bestimmt der Renderer die tatsächliche Fläche. Auf dem breiten Display
enthält die Ladungsliste zusätzlich die Zelltemperaturen. Ohne Renderer zeichnen die Apps eine 1600 × 520 Pixel große PNG.

**Charge Curve**

![Charge Curve – laufende Ladung mit Kurve, Referenz und erwarteter Kurve](docs/screenshots/charge-now.png)
![Charge Curve – eine Ladung im Detail, Leistung und Zelltemperatur über Ladestand](docs/screenshots/charge-curve.png)
![Charge Curve – Liste der Ladungen mit Dauer, Energie, Leistung, Zeit und Kosten](docs/screenshots/charge-log.png)

**Preconditioning**

![Preconditioning – Zelltemperatur, Aufwärmrate, DC-Leistung jetzt und warm](docs/screenshots/precond-now.png)
![Preconditioning – erwartete Ladekurve und Ankunft in 10, 20, 30 Minuten](docs/screenshots/precond-plan.png)
![Preconditioning – Zell- und Außentemperatur der letzten 6 Stunden](docs/screenshots/precond-history.png)

**Regeneration**

![Regeneration – diese Fahrt, Leistung, zurückgewonnen, Anteil, Reichweite](docs/screenshots/regen-now.png)
![Regeneration – Liste der Bremsungen mit Tempo, Dauer und zurückgewonnener Energie](docs/screenshots/regen-events.png)
![Regeneration – Rückgewinnung nach Bremsstärke, jede Bremsung als Punkt](docs/screenshots/regen-braking.png)
![Regeneration – Liste der Fahrten](docs/screenshots/regen-drives.png)

**Efficiency Coach**

![Live-Verbrauch und Durchschnitt der letzten 5 km in Efficiency Coach](docs/screenshots/coach-now.png)
![Efficiency Coach – Verbrauch nach Tempo](docs/screenshots/coach-speed.png)
![Efficiency Coach – Verbrauch nach Außentemperatur, Fahrmodus und Klima](docs/screenshots/coach-conditions.png)
![Efficiency Coach – Liste der Fahrten gegen den üblichen Verbrauch](docs/screenshots/coach-drives.png)

## Entwicklung

Für die lokalen Tests genügen Python 3.12 und eine aktuelle Node.js-Version. Der Code im Auto läuft mit Node 8.16.

```sh
python3 test/store.py
node test/run.js
node test/ui.js
MGU_RENDERD_SCREEN=1920x720 node test/ui.js --built
tools/check_node8.sh
node tools/sim_charge.js
LANGUAGE_UI=de tools/screens.sh
LANGUAGE_UI=en DEMO=off tools/preview.sh
```

`tools/screens.sh` zeigt die iDrive-8-Ansicht und prüft das gemeinsame Kit zusätzlich bei schmalerer Testauflösung.
Die App-Pakete enthalten nur die Oberfläche für iDrive 8. `tools/preview.sh` erzeugt die Softwaredarstellung. Die Bilder liegen in
`preview/<Sprache>/<on|off>/`. Für die Galerien mit ImageMagick `LANGUAGE_UI=de tools/screens.sh --docs` oder
`LANGUAGE_UI=en tools/screens.sh --docs` aufrufen.

| Pfad | Inhalt |
| --- | --- |
| `apps/<id>/` | App-Beschreibung, Einstellungen und Signale in `app.json`, Einstieg in `main.js` und Kachel-Icon |
| `lib/` | Batterie und Fahrzeugsignale, Lademodell, Fahrten, Verbrauch, Prognosen und Anzeige |
| `kit/` | [MGU App Kit mit lokalen Änderungen](kit/README.md) |
| `i18n/` | Deutsche Übersetzungen für englische Ausgangstexte und Schriftatlanten für Umlaute und ß. `tools/bake_german.py` erzeugt die Atlanten. |
| `tools/make_icons.js` | `node tools/make_icons.js` erzeugt mit dem mitgelieferten Kit alle vier Symbole als PNG mit 140 × 140 Pixeln. |
| `tools/build.py` | Baut beide Sprachen in ein Paket und übernimmt nur die ausgewählten Module. `python3 tools/build.py --preview-only` erzeugt die Vorschau ohne SDK. |
| `mgu-repo.json` | Beschreibung der vier Apps und ihrer Build-Dateien für den Store |
| `ios/` und `relay/` | Separate Entwicklungsprojekte für die frühere Kopplung, außerhalb der Store-Pakete |

[MIT-Lizenz](LICENSE) · [Hinweise zu Drittanbietern](THIRD_PARTY_NOTICES.md)
