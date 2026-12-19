// Headless test for the challenge link code and the nickname rules.  Run: npm run test:challenge
//
// The link carries name + score + course seed with a checksum. Every casual edit must be rejected, and a
// link made for an older course version must be ignored.

import { COURSE_VERSION } from '../src/config';
import {
  DEFAULT_NAME, NAME_MAX, challengeLink, challengeText, cleanName, decodeArrived, decodeChallenge, displayName, encodeChallenge, isRude,
} from '../src/core/challenge';
import { Course } from '../src/sim/generator';

let failures = 0, checks = 0;
function check(name: string, ok: boolean, detail = ''): void {
  checks++;
  if (!ok) failures++;
  console.log(`  ${ok ? '✔' : '✖'} ${name}${detail ? `  (${detail})` : ''}`);
}

console.log('\nLink code');
{
  const cases = [
    { name: 'Sam', score: 3204, seed: 0x12345678 },
    { name: '', score: 0, seed: 0 },
    { name: 'A friend', score: 9217, seed: 0xffffffff },
    { name: 'Zoë 🚀', score: 123456, seed: 42 },
    { name: 'अर्जुन', score: 77, seed: 0x80000000 },
    { name: '👩‍👩‍👧‍👦🔥', score: 99999999, seed: 1 },
    { name: 'ABCDEFGHIJKL', score: 127, seed: 128 },
    { name: 'x', score: 128, seed: 16383 },
    { name: 'x', score: 16384, seed: 2097151 },
  ];
  let ok = true;
  const lens: number[] = [];
  for (const c of cases) {
    const code = encodeChallenge(c);
    lens.push(code.length);
    const back = decodeChallenge(code);
    if (!back || back.name !== c.name || back.score !== c.score || back.seed !== c.seed) {
      ok = false;
      console.log('    round trip failed:', JSON.stringify(c), '→', code, '→', JSON.stringify(back));
    }
    if (!/^[A-Za-z0-9_-]+$/.test(code)) ok = false;
  }
  check('name, score and seed survive the round trip (plain, empty, accents, emoji, other scripts, edge numbers)', ok);
  check('codes are short and URL-safe', Math.max(...lens) <= 110 && encodeChallenge({ name: 'Sam', score: 3204, seed: 0x12345678 }).length <= 20, `"Sam", 3,204 → ${encodeChallenge({ name: 'Sam', score: 3204, seed: 0x12345678 }).length} characters; longest ${Math.max(...lens)}`);

  // every single-character edit of a code must be rejected
  const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let edits = 0, accepted = 0;
  for (const c of cases.slice(0, 5)) {
    const code = encodeChallenge(c);
    for (let i = 0; i < code.length; i++) {
      for (const ch of ALPHA) {
        if (ch === code[i]) continue;
        edits++;
        if (decodeChallenge(code.slice(0, i) + ch + code.slice(i + 1))) accepted++;
      }
    }
    // dropped, doubled or added characters
    for (let i = 0; i <= code.length; i++) {
      edits += 2;
      if (i < code.length && decodeChallenge(code.slice(0, i) + code.slice(i + 1))) accepted++;
      if (decodeChallenge(code.slice(0, i) + 'A' + code.slice(i))) accepted++;
    }
  }
  check('a casual edit of the link is rejected', accepted <= edits / 100000, `${edits} one-character edits tried, ${accepted} got through (chance level is 1 in 16.7 million each)`);

  // changing the score by re-encoding without the right checksum is the same thing; garbage is ignored
  const junk = ['', 'x', 'hello', '????', 'AAAAAAAAAAAA', 'AQAAAAAAAAAAAAAA', '<script>alert(1)</script>', '%00%00', 'A'.repeat(500), null, undefined, 42, {}];
  check('garbage, empty and absurdly long codes are ignored', junk.every((j) => decodeChallenge(j as unknown) === null));

  // a link made for another course version
  const old = encodeChallenge({ name: 'Sam', score: 3204, seed: 7 }, COURSE_VERSION + 1);
  const older = encodeChallenge({ name: 'Sam', score: 3204, seed: 7 }, COURSE_VERSION - 1);
  check('a link made for a different course version is ignored (its checksum is fine, the course is not the same)', decodeChallenge(old) === null && decodeChallenge(older) === null && decodeChallenge(encodeChallenge({ name: 'Sam', score: 3204, seed: 7 })) !== null);

  // ---- what a message does to the end of a link is forgiven; a changed code is not
  {
    const same = (c: ReturnType<typeof decodeArrived>, name: string, score: number, seed: number): boolean => !!c && c.name === name && c.score === score && c.seed === seed;
    const code = encodeChallenge({ name: 'Sam', score: 3204, seed: 7 });
    const tails = ['.', ',', ' ', ')', '!', '?', ';', ':', '"', "'", ']', '>', '. ', '.)', ' lol', '\n', '\u00a0', '…'];
    const bad = tails.filter((t) => !same(decodeArrived(code + t), 'Sam', 3204, 7));
    check('punctuation or a space after the link (a full stop, a bracket, more words) does not lose the challenge', bad.length === 0 && same(decodeArrived('  ' + code), 'Sam', 3204, 7) && same(decodeArrived(code), 'Sam', 3204, 7), bad.map((t) => JSON.stringify(t)).join(' '));
    // codes that end in "-" or "_": some apps leave that last character out of the link
    let dash = 0, under = 0, lost = 0;
    for (let seed = 1; seed < 60000 && (dash < 40 || under < 40); seed++) {
      const c = encodeChallenge({ name: 'Bo', score: 100 + seed, seed });
      const last = c[c.length - 1];
      if (last !== '-' && last !== '_') continue;
      if (last === '-') dash++; else under++;
      if (!same(decodeArrived(c.slice(0, -1)), 'Bo', 100 + seed, seed) || !same(decodeArrived(c.slice(0, -1) + '.'), 'Bo', 100 + seed, seed)) lost++;
    }
    check('a link that lost its last "-" or "_" on the way still opens the same challenge', dash >= 40 && under >= 40 && lost === 0, `${dash} ending in "-", ${under} ending in "_", ${lost} lost`);
    // ...and that forgiveness opens no door: edits are still rejected, also with a tail behind them
    let through = 0, tried = 0;
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    for (let seed = 1; seed <= 60; seed++) {
      const c = encodeChallenge({ name: 'Zed', score: 5000 + seed * 37, seed: seed * 7919 });
      for (let i = 0; i < c.length; i++) {
        for (const ch of [alphabet[(alphabet.indexOf(c[i]) + 1) % 64], alphabet[(alphabet.indexOf(c[i]) + 17) % 64]]) {
          const edited = c.slice(0, i) + ch + c.slice(i + 1);
          tried += 2;
          if (decodeArrived(edited)) through++;
          if (decodeArrived(edited + '.')) through++;
        }
        tried += 2;
        if (decodeArrived(c.slice(0, i) + c.slice(i + 1))) through++; // one character removed from the middle
        const lastOnly = i === c.length - 2 && /[-_]$/.test(c); // (only its last "-" or "_" gone: the forgiven case)
        if (i < c.length - 1 && !lastOnly && decodeArrived(c.slice(0, i + 1))) through++; // cut short
      }
    }
    check('an edited or cut code is still rejected (the forgiveness is only for the very end)', through <= tried / 100000, `${tried} edits tried, ${through} got through`);
    check('junk stays junk', [null, undefined, 42, {}, '', ' ', '.', '...', '<b>', '%%%'].every((j) => decodeArrived(j as unknown) === null));
  }

  const link = challengeLink('https://example.test/game/', { name: 'Sam', score: 3204, seed: 7 });
  check('link = the game address + ?c=<code>', /^https:\/\/example\.test\/game\/\?c=[A-Za-z0-9_-]+$/.test(link), link);
  check('share text reads "<name> scored <score> in Run Away From Aryan. Can you beat it? <link>"', challengeText('Sam', '3,204', link) === `Sam scored 3,204 in Run Away From Aryan. Can you beat it? ${link}`);
}

