'use strict';

const https = require('https');

const DEFAULT_REPO = 'mattcleeds/mc-star-citizen-telemetry';
const DEFAULT_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

function parseSemver(raw) {
  const cleaned = String(raw || '').trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
    raw: `${Number.parseInt(match[1], 10)}.${Number.parseInt(match[2], 10)}.${Number.parseInt(match[3], 10)}`
  };
}

/**
 * Returns >0 if a > b, <0 if a < b, 0 if equal (or unparseable).
 */
function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  return pa.patch - pb.patch;
}

function fetchLatestReleaseFromGitHub(repo, userAgent, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'api.github.com',
      path: `/repos/${repo}/releases/latest`,
      method: 'GET',
      timeout: timeoutMs,
      headers: {
        'User-Agent': userAgent || 'SC-Telemetry-MFD-Bridge',
        'Accept': 'application/vnd.github+json'
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode === 404) {
          resolve({ notFound: true, release: null });
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`GitHub API HTTP ${res.statusCode}`));
          return;
        }
        try {
          resolve({ notFound: false, release: JSON.parse(text) });
        } catch (err) {
          reject(new Error('Invalid JSON from GitHub Releases API'));
        }
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error('Timed out checking GitHub Releases'));
    });
    req.on('error', reject);
    req.end();
  });
}

function evaluateRelease(currentVersion, release, repo) {
  const releasesPageUrl = `https://github.com/${repo}/releases`;
  if (!release) {
    return {
      status: 'no_releases',
      currentVersion,
      latestVersion: null,
      updateAvailable: false,
      releaseUrl: releasesPageUrl,
      installerUrl: null,
      apkUrl: null,
      releaseName: '',
      releaseNotes: '',
      publishedAt: '',
      checkedAt: new Date().toISOString(),
      error: null
    };
  }

  const tag = String(release.tag_name || release.name || '').trim();
  const parsedLatest = parseSemver(tag);
  const latestVersion = parsedLatest ? parsedLatest.raw : tag.replace(/^v/i, '');
  const updateAvailable = Boolean(parsedLatest && compareSemver(latestVersion, currentVersion) > 0);

  const assets = Array.isArray(release.assets) ? release.assets : [];
  const installerAsset = assets.find((a) => /\.exe$/i.test(String(a.name || '')));
  const apkAsset = assets.find((a) => /\.apk$/i.test(String(a.name || '')));

  return {
    status: updateAvailable ? 'update_available' : 'up_to_date',
    currentVersion,
    latestVersion,
    updateAvailable,
    releaseUrl: release.html_url || releasesPageUrl,
    installerUrl: installerAsset ? installerAsset.browser_download_url : null,
    installerName: installerAsset ? installerAsset.name : null,
    apkUrl: apkAsset ? apkAsset.browser_download_url : null,
    apkName: apkAsset ? apkAsset.name : null,
    releaseName: release.name || tag || `v${latestVersion}`,
    releaseNotes: String(release.body || '').slice(0, 1200),
    publishedAt: release.published_at || '',
    checkedAt: new Date().toISOString(),
    error: null
  };
}

function createUpdateChecker(options = {}) {
  const repo = options.repo || process.env.SC_MFD_GITHUB_REPO || DEFAULT_REPO;
  const currentVersion = options.currentVersion || '1.0.0';
  const cacheTtlMs = options.cacheTtlMs !== undefined ? options.cacheTtlMs : DEFAULT_CACHE_TTL_MS;
  const fetcher = options.fetcher || fetchLatestReleaseFromGitHub;

  let cachedResult = null;
  let cachedAtMs = 0;
  let inFlight = null;

  async function check(force = false) {
    const now = Date.now();
    if (!force && cachedResult && (now - cachedAtMs) < cacheTtlMs) {
      return cachedResult;
    }
    if (inFlight) return inFlight;

    inFlight = (async () => {
      try {
        const res = await fetcher(repo, `SC-Telemetry-MFD-Bridge/${currentVersion}`);
        const evaluated = evaluateRelease(currentVersion, res && !res.notFound ? res.release : null, repo);
        cachedResult = evaluated;
        cachedAtMs = Date.now();
        return evaluated;
      } catch (err) {
        const fallback = {
          status: 'error',
          currentVersion,
          latestVersion: null,
          updateAvailable: false,
          releaseUrl: `https://github.com/${repo}/releases`,
          installerUrl: null,
          apkUrl: null,
          releaseName: '',
          releaseNotes: '',
          publishedAt: '',
          checkedAt: new Date().toISOString(),
          error: err.message || 'Could not reach GitHub'
        };
        cachedResult = fallback;
        cachedAtMs = Date.now();
        return fallback;
      } finally {
        inFlight = null;
      }
    })();

    return inFlight;
  }

  function getCached() {
    return cachedResult;
  }

  return { check, getCached };
}

module.exports = {
  DEFAULT_REPO,
  parseSemver,
  compareSemver,
  evaluateRelease,
  createUpdateChecker
};
