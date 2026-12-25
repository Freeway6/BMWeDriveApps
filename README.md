# i4 EV Apps for the MGU Store

[Deutsch](README.de.md) · [Store publishing and vehicle tests](docs/STORE.md) · [Report a problem](https://github.com/Freeway6/BMWeDriveApps/issues)

Four independent apps for the **BMW i4 (G26) with iDrive 8**, available through the community [MGU Store](https://github.com/robertnisipeanu/mgu-store).
Each app supports English and German. The Store checks for iDrive 8. The available battery signals depend on the vehicle and its firmware.

| Icon | App | What you can do | Version |
| :---: | --- | --- | --- |
| <img src="apps/i4ev_charge/icon.png" width="56" alt=""> | [Charge Curve](#charge-curve) | Watch charging power, compare AC and DC sessions and estimate time to target and cost in euros. | 0.6.2 |
| <img src="apps/i4ev_coach/icon.png" width="56" alt=""> | [Efficiency Coach](#efficiency-coach) | Check live consumption, rolling averages and range. Compare trips by speed, outside temperature, drive mode and climate control. | 0.5.2 |
| <img src="apps/i4ev_precond/icon.png" width="56" alt=""> | [Preconditioning](#preconditioning) | See how battery temperature affects DC charging now and on arrival. The app cannot start heating. | 0.5.2 |
| <img src="apps/i4ev_regen/icon.png" width="56" alt=""> | [Regeneration](#regeneration) | Review energy recovered per trip and braking event, braking intensity and estimated range gained. | 0.5.2 |

> This is an independent community project, unaffiliated with BMW. Use the controls while parked or as a passenger.
> The apps read vehicle data. All estimates are advisory. Follow the vehicle's instruments and instructions.

## Install from GitHub

1. Start with a compatible head unit running the [MGU Store](https://github.com/robertnisipeanu/mgu-store#requirements). Park the car and keep it powered during installation.
2. Open **Sources → Add source**, enter `Freeway6/BMWeDriveApps` and choose **Branch → main**. For a build under review, select its branch instead. Use **Find branch** to locate it.
3. Check the versions in the table above. Open **Store**, pick any of the four apps and select **Install**. The Store builds each app locally with the SDK from a stock app on the car.
4. Finish pending installs with **Settings → Restart head unit** while parked. Updates appear under **Installed**.

The repository works as an added source. Inclusion among the Store's default sources is a separate maintainer decision.
An i4 owner tested [all four apps with the new icons and English names](https://github.com/Freeway6/BMWeDriveApps/tree/29a4dd88c334a30c1a31db47d6755a27f722106f) on iDrive 8.
The [test notes](docs/STORE.md#checks-before-distribution) cover the current packages. The Store can show an installed app's old icon until you update it.

## Choose a language

Go to **Settings → Language / Sprache** in any app. In German, use **Einstellungen → Sprache / Language**.

- **Automatic (iDrive)** follows the display language. German selects German. Other languages and a missing language signal fall back to English.
- **English** and **Deutsch** apply immediately and remain saved for that app. Switching languages keeps recordings, units, theme and other settings.
- App names stay in English in the Store, the iDrive app list and the app header. Store descriptions follow the Store language.

Set distance, temperature and colours in **Display and units**. **DEMO DATA** marks simulated readings.
Choose **Diagnostics and demo → Demo data → Never** to show vehicle data only. Two dashes indicate an unavailable value.
The optional **Diagnostics** page shows signal replies and the time of the last reading. The screenshots below use simulated data on the iDrive 8 display.

## Charge Curve

**Now** shows usable charge and the projected curve. Select a row under **Sessions** to inspect power and cell temperature.
Use **Set as reference** to pin a session and **Unpin reference** to return to automatic comparison.
Set AC and DC prices separately or disable cost estimates. The estimate includes assumed charging losses.

![Current charging session with a measured curve, reference and forecast](docs/screenshots/en/charge-now.png)

[Compare two sessions](docs/screenshots/en/charge-curve.png) · [Session history](docs/screenshots/en/charge-log.png)

The app divides stored energy by usable capacity from the same battery reply (`E5C7`). For example, 56.49 kWh out of 80.70 kWh gives 70.0%.
The battery management system (BMS) can report a different number, such as 73%. **BMS charge level** identifies that fallback.
A curve based on usable charge pauses its forecast on a fallback. Missing or expired readings clear the displayed percentage.
**Diagnostics → Charge level now** lets you compare the sources.

## Efficiency Coach

The dial shows live consumption. Regeneration is green and can produce negative kWh/100 km.
Below 5 km/h or when speed is missing, it shows battery power in kW. Choose a 2, 5 or 10 km window for the average and range estimate.
After parking, open **Trips** to compare earlier drives. Miles use mi/kWh and require positive consumption.

![Live consumption beside the rolling average and estimated range](docs/screenshots/en/coach-now.png)

[Speed bands](docs/screenshots/en/coach-speed.png) · [Conditions](docs/screenshots/en/coach-conditions.png) · [Trips](docs/screenshots/en/coach-drives.png)

## Preconditioning

Compare the coldest cell with your readiness threshold. **Plan** estimates the charge level, power and time to target for arrival in 10, 20 or 30 minutes.
While driving, the estimate assumes a drop of 0.4 percentage points per minute. When parked it assumes a constant charge level.
The monitor uses the same usable percentage and marked BMS fallback as Charge Curve. Use the vehicle's navigation and controls for preheating.

![Battery temperature and estimated charging time now and when warm](docs/screenshots/en/precond-now.png)

[Arrival forecast](docs/screenshots/en/precond-plan.png) · [Temperature history](docs/screenshots/en/precond-history.png)

## Regeneration

**Braking events** shows how much energy returned to the battery during each slowdown.
**Braking force** groups the events by deceleration. Set the vehicle weight including people and luggage for the kinetic energy estimate.

![Energy recovered on a drive and the latest braking events](docs/screenshots/en/regen-now.png)

[Events](docs/screenshots/en/regen-events.png) · [Braking intensity](docs/screenshots/en/regen-braking.png) · [Trips](docs/screenshots/en/regen-drives.png)

## Data and privacy

- The apps start with the head unit. They read vehicle signals and use UDS `0x22 ReadDataByIdentifier` for measurements. They issue no vehicle control commands.
- Settings, session and trip histories, temperature readings and diagnostic logs stay on the head unit. Charge Curve shares a learned charging profile locally with Preconditioning via `/tmp/i4ev-charge-grid.json`.
- All four Store packages run without internet access, accounts or phone pairing. Charge Curve 0.6.0 removes the former iPhone and Apple Watch connection. The on-screen **QR log** is an optional manual export for troubleshooting. Review logs before sharing them.
- [MGU Store](https://github.com/robertnisipeanu/mgu-store) manages its own downloads and reporting preferences separately. See [data handling and upgrade notes](docs/STORE.md#data-and-upgrades) before testing.

## Development

Use Python 3.12 and a current Node.js locally. App code also runs on the head unit's Node 8.16.
The preview and packaging checks use no BMW software.
Run `node tools/make_icons.js` to regenerate the four 140 × 140 PNGs using the bundled kit.

```sh
python3 test/store.py
node test/run.js
node test/ui.js
MGU_RENDERD_SCREEN=1920x720 node test/ui.js --built
tools/check_node8.sh
node tools/sim_charge.js
LANGUAGE_UI=en tools/screens.sh
LANGUAGE_UI=de DEMO=off tools/preview.sh
```

`tools/screens.sh` renders the iDrive 8 display and checks the shared kit at a narrower test size. Only the iDrive 8 layout ships in the apps.
`tools/preview.sh` checks the software renderer. Output is in `preview/<language>/<on|off>/`.
Use `LANGUAGE_UI=en tools/screens.sh --docs` or `LANGUAGE_UI=de tools/screens.sh --docs` with ImageMagick to refresh the galleries.

[MIT licence](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Kit changes](kit/README.md)
