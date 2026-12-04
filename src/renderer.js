/* global api, MD */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const SELFTEST = new URLSearchParams(location.search).has('selftest');

let settings = {};
let pages = []; // list entries
let page = null; // the open page (full)
let recState = { recording: false }; // { recording, pageId }
let tab = 'transcript';
const aiBusy = new Set(); // `${pageId}:${kind}`

const pad = (n) => String(n).padStart(2, '0');
function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}
function fmtDate(ms, short) {
  const d = new Date(ms);
  if (short) {
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fmtDur(sec) {
  if (!sec) return '—';
  const m = Math.max(1, Math.round(sec / 60));
  return m >= 60 ? `${Math.floor(m / 60)} 小时 ${m % 60} 分钟` : `${m} 分钟`;
}

// ---------- toast ----------
let toastTimer;
function toast(msg, actions = []) {
  const t = $('#toast');
  t.innerHTML = '';
  const span = document.createElement('span');
  span.textContent = msg;
  t.append(span);
  for (const [label, fn] of actions) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => { fn(); t.hidden = true; };
    t.append(b);
  }
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, actions.length ? 9000 : 4500);
}

// ---------- sidebar ----------
let searchText = '';
const pageCache = new Map(); // id -> full page, for content search

async function refreshList() {
  pages = await api.listPages();
  renderList();
}

function renderList() {
  const nav = $('#page-list');
  nav.innerHTML = '';
  const q = searchText.trim().toLowerCase();
  const shown = pages.filter((p) => {
    if (!q) return true;
    if (p.title.toLowerCase().includes(q)) return true;
    const full = pageCache.get(p.id);
    return full && [full.notes, full.summary, full.script, ...full.transcript.map((l) => l.text)]
      .some((s) => s && s.toLowerCase().includes(q));
  });
  if (!shown.length) {
    nav.innerHTML = `<div class="side-empty">${q ? '没有匹配的会议' : '还没有会议'}</div>`;
  }
  for (const p of shown) {
    const el = document.createElement('div');
    el.className = `pg${page?.id === p.id ? ' on' : ''}`;
    el.innerHTML = '<span class="ic"></span><span class="tt"></span>';
    el.querySelector('.ic').textContent = p.icon || '📄';
    el.querySelector('.tt').textContent = p.title || '无标题';
    if (recState.recording && recState.pageId === p.id) el.insertAdjacentHTML('beforeend', '<span class="live" title="录制中"></span>');
    else el.insertAdjacentHTML('beforeend', `<span class="dt">${fmtDate(p.createdAt, true)}</span>`);
    el.onclick = () => openPage(p.id);
    nav.append(el);
  }
}

$('#search').addEventListener('input', async (e) => {
  searchText = e.target.value;
  if (searchText.trim()) {
    // Load full pages once so the search can look inside transcripts and notes.
    await Promise.all(pages.filter((p) => !pageCache.has(p.id)).map(async (p) => pageCache.set(p.id, await api.getPage(p.id))));
  }
  renderList();
});

async function newPage() {
  const p = await api.createPage();
  await refreshList();
  await openPage(p.id);
  const title = $('#page-title');
  title.focus();
  document.getSelection().selectAllChildren(title);
}
$('#btn-new').onclick = newPage;
$('#btn-new-2').onclick = newPage;

// ---------- page ----------
async function openPage(id) {
  flushEdits();
  page = id ? await api.getPage(id) : null;
  if (page) pageCache.set(page.id, page);
  localStorage.setItem('lastPage', page?.id || '');
  renderList();
  renderPage();
}

function renderPage() {
  $('#empty').hidden = !!page;
  $('#page').hidden = !page;
  $('#btn-export').hidden = !page;
  $('#btn-delete').hidden = !page;
  $('#crumb').textContent = page ? `${page.icon || ''} ${page.title || '无标题'}` : '';
  if (!page) return;
  $('#page-icon').textContent = page.icon || '📄';
  const title = $('#page-title');
  if (document.activeElement !== title) title.textContent = page.title;
  $('#sp-me').value = page.speakers.me;
  $('#sp-them').value = page.speakers.them;
  renderProps();
  renderRecBlock();
  renderTranscript();
  for (const el of $$('.doc')) renderDoc(el);
  renderAiButtons();
  showTab(tab);
}

