# Publishing the i4 apps in the MGU Store

Checked on 25 December 2026 against [mgu-store at 23fb7c2](https://github.com/robertnisipeanu/mgu-store/tree/23fb7c28fb5717b02326ab0ed5beb3bf633917ff).
These apps target the **BMW i4 (G26) with iDrive 8** in the independent community MGU Store.

## Distribution

**An owner can add a public repository directly.** In [Sources → Add source](https://github.com/robertnisipeanu/mgu-store#sources), enter `Freeway6/BMWeDriveApps`.
Select **Branch → main** for the public version. To test a pending change, choose its branch using **Find branch** and check the app versions before installing.
On iDrive 8, finish pending installs and removals with **Settings → Restart head unit** while parked. See the [Store prerequisites](https://github.com/robertnisipeanu/mgu-store#requirements) if the Store itself is missing.

**Default visibility requires a separate decision.** The Store maintainers [review repositories individually](https://github.com/robertnisipeanu/mgu-store/issues/293#issuecomment-6885163938).
They look for useful apps, user demand, ongoing maintenance, safety and evidence of repository adoption or a track record as a developer.
Make the source [available for review](https://github.com/robertnisipeanu/mgu-store/issues/220#issuecomment-6741321049).
[System Monitor](https://github.com/robertnisipeanu/mgu-store/issues/324#issuecomment-6975754723) is an example of a source included through an updater release.
No acceptance or default listing is implied by a successful build. English is supplied here for accessibility and review. The publishing guide allows localised metadata and does not specify an English-only admission rule.

## Package requirements

The Store supports release assets, a catalog and a [repository tree](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md#3-repo-tree).
This repository uses the third layout. A release upload, separate `catalog.json`, signing key or second app ID per language is unnecessary for this channel.

| App ID | Name in all languages | Version |
| --- | --- | --- |
| [`i4ev_charge`](../apps/i4ev_charge/app.json) | Charge Curve | 0.6.2 |
| [`i4ev_coach`](../apps/i4ev_coach/app.json) | Efficiency Coach | 0.5.2 |
| [`i4ev_precond`](../apps/i4ev_precond/app.json) | Preconditioning | 0.5.2 |
| [`i4ev_regen`](../apps/i4ev_regen/app.json) | Regeneration | 0.5.2 |

- [`mgu-repo.json`](../mgu-repo.json) uses schema 1 and discovers `apps/*/app.json`. Each app has a stable prefixed ID, a three-part version and descriptions in English and German. Keep the English name identical in `title`, `texts.de.title` and the main screen. Use separate translation keys for measurements such as energy recovery.
- [`tools/make_icons.js`](../tools/make_icons.js) generates the 140 × 140 PNGs under 128 KiB. Each package includes the same icon that the source lists. The [Store shows the installed icon](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md#3-repo-tree) until the app is updated or removed. All four apps are removable.
- Each `app.json` declares `"mguHmi": ["ID8"]`. The build uses this list for the package metadata, native UI descriptions and resource groups. The [Store](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md#rules-for-every-layout) can list an incompatible app but blocks installation. This check identifies the head unit generation. Vehicle model and battery signals can still vary.
- [`tools/build.py`](../tools/build.py) stages only the selected app and shared dependencies. The Store substitutes the ID in the arguments and `dist/{id}@{version}.tgz`. A collision with an app from another source can therefore use a suffix such as `2`.
- The [build environment](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md#build-scripts) uses Python 3.12 and Node 8.16.2, an unprivileged user, a 200 MB limit and a ten-minute timeout. These builds request no network access. The updater derives `mgu-python >= 1.0.2` and `mgu-deploy >= 0.3.2` from the Python and SDK settings.
- The head unit supplies the local `oap-sdk` from a stock app. Keep donor files, `dist/` and locally built packages out of source control and public releases. See the [rules for all layouts](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md#rules-for-every-layout).
- The apps add no root tools, daemons, install hooks or uplink permission. Their optional display language subscriptions use the two [HMI contexts used by the Store](https://github.com/robertnisipeanu/mgu-store/blob/23fb7c28fb5717b02326ab0ed5beb3bf633917ff/apps/robertn_store/src/store.js). Manual selection works if neither context is available.
- On the branch channel, changing an app or a shared build input can make an update available even at the same version. Use a new version for each user-facing release. Keep experimental changes off the public branch until reviewed.

## Data and upgrades

| Data | Location or use |
| --- | --- |
| Preferences, display language, selected units | Per-app `settings.json` on the head unit. Existing preferences are preserved. |
| Charging and trip records | Local `charges.json`, `coach.json` and `regen.json`, including timestamps, energy, vehicle readings and derived statistics. Charging records can include the odometer reading. |
| Battery temperature | Local `precond.json` with a rolling history. |
| Learned charge curve | Local `/tmp/i4ev-charge-grid.json` shared by Charge Curve and Preconditioning. |
| Diagnostic information | The in-app diagnostics page and local Kit logs. **QR log** displays the log for manual export. Treat it as potentially sensitive. |

The apps use read-only vehicle measurements, including UDS service `0x22`. They start with the head unit and do not control vehicle systems.
Recording depends on the head unit being awake. Any driver-facing estimate can be affected by signal loss, temperature, driving style or charging conditions.

Charge Curve 0.6.0 removes companion pairing, its QR page, network sender, endpoints and Internet permission. A previous phone or watch stops receiving updates once this version runs.
The upgrade leaves any earlier pairing material or remote records untouched. The separate `ios/`, `relay/` and legacy demo modules are excluded from the Store builds.
The Store's own [usage reporting](https://github.com/robertnisipeanu/mgu-store#usage-statistics) and network settings are independent of these apps.

## Checks before distribution

Run the [local checks](../README.md#development) on a clean checkout. [`test/store.py`](../test/store.py) builds from the declared file list and inspects all four archives, then repeats the build for alternate IDs.
Its temporary SDK stand-in contains no proprietary code. The resulting packages are discarded and cannot run in a vehicle.

The [MGU updater 0.8.97](https://github.com/robertnisipeanu/mgu-store/tree/23fb7c28fb5717b02326ab0ed5beb3bf633917ff/native/mgu-updater/go) recognised all four apps, their bilingual metadata and icons in a local test. Its compatibility check accepted iDrive 8 and rejected iDrive 7. The package reader recognised all eight original and alternate IDs with `ID8` as the sole target.
The iDrive 8 simulator covered the full-screen renderer at 2880 × 960, the software renderer, demo and missing-data states, language changes and saved preferences.

The owner tested [the four apps with their English names and updated icons](https://github.com/Freeway6/BMWeDriveApps/tree/29a4dd88c334a30c1a31db47d6755a27f722106f) in a BMW i4 with iDrive 8. The package versions above have been checked locally. Use the checklist below to record an in-car test of each new build.

## In-car checklist

Record the branch, commit, app versions, iDrive generation, firmware and Store version. Work with the vehicle parked and on stable power. Let a passenger observe moving measurements or review recorded trips after parking.

- [ ] Add the source and verify four tiles, expected versions, descriptions and iDrive 8 compatibility. Install or update, restart iDrive 8 and reopen each app. Compare the icons with the [app list](../README.md) and check that all four names stay in English on a German display.
- [ ] Upgrade an older installation. Check history, units, charge prices, reference sessions and theme. Check startup without a previous settings file on a test unit.
- [ ] Verify **Automatic (iDrive)** on German and English displays. Change language in an app, restart it and check persistence. Switch back to automatic. Check native screens and the controller as well as touch.
- [ ] In Charge Curve, compare **Now** with the instrument cluster and **Diagnostics**. Check AC, DC, the target forecast, interrupted charging and standby. Confirm there is no companion tab or pairing setting.
- [ ] In Preconditioning, compare charge level with Charge Curve, verify temperature readings, arrival estimates and the effect of **Refresh**.
- [ ] Review a drive in Efficiency Coach and Regeneration. Check live power at rest, consumption, speed bands, braking events, estimates and history.
- [ ] Check each app with demo data disabled, the Internet uplink off and the optional renderer disabled where available. Confirm that missing measurements are clearly marked. Check sleep and resume.
- [ ] Verify update and removal on a test installation with disposable data. Keep a record of any firmware-specific gaps and redact identifying information before sharing logs.

## Requesting a default listing

Once the tested revision is available on `main`, open an [upstream issue](https://github.com/robertnisipeanu/mgu-store/issues/new) if a default listing is desired. Include actual hardware results and links to user feedback or development history. The following text is a draft.

**Default source request for Freeway6/BMWeDriveApps (BMW i4, iDrive 8)**

> Hi Robert and team,
>
> Would you consider adding [Freeway6/BMWeDriveApps](https://github.com/Freeway6/BMWeDriveApps) as a removable default source (`Freeway6/BMWeDriveApps:branch`, currently `main`)? I designed all four apps specifically for the **fully electric BMW i4 (G26) with iDrive 8**.
>
> The default sources include eDrive, which lists support for EVs such as the iX3. I couldn't find a default app with documented in-car tests on the i4 for comparing charging curves or estimating DC charging power on arrival.
>
> - **Charge Curve** compares AC and DC charging curves and estimates time to target.
> - **Efficiency Coach** shows live consumption and compares trips.
> - **Preconditioning** estimates DC charging power on arrival based on battery temperature. It cannot turn on heating.
> - **Regeneration** shows energy recovered per braking event and trip.
>
> I [tested all four apps](https://github.com/Freeway6/BMWeDriveApps/tree/29a4dd88c334a30c1a31db47d6755a27f722106f) on my i4 with iDrive 8. Each can be installed separately and supports English and German. In local tests, mgu-updater 0.8.97 found all four apps and icons.
>
> The apps start with the head unit, read vehicle data without sending control commands and keep records locally. The Store builds them with the car's SDK. They need no internet access, accounts or phone pairing and include no root tools or install hooks.
>
> [Manifest](https://github.com/Freeway6/BMWeDriveApps/blob/main/mgu-repo.json) · [Screenshots](https://github.com/Freeway6/BMWeDriveApps#charge-curve) · [Development history](https://github.com/Freeway6/BMWeDriveApps/commits/main/)
>
> Thanks for considering the project!
