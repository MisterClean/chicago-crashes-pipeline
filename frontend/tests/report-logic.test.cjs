const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file) {
  const source = fs.readFileSync(path.join(__dirname, '../lib', file), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
  const context = { exports: {}, Intl, Date, Math, URLSearchParams };
  vm.runInNewContext(outputText, context);
  return context.exports;
}
const plain = (value) => JSON.parse(JSON.stringify(value));
const compare = load('compare.ts');
const periods = load('periods.ts');
const area = load('area.ts');
const format = load('format.ts');

test('only changes larger than chance are called clear', () => {
  assert.equal(compare.compareCounts(2, 0).clear, false);
  assert.equal(compare.compareCounts(9, 0).clear, false, 'under ten combined is never clear');
  assert.equal(compare.compareCounts(60, 50).clear, false);
  assert.deepEqual(plain(compare.compareCounts(80, 50)), { direction: 'up', clear: true, percent: 60 });
  assert.equal(compare.compareCounts(50, 80).direction, 'down');
  assert.deepEqual(plain(compare.compareCounts(0, 0)), { direction: 'same', clear: false, percent: null });
});

test('baselines reaching into incomplete years are dropped', () => {
  assert.equal(compare.usableBaseline({ start_date: '2016-12-20' }), null);
  assert.ok(compare.usableBaseline({ start_date: '2017-09-01' }));
});

test('ranks share ties and class breaks start at the smallest value', () => {
  assert.deepEqual(plain(compare.rankOf(5, [9, 5, 5, 1])), { rank: 2, tied: true });
  assert.deepEqual([1, 2, 3, 11, 12, 13, 21, 112].map(compare.ordinal), ['1st', '2nd', '3rd', '11th', '12th', '13th', '21st', '112th']);
  assert.deepEqual(plain(compare.classBreaks([0, 3, 1, 1])), [1, 3]);
  const breaks = compare.classBreaks(Array.from({ length: 500 }, (_, i) => i + 1));
  assert.equal(breaks[0], 1);
  assert.deepEqual(plain(breaks), [...breaks].sort((a, b) => a - b));
  const ramp = ['a', 'b', 'c', 'd', 'e', 'f'];
  assert.equal(compare.rampFor([1, 2, 5], ramp).at(-1), 'f');
});

test('presets end on the last full day and steps keep their length', () => {
  const week = periods.presetPeriod('7d', '2026-12-19');
  assert.deepEqual(plain(week), { preset: '7d', start: '2026-12-13', end: '2026-12-19' });
  assert.equal(periods.presetPeriod('1yr', '2026-12-19').start, '2025-12-20');
  assert.equal(periods.presetPeriod('1yr', '2024-02-29').start, '2023-03-01');
  assert.equal(periods.presetPeriod('ytd', '2026-12-19').start, '2026-01-01');
  assert.deepEqual(plain(periods.stepPeriod(week, -1, '2026-12-19')), { preset: null, start: '2026-12-06', end: '2026-12-12' });
  assert.equal(periods.stepPeriod(week, 1, '2026-12-19'), null);
  assert.equal(periods.stepPeriod({ preset: 'all', start: '', end: '' }, -1, '2026-12-19'), null);
});

test('areas survive a round trip through a link and bad links are ignored', () => {
  const areas = [
    { kind: 'place', type: 'layer:3', id: '204' },
    { kind: 'radius', center: [-87.65, 41.9], feet: 800 },
    { kind: 'polygon', ring: [[-87.6, 41.8], [-87.5, 41.8], [-87.5, 41.9]] },
  ];
  for (const value of areas) assert.deepEqual(plain(area.areaFromParams(new URLSearchParams(area.areaParams(value)))), value);
  assert.equal(area.areaFromParams(new URLSearchParams('lng=abc&lat=41')), null);
  assert.equal(area.areaFromParams(new URLSearchParams('polygon=1,2;3,4')), null);
  assert.equal(area.areaFromParams(new URLSearchParams('lng=-87&lat=41&radius=999999')).feet, area.MAX_RADIUS);
});

test('police street names read like street names', () => {
  assert.equal(format.streetName('E 79TH ST'), '79th St');
  assert.equal(format.blockName('N ASHLAND AVE', '1234'), '1200 N Ashland Ave');
  assert.equal(format.blockName('N ASHLAND AVE', '45'), '1–99 N Ashland Ave');
  assert.equal(format.blockName('N ASHLAND AVE', null), 'N Ashland Ave');
  assert.equal(format.blockName('W OHARE ST', '10000'), 'O’Hare Airport');
  const at = (street, crashes, block = 100) => ({ street, crashes, block });
  assert.equal(format.spotName([at('S STONY ISLAND AVE', 9), at('E 79TH ST', 5)]), 'Stony Island & 79th');
  assert.equal(format.spotName([at('S WESTERN AVE', 9, 3900), at('S WESTERN BLVD', 5), at('W PERSHING RD', 4)]), 'Western & Pershing');
  assert.equal(format.spotName([at('N LAKE SHORE DR SB', 9, 1000), at('N LAKE SHORE DR NB', 8)]), '1000 N Lake Shore Dr SB block');
  const spot = (latitude) => ({ streets: [at('N LARAMIE AVE', 3, 400)], longitude: -87.75, latitude });
  assert.deepEqual(plain(format.spotNames([spot(41.88), spot(41.89)])), ['400 N Laramie Ave block, south end', '400 N Laramie Ave block, north end']);
});

test('dates never shift and money stays short', () => {
  assert.equal(format.dayRange('2026-12-13', '2026-12-19'), 'Dec 13 – Dec 19, 2026');
  assert.equal(format.dayRange('2025-12-20', '2026-12-19'), 'Dec 20, 2025 – Dec 19, 2026');
  assert.equal(format.shortMoney(11_258_495), '$11.3M');
  assert.equal(format.shortMoney(950), '$950');
  assert.equal(format.percent(1, 1000), '<1%');
});