function renderProps() {
  $('#prop-date').textContent = fmtDate(page.startedAt || page.createdAt);
  $('#prop-dur').textContent = fmtDur(page.durationSec);
  $('#count').textContent = page.transcript.length ? page.transcript.length : '';
}

function showTab(name) {
  tab = name;
  for (const b of $$('.tabs button')) b.classList.toggle('on', b.dataset.tab === name);
  for (const t of $$('.tab')) t.hidden = t.id !== `tab-${name}`;
}
for (const b of $$('.tabs button')) b.onclick = () => showTab(b.dataset.tab);

// title
const titleEl = $('#page-title');
let titleTimer;
titleEl.addEventListener('input', () => {
  clearTimeout(titleTimer);
  titleTimer = setTimeout(saveTitle, 400);
  $('#crumb').textContent = `${page.icon || ''} ${titleEl.textContent || '无标题'}`;
});
titleEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); titleEl.blur(); showTab('notes'); $('#tab-notes .doc').click(); }
});
titleEl.addEventListener('blur', saveTitle);
async function saveTitle() {
  clearTimeout(titleTimer);
  if (!page) return;
  const t = titleEl.textContent.replace(/\s+/g, ' ').trim();
  if (t === page.title) return;
  page.title = t;
  await api.updatePage(page.id, { title: t });
}
api.onPagesChanged(refreshList);

// speakers
for (const who of ['me', 'them']) {
  $(`#sp-${who}`).addEventListener('change', async (e) => {
    const name = e.target.value.trim() || (who === 'me' ? '我' : '对方');
    e.target.value = name;
    page.speakers[who] = name;
    await api.updatePage(page.id, { speakers: { [who]: name } });
    renderTranscript();
  });
}

// icon picker
const ICONS = ['🎙️', '📒', '📝', '💼', '📊', '🧠', '🚀', '🛠️', '📌', '🤝', '🎯', '💡', '📅', '🔒', '🧪', '🎓', '☕', '🌱', '⭐', '🔥', '📞', '💬', '🗂️', '✅'];
const pop = $('#icon-pop');
for (const ic of ICONS) {
  const b = document.createElement('button');
  b.textContent = ic;
  b.onclick = async () => {
    pop.hidden = true;
    page.icon = ic;
    await api.updatePage(page.id, { icon: ic });
    renderPage();
  };
  pop.append(b);
}
$('#page-icon').onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  pop.style.left = `${r.left}px`;
  pop.style.top = `${r.bottom + 6}px`;
  pop.hidden = !pop.hidden;
  e.stopPropagation();
};
document.addEventListener('click', (e) => { if (!pop.contains(e.target)) pop.hidden = true; });

// ---------- transcript ----------
function lineEl(line, index) {
  const el = document.createElement('div');
  el.className = `line ${line.who}`;
  el.dataset.index = index;
  el.innerHTML = '<span class="tm"></span><span class="who"></span><span class="tx" contenteditable="plaintext-only" spellcheck="false"></span>';
  fillLine(el, line);
  const tx = el.querySelector('.tx');
  tx.addEventListener('focus', () => { tx.dataset.before = tx.textContent; });
  tx.addEventListener('blur', async () => {
    if (tx.textContent === tx.dataset.before) return;
    const i = Number(el.dataset.index);
    page = await api.updatePage(page.id, { line: { index: i, text: tx.textContent } });
    pageCache.set(page.id, page);
    if (!tx.textContent.trim()) renderTranscript();
  });
  tx.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); tx.blur(); } });
  return el;
}
function fillLine(el, line) {
  el.querySelector('.tm').textContent = fmtTime(line.t);
  const who = el.querySelector('.who');
  who.textContent = page.speakers[line.who] || line.who;
  who.title = who.textContent;
  const tx = el.querySelector('.tx');
  if (document.activeElement !== tx) tx.textContent = line.text;
}

function renderTranscript() {
  const box = $('#lines');
  box.innerHTML = '';
  page.transcript.forEach((l, i) => box.append(lineEl(l, i)));
  $('#transcript-empty').hidden = page.transcript.length > 0;
  $('#interim').textContent = '';
}

const scroller = $('#page');
const nearBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 160;

