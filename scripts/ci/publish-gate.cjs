/**
 * electron-builder `afterSign` hook of the macOS release job, so that packaging can run next to the CI gate.
 *
 * Signing and notarizing need nothing from the tests, uploading does. electron-builder calls this once the app is signed
 * and notarized, before it makes the .dmg and .zip and therefore before anything can be uploaded. It returns only when
 * the gate job of this very run succeeded; anything else (failed, skipped, cancelled, no answer) throws and ends the build.
 *
 * Fails closed: the job gives electron-builder no upload token. This hook puts it in place after the gate, so if the
 * hook is ever skipped, publishing stops with "token is not set".
 */
const GATE_JOB = 'CI gate passed';
/** Creates the GitHub release; it goes first so that two jobs never try to create the same release at the same moment. */
const FIRST_PUBLISHER = 'win';

/**
 * @param {Array<{ name: string, status: string, conclusion: string | null }>} jobs
 * @returns {'publish' | 'wait'}
 */
function decide(jobs) {
  const broken = jobs.find((job) => job.name.startsWith('ci / ') && job.status === 'completed' && job.conclusion !== 'success' && job.conclusion !== 'skipped');
  if (broken) throw new Error(`CI gate: "${broken.name}" ended with "${broken.conclusion}". Nothing was uploaded.`);
  const gate = jobs.find((job) => job.name === GATE_JOB);
  if (!gate || gate.status !== 'completed') return 'wait';
  if (gate.conclusion !== 'success') throw new Error(`CI gate: "${GATE_JOB}" ended with "${gate.conclusion}". Nothing was uploaded.`);
  const first = jobs.find((job) => job.name === FIRST_PUBLISHER);
  return first && first.status === 'completed' ? 'publish' : 'wait';
}

async function waitForGate({ env = process.env, fetchJobs, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log, everyMs = 10_000, limitMs = 40 * 60_000 } = {}) {
  const token = env.CADENCE_RELEASE_TOKEN;
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: runId, GITHUB_API_URL: api = 'https://api.github.com' } = env;
  if (!token || !repo || !runId) throw new Error('CI gate: this hook only runs inside the Release workflow.');
  const load =
    fetchJobs ??
    (async () => {
      const res = await fetch(`${api}/repos/${repo}/actions/runs/${runId}/jobs?filter=latest&per_page=100`, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      return (await res.json()).jobs;
    });

  for (let waited = 0; waited <= limitMs; waited += everyMs) {
    let jobs = null;
    try {
      jobs = await load();
    } catch (error) {
      log(`CI gate: could not read the jobs of this run (${error.message}), asking again`);
    }
    if (jobs && decide(jobs) === 'publish') {
      log(`CI gate: green after waiting ${Math.round(waited / 1000)} s, publishing`);
      env.GH_TOKEN = token;
      return;
    }
    await sleep(everyMs);
  }
  throw new Error(`CI gate: no green gate within ${limitMs / 60_000} minutes. Nothing was uploaded.`);
}

module.exports = () => waitForGate();
module.exports.decide = decide;
module.exports.waitForGate = waitForGate;
