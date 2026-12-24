'use strict';
/**
 * Generate the launcher and Store art with the kit alone: node tools/make_icons.js
 * Keep the upper right clear for the Store's installed/update badge.
 */
const fs = require('fs');
const path = require('path');
const { Canvas, mix, ramp, RAD } = require('../kit/runtime/canvas');

const white = '#f6fbff';
const size = 140;

// The Store rounds each image by 24% of its width. Carry that silhouette over
// to the iDrive launcher, which draws the PNG on its own background.
function tile(light, colour) {
    const c = new Canvas(size, size);
    c.card(1, 1, 138, 138, 34, [[0, light], [0.4, mix(colour, '#263953', 0.6)], [1, colour]]);
    c.card(3, 3, 134, 134, 32, [
        [0, mix('#243851', colour, 0.37)], [0.52, '#0c1929'], [1, mix('#051222', colour, 0.2)],
    ]);
    return c;
}

// Shade a whole glyph in one pass so separate strokes share the same light.
function tint(c, y0, y1, top, bottom, draw) {
    const mask = new Canvas(size, size);
    draw(mask);
    for (let y = 0; y < size; y++) {
        const colour = ramp([top, bottom], (y - y0) / (y1 - y0)).slice(0, 3);
        for (let i = y * size * 4; i < (y + 1) * size * 4; i += 4) {
            if (mask.d[i + 3]) mask.d.set(colour, i);
        }
    }
    c.blit(mask, 0, 0);
}

function save(name, c) {
    const file = path.join('apps', 'i4ev_' + name, 'icon.png');
    fs.writeFileSync(path.join(__dirname, '..', file), c.png(9));
    console.log(file);
}

// Charge Curve: the fast climb and taper of a DC session, with a lightning bolt.
function charge() {
    const c = tile('#72eaff', '#137bff');
    const line = [[23, 99], [30, 62], [33, 52], [37, 47], [42, 46], [47, 48],
        [51, 54], [59, 72], [65, 81], [72, 87], [82, 92], [96, 96], [115, 98]];
    c.fill(line.concat([[115, 113], [23, 113]]), '#148bff44');
    c.stroke(line, 15, '#1ea3ff2a');
    tint(c, 40, 106, '#8efbff', '#1d9cff', (m) => m.stroke(line, 10, white));
    c.line(23, 114, 115, 114, 5, '#218bfe');
    c.fill([[78, 23], [96, 23], [85, 42], [106, 42], [73, 73], [80, 53], [62, 53]], white);
    c.triangle([[80, 53], [106, 42], [73, 73]], '#bcf0ff');
    save('charge', c);
}

// Efficiency Coach: a tapered needle and a segmented efficiency dial.
function coach() {
    const c = tile('#ddc6ff', '#8a5cff');
    c.arc(70, 78, 40, 51, -124, 9, white, { round: true, ramp: ['#c5caff', white, white] });
    for (let i = 0; i < 3; i++) {
        c.arc(70, 78, 40, 51, 24 + 36 * i, 51 + 36 * i, ['#dfc6ff', '#bf93ff', '#9962ff'][i]);
    }
    for (const a of [-90, -45, 0, 90]) {
        const dx = Math.sin(a * RAD), dy = -Math.cos(a * RAD);
        c.line(70 + 27 * dx, 78 + 27 * dy, 70 + 32 * dx, 78 + 32 * dy, 5, '#d6dfff');
    }
    c.triangle([[62, 72], [78, 84], [91, 50]], white);
    c.circle(70, 78, 12, white);
    c.circle(70, 78, 5, '#834aff');
    c.line(54, 108, 86, 108, 7, '#c099ff');
    save('coach', c);
}

// Preconditioning: three rising heat waves inside a battery.
function precond() {
    const c = tile('#ffd191', '#ff6b25');
    c.strokeRoundRect(17, 36, 96, 68, 14, 8.5, white);
    c.roundRect(118, 56, 8, 28, 4, white);
    tint(c, 48, 92, '#ffec85', '#ff6b15', (m) => {
        for (const x of [43, 65, 87]) {
            const wave = [];
            for (let i = 0; i <= 32; i++) wave.push([x - 3.8 * Math.sin(i * Math.PI / 16), 54 + i]);
            c.stroke(wave, 14, '#ff78222a');
            m.stroke(wave, 8.5, white);
        }
    });
    save('precond', c);
}

// Regeneration: energy flowing back into the cells.
function regen() {
    const c = tile('#84ffe1', '#00b988');
    c.arc(70, 74, 40, 51, 0, 298, '#78ffcf', { round: true, ramp: ['#78ffcf', '#27e6a8', '#099778'] });
    c.stroke([[63, 16], [47, 28.5], [63, 41]], 10, '#78ffcf');
    c.line(50, 28.5, 71, 28.5, 11, '#78ffcf');
    c.strokeRoundRect(40, 55, 53, 38, 8, 6.5, white);
    c.roundRect(97, 66, 6, 16, 3, white);
    c.roundRect(51, 66, 10, 16, 2, '#4df7bc');
    c.roundRect(65, 66, 10, 16, 2, '#4df7bc');
    save('regen', c);
}

charge();
coach();
precond();
regen();