api.onLine(({ pageId, index, line }) => {
  const cached = pageCache.get(pageId);
  if (cached && cached !== page) cached.transcript[index] = line;
  if (!page || page.id !== pageId) return;
  const stick = nearBottom();
  page.transcript[index] = line;
  const box = $('#lines');
  const existing = box.children[index];
  if (existing) fillLine(existing, line);
  else box.append(lineEl(line, index));
  $('#transcript-empty').hidden = true;
  $('#count').textContent = page.transcript.length;
  if (stick && tab === 'transcript') scroller.scrollTop = scroller.scrollHeight;
});

const interimText = { me: '', them: '' };
api.onInterim(({ pageId, who, text }) => {
  if (!page || page.id !== pageId) return;
  interimText[who] = text;
  const parts = ['them', 'me'].filter((w) => interimText[w]).map((w) => `${page.speakers[w]}：${interimText[w]}`);
  const stick = nearBottom();
  $('#interim').textContent = parts.join('　');
  if (stick && tab === 'transcript') scroller.scrollTop = scroller.scrollHeight;
});

// ---------- editable Markdown blocks (notes / summary / script) ----------
function renderDoc(el) {
  if (el.querySelector('textarea')) return; // being edited
  const field = el.dataset.field;
  const text = page[field] || '';
  el.classList.toggle('empty', !text.trim() && !el.classList.contains('streaming'));
  el.innerHTML = MD.render(text);
}

function editDoc(el) {
  if (el.querySelector('textarea') || el.classList.contains('streaming')) return;
  const field = el.dataset.field;
  el.classList.remove('empty');
  const ta = document.createElement('textarea');
  ta.value = page[field] || '';
  el.innerHTML = '';
  el.append(ta);
  const grow = () => { ta.style.height = 'auto'; ta.style.height = `${Math.max(300, ta.scrollHeight)}px`; };
  let timer;
  const save = () => {
    clearTimeout(timer);
    if (page && ta.value !== page[field]) {
      page[field] = ta.value;
      api.updatePage(page.id, { [field]: ta.value });
    }
  };
  ta.addEventListener('input', () => { grow(); clearTimeout(timer); timer = setTimeout(save, 600); });
  ta.addEventListener('blur', () => { save(); ta.remove(); renderDoc(el); });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') ta.blur();
    // Enter inside a list continues the list, like Notion.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      const before = ta.value.slice(0, ta.selectionStart);
      const cur = before.split('\n').pop();
      const m = cur.match(/^(\s*)([-*]|\d+\.)\s(\[[ xX]\]\s)?/);
      if (m) {
        e.preventDefault();
        if (cur.trim() === m[0].trim()) { // empty item: end the list
          ta.setRangeText('', ta.selectionStart - cur.length, ta.selectionStart, 'end');
        } else {
          const bullet = /\d/.test(m[2]) ? `${Number(m[2].slice(0, -1)) + 1}.` : m[2];
          ta.setRangeText(`\n${m[1]}${bullet} ${m[3] ? '[ ] ' : ''}`, ta.selectionStart, ta.selectionEnd, 'end');
        }
        ta.dispatchEvent(new Event('input'));
      }
    }
  });
  requestAnimationFrame(() => { grow(); ta.focus(); });
}
for (const el of $$('.doc')) {
  el.addEventListener('click', (e) => { if (e.target.tagName !== 'A') editDoc(el); });
}
function flushEdits() {
  for (const ta of $$('.doc textarea')) ta.blur();
  if (document.activeElement === titleEl) titleEl.blur();
}

// ---------- AI ----------
const AI_LABEL = {
  summary: ['✨ 生成纪要', '✨ 重新生成纪要'],
  script: ['✨ AI 整理成脚本', '✨ 重新整理'],
};
const AI_NOTE = {};
for (const b of $$('.ai-btn')) AI_NOTE[b.dataset.ai] = b.nextElementSibling.textContent;
const hasLlm = () => !!(settings.anthropicKey || settings.openaiKey);
const hasStt = () => !!(settings.assemblyaiKey || settings.deepgramKey || settings.openaiKey);

