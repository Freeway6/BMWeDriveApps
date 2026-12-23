'use strict';
/** Bilingual UI for the four head-unit apps. The Store and the launcher select
 * their own static texts. Here the owner can override iDrive for this app.
 * Keep measurement values, saved keys and diagnostic identifiers out of the catalogue.
 */
// The standalone model tools run without a staged kit. Load it only for display.
let kit;
function display() {
    if (!kit) kit = require('./kit/i18n');
    return kit;
}
const getLanguage = () => display().getLanguage();

// Translate a complete message before substituting its runtime values.
function tr(message, ...values) {
    const text = display().t(message);
    return values.length ? text.replace(/\{(\d+)\}/g, (match, i) => String(values[i])) : text;
}

const contexts = [
    ['de.bmw.infotainment.hmi.hmicontext.HMIContext', 'HMI_CID'],
    ['de.bmw.infotainment.hmi.hmicontext2.HMIContext2', '1'],
];

function languageOf(value) {
    if (typeof value !== 'string' || !value) return null;
    return /^(DEUTSCH|GERMAN|de([-_][a-z]{2})?)$/i.test(value) ? 'de' : 'en';
}

function followLanguage(ctx) {
    const { resources } = require('./kit/locale.json');
    const { setLanguage } = display();
    const { ui, settings, signals, log } = ctx;
    const order = ui.id8 ? contexts.slice().reverse() : contexts;
    const seen = [];
    let watching = false;
    function apply() {
        const pref = settings.get('language');
        const lang = pref === 'de' || pref === 'en' ? pref : seen[0] || seen[1] || 'en';
        const first = !settings.language;
        settings.language = lang;
        if (!setLanguage(lang) && !first) return;
        // The native iDrive 7 drop-down labels are StringIds. Update only those
        // static cells that differ between the two languages. Dynamic cells belong to Ui.
        if (resources && ui.comp) {
            const component = ui.comp('BTN_SETTINGS');
            if (component && component.getStringBundle) {
                Promise.resolve().then(() => component.getStringBundle().setStrings(resources[lang]))
                    .catch((e) => log.warn('display language: ' + e));
            }
        }
        if (ctx.refreshSettings) ctx.refreshSettings().catch((e) => log.warn('settings language: ' + e));
    }

    // Same read-only HMI contexts as mgu-store. A missing interface is optional.
    // Wait for neither the signal nor the network before drawing the first frame.
    async function watch(index) {
        const pair = order[index];
        try {
            await signals.watch(pair[0], pair[1], {
                currentDisplayLanguage(value) {
                    const lang = languageOf(value);
                    if (lang) { seen[index] = lang; apply(); }
                },
            }, log);
        } catch (e) { log.warn('display language: ' + e); }
        // A provider can be available but have no getter on this firmware. The
        // preferred context wins as soon as it reports a value, even if late.
        if (index === 0 && !seen[0]) await watch(1);
    }
    function select() {
        apply();
        if (settings.get('language') === 'auto' && !watching && signals && signals.watch) {
            watching = true;
            watch(0);
        }
    }
    settings.onChange((key) => { if (key === 'language') select(); });
    select();
}

module.exports = { tr, getLanguage, followLanguage };
