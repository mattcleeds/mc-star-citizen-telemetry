'use strict';

const fs = require('fs');
const path = require('path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const logic = require('./public/controls-catalog');
const { DemoTelemetrySimulator } = require('./lib/demo-simulator');

const BRIDGE_DIR = __dirname;
const REPO_ROOT = path.resolve(BRIDGE_DIR, '..');
const PROTO_ROOT = path.join(REPO_ROOT, 'app', 'src', 'main', 'proto');
const CONFIG_PATH = path.join(BRIDGE_DIR, 'config.json');
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, 'controls-export');

const SITUATIONS = [
  { id: 'ON_FOOT_EXPLORE', title: 'On Foot / EVA — Explore', onFoot: true },
  { id: 'ON_FOOT_COMBAT', title: 'On Foot — Team Combat', onFoot: true },
  { id: 'VEHICLE_SCM_COMBAT', title: 'Ship — SCM Combat / Stealth', onFoot: false },
  { id: 'VEHICLE_MISSILE', title: 'Ship — Missile Ops', onFoot: false },
  { id: 'VEHICLE_TURRET', title: 'Ship — Turret / Gunner', onFoot: false },
  { id: 'VEHICLE_NAV', title: 'Ship — NAV / Quantum', onFoot: false },
  { id: 'VEHICLE_SCANNING', title: 'Ship — Scanning', onFoot: false },
  { id: 'VEHICLE_MINING', title: 'Ship — Mining', onFoot: false },
  { id: 'VEHICLE_SALVAGE', title: 'Ship — Salvage', onFoot: false },
  { id: 'VEHICLE_REFUEL', title: 'Ship — Refuel', onFoot: false },
  { id: 'VEHICLE_GROUND', title: 'Ground Vehicle', onFoot: false },
  { id: 'VEHICLE_GRAVLEV', title: 'GravLev Vehicle', onFoot: false }
];

function isEmote(a) {
  const n = String(a.action_name || '').toLowerCase();
  const c = String(a.category || '').toLowerCase();
  return n.startsWith('emote_') || c.includes('emote');
}

function formatActionMeta(a) {
  const parts = [];
  if (a.category) parts.push(`category: ${a.category}`);
  if (a.holdable) parts.push('HOLD');
  return parts.length ? ` _(${parts.join(', ')})_` : '';
}