function renderAiButtons() {
  for (const b of $$('.ai-btn')) {
    const kind = b.dataset.ai;
    const busy = page && aiBusy.has(`${page.id}:${kind}`);
    const note = b.nextElementSibling;
    b.classList.toggle('busy', busy);
    b.classList.toggle('locked', !hasLlm());
    b.textContent = busy ? '■ 停止生成' : AI_LABEL[kind][page?.[kind]?.trim() ? 1 : 0];
    if (hasLlm()) {
      note.textContent = AI_NOTE[kind];
    } else {
      // Transcription works without an LLM key; only the AI write-ups need one.
      note.innerHTML = '需要 Claude 或 OpenAI 的 key 才能用。没有也没关系，录制、逐字稿、笔记、导出都照常能用。<button>去设置 →</button>';
      note.querySelector('button').onclick = openSettings;
    }
  }
}
for (const b of $$('.ai-btn')) {
  b.onclick = async () => {
    const kind = b.dataset.ai;
    if (!hasLlm()) { toast('AI 功能需要 Claude 或 OpenAI 的 API key'); openSettings(); return; }
    if (aiBusy.has(`${page.id}:${kind}`)) { api.cancelAi(page.id, kind); return; }
    if (!page.transcript.length) { toast('还没有转写内容，先录一段会议'); return; }
    if (page[kind]?.trim() && !confirm('重新生成会覆盖现在的内容（包括你手动改过的部分），继续吗？')) return;
    flushEdits();
    const r = await api.runAi(page.id, kind);
    if (!r.ok && r.error !== '已取消') toast(`生成失败：${r.error}`);
  };
}
const docOf = (kind) => $(`.doc[data-field="${kind}"]`);
api.onAiStart(({ pageId, kind }) => {
  aiBusy.add(`${pageId}:${kind}`);
  if (page?.id !== pageId) return;
  page[kind] = '';
  const el = docOf(kind);
  el.classList.add('streaming');
  renderDoc(el);
  renderAiButtons();
});
api.onAiDelta(({ pageId, kind, text }) => {
  if (page?.id !== pageId) return;
  page[kind] += text;
  renderDoc(docOf(kind));
});
api.onAiDone(({ pageId, kind, text }) => {
  aiBusy.delete(`${pageId}:${kind}`);
  const cached = pageCache.get(pageId);
  if (cached) cached[kind] = text;
  if (page?.id !== pageId) { toast(`「${cached?.title || '会议'}」的${kind === 'summary' ? '纪要' : '整理稿'}已生成`); return; }
  page[kind] = text;
  const el = docOf(kind);
  el.classList.remove('streaming');
  renderDoc(el);
  renderAiButtons();
});
api.onAiError(({ pageId, kind }) => {
  aiBusy.delete(`${pageId}:${kind}`);
  if (page?.id !== pageId) return;
  api.getPage(pageId).then((p) => {
    page[kind] = p[kind]; // keep whatever was saved before
    const el = docOf(kind);
    el.classList.remove('streaming');
    renderDoc(el);
    renderAiButtons();
  });
});

// ---------- recording ----------
const audio = []; // { ctx, stream }
let timerHandle;
let recStartedAt = 0;
let recBase = 0;

async function pipe(stream, who, onLevel) {
  const ctx = new AudioContext({ sampleRate: 16000 });
  await ctx.audioWorklet.addModule('pcm-worklet.js');
  const src = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, 'pcm-writer');
  node.port.onmessage = ({ data }) => {
    if (!SELFTEST) api.sendAudio(who, data.pcm);
    const bar = $(`#src-${who} .meter i`);
    if (bar && page?.id === recState.pageId) bar.style.width = `${Math.min(100, data.rms * 400)}%`;
    onLevel?.(data.rms);
  };
  src.connect(node);
  node.connect(ctx.destination); // outputs silence; keeps the node running
  audio.push({ ctx, stream });
}

async function captureSystem(onLevel) {
  const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  display.getVideoTracks().forEach((t) => t.stop()); // only the sound is used
  const tracks = display.getAudioTracks();
  if (!tracks.length) throw new Error('没有拿到系统声音');
  await pipe(new MediaStream(tracks), 'them', onLevel);
}

async function captureMic(onLevel) {
  const mic = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  await pipe(mic, 'me', onLevel);
}

