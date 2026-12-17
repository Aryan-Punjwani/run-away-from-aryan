// One command to ship an update:   npm run deploy            (or: npm run deploy -- "what changed")
//
//   1. type-checks and builds locally, so a broken game never goes out
//   2. commits whatever changed
//   3. pushes to GitHub, where the Pages workflow publishes it
//   4. waits until the new version is really being served, then prints the link
//
// It always pushes as the account that owns the repository, whichever account `gh` has active.

import { spawnSync } from 'node:child_process';

const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', shell: false, ...opts });
  return { code: r.status ?? 1, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
};
const must = (cmd, args, opts) => {
  const r = sh(cmd, args, opts);
  if (r.code !== 0) fail(`${cmd} ${args.join(' ')}\n${r.err || r.out}`);
  return r.out;
};
function fail(msg) {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
}
const step = (msg) => console.log(`\n▸ ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- which repository is this?
const remote = must('git', ['remote', 'get-url', 'origin']);
const m = remote.match(/github\.com[:/]([^/]+)\/(.+?)(?:\.git)?$/);
if (!m) fail(`The "origin" remote is not a GitHub repository: ${remote}`);
const [, owner, repo] = m;
const live = `https://${owner.toLowerCase()}.github.io/${repo}/`;

// ---- a token for the owner's account (never printed)
let token = sh('gh', ['auth', 'token', '--user', owner]).out;
if (!token) {
  const active = sh('gh', ['api', 'user', '--jq', '.login']).out;
  if (active.toLowerCase() === owner.toLowerCase()) token = sh('gh', ['auth', 'token']).out;
}
if (!token) fail(`GitHub CLI is not logged in as ${owner}.\n  Run:  gh auth login   (GitHub.com → HTTPS → browser) and sign in as ${owner}, then try again.`);
const ghEnv = { ...process.env, GH_TOKEN: token };

// ---- 1. build
step('Checking and building');
const build = spawnSync('npm run build', { stdio: 'inherit', shell: true });
if (build.status !== 0) fail('The build failed. Nothing was published.');

// ---- 2. commit
must('git', ['add', '-A']);
const staged = must('git', ['diff', '--cached', '--name-only']).split('\n').filter(Boolean);
// Privacy guard: footage and photos never go up. The one allowed photo is the face cutout.
const ALLOWED = /^(assets\/aryan-face\.png|public\/[\w.-]+\.(png|svg)|scripts\/og-plate\.webp)$/;
const MEDIA = /\.(png|jpe?g|gif|webp|avif|heic|bmp|tiff?|mp4|mov|m4v|webm|mkv|avi)$/i;
const blocked = staged.filter((f) => MEDIA.test(f) && !ALLOWED.test(f));
if (blocked.length) {
  must('git', ['reset', '-q']);
  fail(`These media files are not allowed in the repository:\n  ${blocked.join('\n  ')}\nMove them out of the project folder (or add them to .gitignore) and run again.`);
}
if (staged.length) {
  const msg = process.argv.slice(2).join(' ').trim() || 'Update game';
  must('git', ['commit', '-q', '-m', msg]);
  console.log(`  committed ${staged.length} file${staged.length === 1 ? '' : 's'}: ${msg}`);
} else {
  console.log('  nothing new to commit');
}
const sha = must('git', ['rev-parse', 'HEAD']);

// ---- 3. push (token goes in through the environment, not the command line)
step(`Pushing to github.com/${owner}/${repo}`);
const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
const push = sh('git', ['push', 'origin', 'HEAD:main'], {
  env: {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'credential.helper',
    GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_1: `AUTHORIZATION: basic ${basic}`,
  },
});
if (push.code !== 0) fail(`Push failed:\n${push.err.replaceAll(token, '***').replaceAll(basic, '***')}`);
console.log('  pushed');

// ---- 4. wait for the workflow, then for the live site
step('Waiting for GitHub to build and publish (about a minute)');
let runId = '';
for (let i = 0; i < 40 && !runId; i++) {
  const r = sh('gh', ['run', 'list', '--repo', `${owner}/${repo}`, '--commit', sha, '--json', 'databaseId', '--jq', '.[0].databaseId'], { env: ghEnv });
  runId = r.out;
  if (!runId) await sleep(3000);
}
if (runId) {
  const watch = spawnSync('gh', ['run', 'watch', runId, '--repo', `${owner}/${repo}`, '--exit-status', '--interval', '5'], { stdio: ['ignore', 'ignore', 'inherit'], env: ghEnv });
  if (watch.status !== 0) fail(`The publish workflow failed. See: https://github.com/${owner}/${repo}/actions/runs/${runId}`);
} else {
  console.log('  (no workflow run found for this commit: nothing changed, or Actions is still starting)');
}

const want = sha.slice(0, 7);
let ok = false;
for (let i = 0; i < 60 && !ok; i++) {
  try {
    const html = await (await fetch(`${live}?t=${Date.now()}`, { cache: 'no-store' })).text();
    ok = html.includes(`name="jf-build" content="${want}"`);
  } catch { /* not up yet */ }
  if (!ok) await sleep(4000);
}
console.log(ok ? `\n✔ Live: ${live}\n` : `\n✔ Published. It can take another minute to show up: ${live}\n`);