function generateControlsChecklistMarkdown(actions, metadata = {}) {
  const sorted = [...actions].sort((a, b) => {
    const catCmp = String(a.category || '').localeCompare(String(b.category || ''));
    if (catCmp !== 0) return catCmp;
    return String(a.action_name || '').localeCompare(String(b.action_name || ''));
  });

  const actionByName = new Map(sorted.map((a) => [a.action_name, a]));

  // Precompute current pinned + main placements for every situation
  const perSituation = SITUATIONS.map((sit) => {
    const pinned = logic.resolvePinnedActions(sorted, sit.id);
    const sections = logic.buildSections('MAIN', sorted, sit.id);
    const pinnedNames = new Set(pinned.map((p) => p.actionName));
    const mainNames = new Set(sections.flatMap((s) => s.buttons.map((b) => b.actionName)));
    return { sit, pinned, sections, pinnedNames, mainNames };
  });

  // Track which situations currently show each action
  const shownInMap = new Map();
  for (const a of sorted) shownInMap.set(a.action_name, []);
  for (const entry of perSituation) {
    for (const name of entry.pinnedNames) {
      if (shownInMap.has(name)) shownInMap.get(name).push(`${entry.sit.id} (PIN)`);
    }
    for (const name of entry.mainNames) {
      if (shownInMap.has(name)) shownInMap.get(name).push(entry.sit.id);
    }
  }

  const lines = [];
  lines.push('# Star Citizen Live Controls — Cherry-Pick Checklist');
  lines.push('');
  lines.push(`- **Source**: ${metadata.source || 'Star Citizen Live Telemetry'}`);
  lines.push(`- **Exported**: ${metadata.exportedAt || new Date().toISOString()}`);
  lines.push(`- **Total Triggerable Actions**: ${sorted.length}`);
  lines.push('');
  lines.push('## How to Cherry-Pick');
  lines.push('1. Under each situation below, check `[x]` for actions you **want displayed** and uncheck `[ ]` for actions you want **hidden**.');
  lines.push('2. Move any action between **Pinned Favourites** and **MAIN Sections** (or rename its bold label if you want a shorter button caption).');
  lines.push('3. Hand this file (and `live-actions.json`) back and we will update both Android, Web Bridge, and Demo Mode to match your exact selections.');
  lines.push('');

  // Section 1: Master catalog grouped by Star Citizen's raw category
  lines.push('---');
  lines.push('## 1. All Live Actions by Star Citizen Category');
  lines.push('');
  const byCategory = new Map();
  for (const a of sorted) {
    const cat = (a.category || 'UNCATEGORIZED').trim() || 'UNCATEGORIZED';
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat).push(a);
  }
  for (const [cat, list] of byCategory.entries()) {
    lines.push(`### ${cat} (${list.length})`);
    lines.push('| `action_name` | Current Label | Holdable | Currently Shown In |');
    lines.push('| --- | --- | :---: | --- |');
    for (const a of list) {
      const label = logic.TelemetryFormatters.formatActionLabel(a.action_name);
      const hold = a.holdable ? 'YES' : '';
      const shown = (shownInMap.get(a.action_name) || []).join(', ') || '_hidden in MAIN_';
      lines.push(`| \`${a.action_name}\` | ${label} | ${hold} | ${shown} |`);
    }
    lines.push('');
  }

  // Section 2: Per-situation checklists
  lines.push('---');
  lines.push('## 2. Per-Situation Controls Checklists');
  lines.push('');

  for (const { sit, pinned, sections, pinnedNames, mainNames } of perSituation) {
    lines.push(`### ${sit.id} — ${sit.title}`);
    lines.push('');

    lines.push('#### Pinned Favourites Bar');
    for (const spec of pinned) {
      const raw = actionByName.get(spec.actionName);
      const missingTag = raw ? '' : ' _(fallback — not in live list)_';
      const meta = raw ? formatActionMeta(raw) : '';
      lines.push(`- [x] \`${spec.actionName}\` — **${spec.label}**${meta}${missingTag}`);
    }
    lines.push('');

    lines.push('#### Currently Shown in MAIN');
    if (sections.length === 0) {
      lines.push('_No actions currently shown in MAIN for this situation._');
      lines.push('');
    } else {
      for (const sec of sections) {
        lines.push(`**${sec.title}**`);
        for (const spec of sec.buttons) {
          const raw = actionByName.get(spec.actionName);
          const meta = raw ? formatActionMeta(raw) : '';
          lines.push(`- [x] \`${spec.actionName}\` — **${spec.label}**${meta}`);
        }
        lines.push('');
      }
    }

    // Hidden non-emote actions (keep emotes out of vehicle hidden lists so it stays readable)
    const hidden = sorted.filter((a) => {
      if (pinnedNames.has(a.action_name) || mainNames.has(a.action_name)) return false;
      if (!sit.onFoot && isEmote(a)) return false;
      return true;
    });

    lines.push(`<details><summary>Currently Hidden in ${sit.id} (${hidden.length} non-emote actions — expand to cherry-pick)</summary>`);
    lines.push('');
    const hiddenByCat = new Map();
    for (const a of hidden) {
      const cat = (a.category || 'UNCATEGORIZED').trim() || 'UNCATEGORIZED';
      if (!hiddenByCat.has(cat)) hiddenByCat.set(cat, []);
      hiddenByCat.get(cat).push(a);
    }
    for (const [cat, list] of hiddenByCat.entries()) {
      lines.push(`**${cat}**`);
      for (const a of list) {
        const label = logic.TelemetryFormatters.formatActionLabel(a.action_name);
        lines.push(`- [ ] \`${a.action_name}\` — **${label}**${formatActionMeta(a)}`);
      }
      lines.push('');
    }
    lines.push('</details>');
    lines.push('');
  }

  // Section 3: Emotes
  const emoteSections = logic.buildSections('EMOTES', sorted, 'ON_FOOT_EXPLORE');
  lines.push('---');
  lines.push('## 3. Emotes Sub-Page');
  lines.push('');
  if (emoteSections.length === 0) {
    lines.push('_No emote actions detected in live list._');
    lines.push('');
  } else {
    for (const sec of emoteSections) {
      lines.push(`### ${sec.title} (${sec.buttons.length})`);
      for (const spec of sec.buttons) {
        const raw = actionByName.get(spec.actionName);
        lines.push(`- [x] \`${spec.actionName}\` — **${spec.label}**${raw ? formatActionMeta(raw) : ''}`);
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}

function fetchLiveActions({ host, port, passphrase }) {
  return new Promise((resolve, reject) => {
    const apiProtoPath = path.join(PROTO_ROOT, 'sc', 'game', 'telemetry', 'v1', 'api.proto');
    const packageDef = protoLoader.loadSync(apiProtoPath, {
      keepCase: true,
      longs: Number,
      enums: String,
      defaults: false,
      arrays: true,
      objects: false,
      oneofs: true,
      includeDirs: [PROTO_ROOT]
    });
    const grpcObj = grpc.loadPackageDefinition(packageDef);
    const Service = grpcObj.sc.game.telemetry.v1.GameTelemetryService;
    const endpoint = `${host}:${port}`;
    const client = new Service(endpoint, grpc.credentials.createInsecure());
    const md = new grpc.Metadata();
    if (passphrase && passphrase.trim()) {
      md.set('authorization', `Bearer ${passphrase.trim()}`);
    }
    const deadline = new Date(Date.now() + 8000);
    client.ListTriggerableActions({}, md, { deadline }, (err, resp) => {
      try { client.close(); } catch (_) {}
      if (err) {
        reject(new Error(`gRPC ListTriggerableActions failed against ${endpoint}: ${err.details || err.message}`));
        return;
      }
      resolve((resp && Array.isArray(resp.actions)) ? resp.actions : []);
    });
  });
}

function loadSavedConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    }
  } catch (_) {}
  return {};
}