let starting = false;
async function startRec() {
  if (starting || !page) return;
  starting = true;
  $('#btn-rec').disabled = true;
  try {
    if (recState.recording) await stopRec();
    const r = await api.startRec(page.id, 'them');
    if (!r.ok) { toast(r.error); openSettings(); return; }
    recBase = page.durationSec || 0;
    try {
      await captureSystem();
    } catch (e) {
      toast(`无法捕获系统声音：${e.message}`);
      await stopRec();
      return;
    }
    if (settings.useMic) {
      const m = await api.startRec(page.id, 'me');
      if (m.ok) await captureMic().catch((e) => toast(`麦克风不可用：${e.message}`));
    }
    showTab('transcript');
  } finally {
    starting = false;
    $('#btn-rec').disabled = false;
  }
}

async function stopRec() {
  for (const { ctx, stream } of audio.splice(0)) {
    stream.getTracks().forEach((t) => t.stop());
    ctx.close();
  }
  await api.stopRec();
  $$('.meter i').forEach((i) => { i.style.width = '0'; });
}

$('#btn-rec').onclick = () => (recState.recording && recState.pageId === page?.id ? stopRec() : startRec());
$('#rec-badge').onclick = () => recState.pageId && openPage(recState.pageId);

api.onRecState(async ({ pageId, recording }) => {
  recState = { pageId, recording };
  if (recording) {
    recStartedAt = Date.now();
    clearInterval(timerHandle);
    timerHandle = setInterval(tickTimer, 500);
  } else {
    clearInterval(timerHandle);
    for (const s of $$('.source')) s.className = 'source';
    if (audio.length) await stopRec(); // stopped from the main process (page deleted, etc.)
    const p = await api.getPage(pageId);
    if (p) pageCache.set(pageId, p);
    if (page?.id === pageId && p) { page.durationSec = p.durationSec; renderProps(); }
  }
  renderRecBlock();
  renderList();
});

function tickTimer() {
  const sec = recBase + (Date.now() - recStartedAt) / 1000;
  if (page?.id === recState.pageId) $('#timer').textContent = fmtTime(sec);
  $('#rec-badge-text').textContent = `录制中 ${fmtTime(sec)}`;
}

function renderRecBlock() {
  const here = recState.recording && recState.pageId === page?.id;
  const btn = $('#btn-rec');
  btn.classList.toggle('live', here);
  btn.querySelector('span').textContent = here ? '停止录制' : (page?.transcript.length ? '继续录制' : '开始录制');
  $('#timer').classList.toggle('live', here);
  if (!here && page) $('#timer').textContent = fmtTime(page.durationSec);
  $('#rec-badge').hidden = !recState.recording;
  if (!here) $$('.meter i').forEach((i) => { i.style.width = '0'; });
}

api.onSttStatus(({ who, status, label }) => {
  const el = $(`#src-${who}`);
  const kind = status.split(':')[0];
  if (recState.pageId === page?.id) {
    el.className = `source ${kind === 'switch' ? 'reconnecting' : kind}`;
    el.title = label ? `${label}: ${status}` : status;
  }
  if (kind === 'error' || kind === 'switch') toast(status.replace(/^\w+:\s*/, ''));
});

// ---------- export ----------
function openExport() {
  if (!page) return;
  flushEdits();
  const m = $('#export-modal');
  for (const r of $$('input[name=fmt]', m)) r.checked = r.value === (settings.defaultFormat || 'md');
  const has = {
    summary: !!page.summary?.trim(),
    notes: !!page.notes?.trim(),
    script: !!page.script?.trim(),
    transcript: page.transcript.length > 0,
  };
  for (const c of $$('[data-sec]', m)) {
    c.disabled = !has[c.dataset.sec];
    // Default: everything that exists, but the raw transcript only when there is no cleaned script.
    c.checked = has[c.dataset.sec] && !(c.dataset.sec === 'transcript' && has.script);
    c.closest('label').style.opacity = c.disabled ? 0.45 : 1;
  }
  m.hidden = false;
}
$('#btn-export').onclick = openExport;
$('#export-cancel').onclick = () => { $('#export-modal').hidden = true; };
$('#export-go').onclick = async () => {
  const m = $('#export-modal');
  const format = $('input[name=fmt]:checked', m).value;
  const sections = Object.fromEntries($$('[data-sec]', m).map((c) => [c.dataset.sec, c.checked]));
  if (!Object.values(sections).some(Boolean)) { toast('至少选一项内容'); return; }
  m.hidden = true;
  const r = await api.exportPage(page.id, { format, sections });
  settings = await api.getSettings();
  if (r.ok) {
    toast(`已导出 ${r.file.split(/[\\/]/).pop()}`, [['打开', () => api.openFile(r.file)], ['在文件夹中显示', () => api.showFile(r.file)]]);
  } else if (!r.canceled) toast(`导出失败：${r.error}`);
};

