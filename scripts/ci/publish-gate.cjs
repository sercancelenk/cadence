/**
 * Keeps the macOS release job, which packages next to the CI gate, from publishing before that gate is green.
 *
 * Signing and notarizing need nothing from the tests, publishing does. scripts/ci/release.mjs calls this right before it makes
 * the release. It returns only when the gate job of this very run succeeded; anything else (failed, skipped, cancelled, no
 * answer) throws and ends the job.
 *
 * Fails closed: `gh` gets no token from the workflow. This puts it in place after the gate, so if the wait is ever skipped,
 * publishing stops for want of one.
 */
const GATE_JOB = 'CI gate passed';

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
  return 'publish';
}

async function waitForGate({ env = process.env, fetchJobs, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log, everyMs = 10_000, limitMs = 40 * 60_000 } = {}) {
  const token = env.CADENCE_RELEASE_TOKEN;
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: runId, GITHUB_API_URL: api = 'https://api.github.com' } = env;
  if (!token || !repo || !runId) throw new Error('CI gate: this only runs inside the Release workflow.');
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

module.exports = { decide, waitForGate };