function parseCli(argv) {
  const opts = { outDir: DEFAULT_OUT_DIR };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--sc-host' && argv[i + 1]) opts.scHost = argv[++i];
    else if (a === '--sc-port' && argv[i + 1]) opts.scPort = Number(argv[++i]);
    else if (a === '--passphrase' && argv[i + 1]) opts.passphrase = argv[++i];
    else if (a === '--out-dir' && argv[i + 1]) opts.outDir = path.resolve(argv[++i]);
    else if (a === '--from-json' && argv[i + 1]) opts.fromJson = path.resolve(argv[++i]);
    else if (a === '--demo') opts.demo = true;
  }
  return opts;
}

async function main() {
  const opts = parseCli(process.argv.slice(2));
  let actions;
  let source;

  if (opts.demo) {
    actions = new DemoTelemetrySimulator().listActions();
    source = 'DemoTelemetrySimulator (Simulated)';
  } else if (opts.fromJson) {
    const parsed = JSON.parse(fs.readFileSync(opts.fromJson, 'utf8'));
    actions = Array.isArray(parsed) ? parsed : (parsed.actions || []);
    source = `Saved JSON (${opts.fromJson})`;
  } else {
    const saved = loadSavedConfig();
    const host = opts.scHost || saved.scHost || '127.0.0.1';
    const port = opts.scPort || saved.scPort || 2942;
    const passphrase = opts.passphrase !== undefined ? opts.passphrase : (saved.passphrase || '');
    console.log(`Querying Star Citizen ListTriggerableActions at ${host}:${port} ...`);
    actions = await fetchLiveActions({ host, port, passphrase });
    source = `Star Citizen Live (${host}:${port})`;
  }

  fs.mkdirSync(opts.outDir, { recursive: true });
  const exportedAt = new Date().toISOString();
  const jsonPath = path.join(opts.outDir, 'live-actions.json');
  const mdPath = path.join(opts.outDir, 'controls-checklist.md');

  fs.writeFileSync(jsonPath, JSON.stringify({ exportedAt, source, count: actions.length, actions }, null, 2), 'utf8');
  const md = generateControlsChecklistMarkdown(actions, { source, exportedAt });
  fs.writeFileSync(mdPath, md, 'utf8');

  console.log('');
  console.log(`Exported ${actions.length} actions!`);
  console.log(`  Raw JSON  : ${jsonPath}`);
  console.log(`  Checklist : ${mdPath}`);
  console.log('');
  console.log('Open controls-checklist.md to review and cherry-pick which actions appear in each situation.');
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message || err);
    console.error('Make sure Star Citizen is running with Game Telemetry AND Game Telemetry Actions set to Yes, and your passphrase is saved in web-bridge/config.json (or pass -Passphrase).');
    process.exit(1);
  });
}

module.exports = { SITUATIONS, generateControlsChecklistMarkdown };