// ---------- delete ----------
$('#btn-delete').onclick = async () => {
  if (!page) return;
  const ok = await api.deletePage(page.id);
  if (!ok) return;
  pageCache.delete(page.id);
  page = null;
  await refreshList();
  await openPage(pages[0]?.id || null);
};

// ---------- settings ----------
function openSettings() { $('#settings-modal').hidden = false; }
$('#btn-settings').onclick = openSettings;
$('#settings-close').onclick = () => { $('#settings-modal').hidden = true; };
$('#btn-pick-dir').onclick = async () => applySettings(await api.pickExportDir());

function applySettings(s) {
  settings = s;
  for (const el of $$('[data-key]')) {
    if (document.activeElement === el) continue;
    const v = s[el.dataset.key];
    if (el.type === 'checkbox') el.checked = !!v;
    else el.value = v ?? '';
  }
  $('#export-dir').textContent = s.exportDir;
  $('#stt-hint').hidden = hasStt();
  $('#llm-status').textContent = hasLlm()
    ? `✓ AI 功能已可用（用 ${s.provider === 'openai' && s.openaiKey ? 'OpenAI' : (s.anthropicKey ? 'Claude' : 'OpenAI')}）`
    : '没填的话 ✨ AI 按钮会提示你来这里填';
  renderAiButtons();
}
$('#btn-stt-setup').onclick = () => openSettings();
const timers = {};
for (const el of $$('[data-key]')) {
  const key = el.dataset.key;
  const read = () => (el.type === 'checkbox' ? el.checked : el.value.trim());
  const save = async () => applySettings(await api.setSettings({ [key]: read() }));
  el.addEventListener('change', save);
  if (el.type === 'text' || el.type === 'password') {
    el.addEventListener('input', () => { clearTimeout(timers[key]); timers[key] = setTimeout(save, 600); });
  }
}

// ---------- keyboard ----------
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    $('#export-modal').hidden = true;
    $('#settings-modal').hidden = true;
    pop.hidden = true;
  }
  if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newPage(); }
  if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'e') { e.preventDefault(); openExport(); }
});
for (const m of $$('.modal')) m.addEventListener('mousedown', (e) => { if (e.target === m) m.hidden = true; });

// ---------- boot ----------
(async () => {
  applySettings(await api.getSettings());
  await refreshList();
  const rs = await api.recState();
  if (rs.recording) recState = rs;
  const last = localStorage.getItem('lastPage');
  await openPage(pages.find((p) => p.id === last)?.id || pages[0]?.id || null);
  if (SELFTEST) runSelftest();
})();

// Captures 4 s of system audio + mic without sending anything, and writes a test .md and .pdf.
async function runSelftest() {
  const result = {};
  await newPage();
  let them = 0;
  let me = 0;
  try { await captureSystem((r) => { them = Math.max(them, r); }); result.system = 'captured'; } catch (e) { result.system = `fail: ${e.message}`; }
  try { await captureMic((r) => { me = Math.max(me, r); }); result.mic = 'captured'; } catch (e) { result.mic = `fail: ${e.message}`; }
  await new Promise((r) => setTimeout(r, 4000));
  result.systemPeakRms = Number(them.toFixed(4));
  result.micPeakRms = Number(me.toFixed(4));
  result.noKeys = {
    sttHintShown: !$('#stt-hint').hidden,
    aiLocked: $$('.ai-btn').every((b) => b.classList.contains('locked')),
    aiNote: $('.ai-note').textContent.slice(0, 20),
  };
  showTab('summary');
  try { result.export = await api.selftestExport(); } catch (e) { result.export = `fail: ${e.message}`; }
  result.markdown = MD.render('## A\n- [ ] **x** — y\n  - sub\n1. one\n2. two');
  api.selftestDone(result);
}
