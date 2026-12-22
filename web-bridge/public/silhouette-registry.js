(function (global) {
  'use strict';

  const MANUFACTURER_PREFIXES = [
    'musashi industrial & starflight concern',
    'roberts space industries',
    'consolidated outland',
    'crusader industries',
    'drake interplanetary',
    'kruger intergalactic',
    'tumbril land systems',
    'argo astronautics',
    'greycat industrial',
    'gatac manufacture',
    'origin jumpworks',
    'anvil aerospace',
    'aegis dynamics',
    'aegis', 'anvil', 'aopoa', 'argo', 'banu', 'crusader', 'drake',
    'esperia', 'gatac', 'greycat', 'kruger', 'mirai', 'misc', 'origin',
    'rsi', 'tumbril', 'vanduul', 'xian', "xi'an",
    'aegs', 'anvl', 'apoa', 'cnou', 'crus', 'drak', 'espr',
    'gama', 'grin', 'krig', 'mrai', 'orig', 'tmbl', 'vncl'
  ];

  const GENERIC_TOKENS = new Set([
    'mk', 'i', 'ii', 'iii', 'iv', 'v',
    'ship', 'rover', 'bike', 'tank', 'vehicle', 'craft',
    'edition', 'best', 'in', 'show', 'bis', 'executive', 'special',
    'standard', 'base', 'black', 'white', 'red', 'blue', 'green',
    'gold', 'silver', 'carbon', 'pirate', 'emerald', 'heartseeker',
    'wildfire', 'valiant', 'renegade', 'yellowjacket', 'medivac',
    'super', 'heavy', 'light', 'medium', 'cargo', 'dropship'
  ]);

  function normalize(raw) {
    let s = String(raw || '').trim().toLowerCase();
    if (!s) return '';
    s = s
      .replace(/[_/'-]/g, ' ')
      .replace(/\bmk\s*2\b/g, 'mk ii')
      .replace(/\bmkii\b/g, 'mk ii')
      .replace(/\bmk\s*1\b/g, 'mk i')
      .replace(/\bmki\b/g, 'mk i')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    for (const prefix of MANUFACTURER_PREFIXES) {
      const p = prefix.replace(/'/g, ' ').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
      if (s === p) break;
      if (s.startsWith(p + ' ')) {
        s = s.slice(p.length + 1).trim();
        break;
      }
    }
    return s;
  }

  function tokenize(norm) {
    return new Set(norm.split(' ').filter(Boolean));
  }

  function buildIndexEntries(indexJson) {
    const rawList = Array.isArray(indexJson)
      ? indexJson
      : (indexJson && Array.isArray(indexJson.entries)
        ? indexJson.entries
        : (indexJson && Array.isArray(indexJson.ships) ? indexJson.ships : []));
    return rawList.map((item) => {
      const norm = normalize(item.name);
      return {
        name: item.name,
        key: item.key,
        normalized: norm,
        tokens: tokenize(norm)
      };
    });
  }

  function findBestKey(entries, vehicleName, vehicleClassName) {
    if (!entries || entries.length === 0) return null;

    const normName = normalize(vehicleName);
    const normClass = normalize(vehicleClassName);
    const queries = [normName, normClass].filter(Boolean);
    if (queries.length === 0) return null;

    // 1. Exact normalized match
    for (const q of queries) {
      const exact = entries.find((e) => e.normalized === q);
      if (exact) return exact.key;
    }

    // 2. Compact alphanumeric match
    for (const q of queries) {
      const compactQ = q.replace(/\s+/g, '');
      const exactCompact = entries.find((e) => e.normalized.replace(/\s+/g, '') === compactQ);
      if (exactCompact) return exactCompact.key;
    }

    // 3. Best token-overlap match requiring at least one specific chassis token
    const combinedTokens = new Set();
    for (const q of queries) {
      for (const tok of tokenize(q)) combinedTokens.add(tok);
    }
    const querySpecific = new Set([...combinedTokens].filter((t) => !GENERIC_TOKENS.has(t)));
    if (querySpecific.size === 0) return null;

    let bestKey = null;
    let bestScore = 0;

    for (const entry of entries) {
      const entrySpecific = new Set([...entry.tokens].filter((t) => !GENERIC_TOKENS.has(t)));
      if (entrySpecific.size === 0) continue;

      const sharedSpecific = [...querySpecific].filter((t) => entrySpecific.has(t));
      if (sharedSpecific.length === 0) continue;
      if (!sharedSpecific.some((t) => t.length >= 2)) continue;

      const sharedAll = [...combinedTokens].filter((t) => entry.tokens.has(t));
      const specificCoverage = sharedSpecific.length / entrySpecific.size;
      const queryCoverage = sharedSpecific.length / querySpecific.size;
      const allBonus = sharedAll.length * 0.15;

      let mkPenalty = 0;
      if ((combinedTokens.has('ii') && entry.tokens.has('i') && !entry.tokens.has('ii')) ||
          (combinedTokens.has('i') && !combinedTokens.has('ii') && entry.tokens.has('ii'))) {
        mkPenalty = -0.35;
      }

      const score = (specificCoverage * 2.0) + (queryCoverage * 1.5) + allBonus + mkPenalty - (entry.tokens.size * 0.02);
      if (score > bestScore && score >= 1.2) {
        bestScore = score;
        bestKey = entry.key;
      }
    }

    return bestKey;
  }

  class WebSilhouetteRegistry {
    constructor() {
      this.entries = [];
      this.imagesMap = null;
      this.imgCache = new Map();
      this.readyPromise = null;
      this.onLoadedCallbacks = [];
    }

    init() {
      if (this.readyPromise) return this.readyPromise;
      this.readyPromise = Promise.all([
        fetch('/assets/ship_silhouette_index.json').then((r) => r.ok ? r.json() : []).catch(() => []),
        fetch('/assets/ship_silhouettes.json').then((r) => r.ok ? r.json() : null).catch(() => null)
      ]).then(([idxJson, imgJson]) => {
        this.entries = buildIndexEntries(idxJson);
        this.imagesMap = (imgJson && imgJson.images) ? imgJson.images : null;
        this.onLoadedCallbacks.forEach((cb) => cb());
      });
      return this.readyPromise;
    }

    onReady(cb) {
      this.onLoadedCallbacks.push(cb);
    }

    resolveKey(vehicleName, vehicleClassName) {
      return findBestKey(this.entries, vehicleName, vehicleClassName);
    }

    getImageForKey(key, onLoad) {
      if (!key || !this.imagesMap) return null;
      const cached = this.imgCache.get(key);
      if (cached) {
        return cached.complete && cached.naturalWidth > 0 ? cached : null;
      }
      const b64 = this.imagesMap[key];
      if (!b64) return null;
      const img = new Image();
      img.onload = () => {
        if (onLoad) onLoad();
      };
      img.src = 'data:image/png;base64,' + b64;
      this.imgCache.set(key, img);
      return img.complete && img.naturalWidth > 0 ? img : null;
    }
  }

  const exported = {
    normalize,
    buildIndexEntries,
    findBestKey,
    WebSilhouetteRegistry
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    global.ShipSilhouettes = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
