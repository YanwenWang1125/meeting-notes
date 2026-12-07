// Settings live in a JSON file under Electron's userData folder, so API keys stay on this
// machine. Keys not typed into the app are read from api.txt (this app's, then the one next
// to InterviewCopilot), then from InterviewCopilot's saved settings, then from env vars.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const DEFAULTS = {
  deepgramKey: '',
  assemblyaiKey: '',
  openaiKey: '',
  anthropicKey: '',
  sttProvider: 'assemblyai', // 'assemblyai' | 'deepgram' | 'openai'
  assemblyaiModel: 'assemblyai-stt-3-7-realtime',
  openaiSttModel: 'gpt-transcribe',
  sttLanguage: 'multi', // 'en' | 'multi' | 'zh'
  sttKeywords: '',
  useMic: true,
  provider: 'anthropic', // 'anthropic' | 'openai'
  anthropicModel: 'claude-opus-5-5',
  openaiModel: 'gpt-5-mini',
  effort: 'medium',
  notesLanguage: 'zh', // language of AI summaries: 'zh' | 'en' | 'auto'
  exportDir: '',
  defaultFormat: 'md', // 'md' | 'pdf'
};

const KEY_ENV = {
  deepgramKey: 'DEEPGRAM_API_KEY',
  assemblyaiKey: 'ASSEMBLYAI_API_KEY',
  openaiKey: 'OPENAI_API_KEY',
  anthropicKey: 'ANTHROPIC_API_KEY',
};
const KEY_NAMES = [
  [/^deep\s*gram$/i, 'deepgramKey'],
  [/^assembly\s*ai$/i, 'assemblyaiKey'],
  [/^(open\s*ai|chat\s*gpt|gpt)$/i, 'openaiKey'],
  [/^(anthropic|claude)$/i, 'anthropicKey'],
];

function readKeyFile(file) {
  const out = {};
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return out; }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([^:=：]+)[:=：]\s*([^\s"']+)\s*$/);
    if (!m) continue;
    const label = m[1].trim().replace(/[\s_-]*(api)?[\s_-]*(key)?$/i, '');
    const hit = KEY_NAMES.find(([re]) => re.test(label));
    if (hit && !out[hit[1]]) out[hit[1]] = m[2];
  }
  return out;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

// The source folder (MeetingNotes). A packaged .exe runs from its install folder, so the build
// records where the source folder was; api.txt and the default export folder are found from it.
function projectDir() {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'build-info.json'), 'utf8'));
    if (info.projectDir && fs.existsSync(info.projectDir)) return info.projectDir;
  } catch { /* running from source, or a downloaded release */ }
  // A downloaded release has no source folder: api.txt sits next to MeetingNotes.exe.
  if (app.isPackaged) return path.dirname(process.execPath);
  return path.join(__dirname, '..');
}

let cache = null;
const borrowed = {}; // key fields filled from api.txt / env vars, not typed in the app
const file = () => path.join(app.getPath('userData'), 'settings.json');

function load() {
  if (cache) return cache;
  cache = { ...DEFAULTS, ...readJson(file()) };
  const root = projectDir();
  cache.exportDir ||= app.isPackaged && root === path.dirname(process.execPath)
    ? path.join(app.getPath('documents'), 'Meeting_Notes')
    : path.join(root, '..', 'Meeting_Notes');
  // The self-test runs as a brand-new user with no keys at all.
  if (process.argv.includes('--selftest')) return cache;
  const sources = [
    readKeyFile(path.join(root, 'api.txt')),
    readKeyFile(path.join(root, '..', 'InterviewCopilot', 'api.txt')),
    readJson(path.join(app.getPath('appData'), 'interview-copilot', 'settings.json')),
  ];
  for (const [field, env] of Object.entries(KEY_ENV)) {
    if (cache[field]) continue;
    cache[field] = sources.map((s) => s[field]).find(Boolean) || process.env[env] || '';
    if (cache[field]) borrowed[field] = cache[field];
  }
  return cache;
}

function save(patch) {
  cache = { ...load(), ...patch };
  for (const k of Object.keys(patch)) delete borrowed[k]; // typed in the app: now the user's own
  // Keys that came from api.txt / env vars are not copied into settings.json, so editing
  // api.txt later still takes effect.
  const onDisk = { ...cache };
  for (const [k, v] of Object.entries(borrowed)) if (onDisk[k] === v) delete onDisk[k];
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(onDisk, null, 2), 'utf8');
  return cache;
}

module.exports = { get: load, set: save, DEFAULTS };