console.log('\nSame seed, same course');
{
  const sig = (seed: number): string => {
    const c = new Course(seed);
    c.ensure(6000);
    return c.obs.map((o) => `${o.kind}:${o.d.toFixed(2)}:${o.lane}:${o.row}:${o.mask}`).join('|') + '#' + c.coins.length + '#' + c.picks.map((p) => `${p.type}:${p.d.toFixed(1)}`).join(',');
  };
  const seed = 0xdecade;
  const back = decodeChallenge(encodeChallenge({ name: 'Sam', score: 1, seed }))!;
  const a = sig(seed), b = sig(back.seed), other = sig(seed + 1);
  check('the seed in the link rebuilds the identical course (every obstacle, coin and power-up over 6 km)', a === b && a.length > 2000 && a !== other, `${a.split('|').length} obstacles compared`);
}

console.log('\nNicknames');
{
  const t: [string, string][] = [
    ['Sam', 'Sam'],
    ['  Sam   the  Great ', 'Sam the Grea'],
    ['<b>Sam</b>', 'bSamb'],
    ['<script>alert(1)</script>', 'scriptalert1'],
    ['"; DROP TABLE x;--', 'DROP TABLE x'],
    ['a&b=c?d#e/f\\g', 'abcdefg'],
    ['Zoë', 'Zoë'],
    ['José María', 'José María'],
    ['🔥🔥🔥', '🔥🔥🔥'],
    ['Sam 🚀', 'Sam 🚀'],
    ['line\nbreak\ttab', 'line break t'],
    ['', ''],
    ['   ', ''],
    ['!!!', ''],
    ['12345678901234567890', '123456789012'],
    ['\u202Eevil\u202C', 'evil'],
    ['a\u0000b', 'ab'],
  ];
  let ok = true;
  for (const [raw, want] of t) {
    const got = cleanName(raw);
    if (got !== want) { ok = false; console.log(`    cleanName(${JSON.stringify(raw)}) = ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`); }
  }
  check('only letters, numbers, spaces and emoji are kept (tags, quotes, symbols and control characters are dropped)', ok);
  const long = cleanName('👩‍👩‍👧‍👦'.repeat(30));
  const count = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(long)].length;
  check(`at most ${NAME_MAX} characters, an emoji counting as one`, cleanName('abcdefghijklmnop').length === NAME_MAX && count <= NAME_MAX && count >= 1, `family emoji x30 → ${count} kept`);
  check('cleaning twice changes nothing', t.every(([raw]) => cleanName(cleanName(raw)) === cleanName(raw)));
  check('not a string → empty', cleanName(null) === '' && cleanName(undefined) === '' && cleanName(12) === '' && cleanName({}) === '');

  const rot13 = (s: string): string => s.replace(/[a-z]/gi, (c) => String.fromCharCode(((c.toLowerCase().charCodeAt(0) - 97 + 13) % 26) + 97));
  const rude = ['shpx', 'SHPX lbh', 'fu1g', 'o1gpu', 'shhhpx', 's h p x', 'nff', 'ovt nff', 'qvpx'].map(rot13);
  const fine = ['Sam', 'Cassandra', 'Assad', 'Dickens', 'Scunthorpe', 'grape', 'Aryan', 'peacock', 'Hassan', 'Kumar', 'Bass', 'class', 'Essex', 'Nigeria', 'cockpit', 'SpicyTaco', 'Hancock', 'Swanky', 'cucumber', 'trapeze'];
  check('basic swear filter catches the obvious ones (also with digits for letters, or stretched)', rude.every(isRude), rude.filter((r) => !isRude(r)).map(rot13).join(','));
  check('...and leaves ordinary names alone', fine.every((f) => !isRude(f)), fine.filter(isRude).join(','));
  check(`a rude or empty name is shown as "${DEFAULT_NAME}"`, displayName(rude[0]) === DEFAULT_NAME && displayName('') === DEFAULT_NAME && displayName('!!!') === DEFAULT_NAME && displayName('Sam') === 'Sam');
  const viaLink = decodeChallenge(encodeChallenge({ name: rude[0], score: 5, seed: 5 }));
  check('a rude name never travels in a link', !!viaLink && viaLink.name === '' && viaLink.score === 5);
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures > 0) {
  console.error(`${failures} FAILURE(S)`);
  process.exit(1);
}
