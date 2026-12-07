const {
  app, BrowserWindow, ipcMain, session, desktopCapturer, dialog, shell,
} = require('electron');
const fs = require('fs');
const path = require('path');
const settings = require('./lib/settings');
const { FailoverStt, providerOrder } = require('./lib/stt');
const { Store } = require('./lib/store');
const llm = require('./lib/llm');
const { buildMarkdown, buildHtml, safeFileName } = require('./lib/format');

const SELFTEST = process.argv.includes('--selftest');
if (SELFTEST) app.setPath('userData', path.join(app.getPath('temp'), 'meeting-notes-selftest'));

let win;
let store;
const streams = {}; // 'them' (system audio) | 'me' (microphone)
let rec = null; // { pageId, segStart, base, interim: {} }
const aiJobs = new Map(); // `${pageId}:${kind}` -> AbortController

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 820,
    minHeight: 520,
    title: '会议笔记',
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    show: !SELFTEST,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false, // keep audio flowing while the meeting window is in front
    },
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'), { query: SELFTEST ? { selftest: '1' } : {} });
  win.on('close', (e) => {
    if (rec && !SELFTEST) {
      const r = dialog.showMessageBoxSync(win, {
        type: 'question', buttons: ['停止录制并退出', '取消'], defaultId: 1, cancelId: 1,
        message: '正在录制会议，确定要退出吗？', detail: '已转写的内容都已保存。',
      });
      if (r === 1) e.preventDefault();
      else stopRecording();
    }
  });
}

// One window only: opening the app again brings the running window to the front, so two
// copies never record or write the same pages at once.
const GOT_LOCK = SELFTEST || app.requestSingleInstanceLock();
if (!GOT_LOCK) app.quit();
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.whenReady().then(() => {
  if (!GOT_LOCK) return; // another copy is already open; it has been brought to the front
  // System audio: answer the page's getDisplayMedia request with Windows loopback audio
  // (everything the speakers play: Zoom / Teams / Meet ...). Nothing joins the meeting.
  session.defaultSession.setDisplayMediaRequestHandler((_req, callback) => {
    desktopCapturer.getSources({ types: ['screen'] })
      .then((sources) => callback({ video: sources[0], audio: 'loopback' }))
      .catch(() => callback({}));
  });
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'media' || perm === 'display-capture'));

  store = new Store(path.join(app.getPath('userData'), 'pages'));
  createWindow();
});

app.on('will-quit', () => {
  if (!GOT_LOCK) return;
  stopRecording();
  store?.flushAll();
});
app.on('window-all-closed', () => app.quit());

// ---------- settings ----------
ipcMain.handle('settings:get', () => settings.get());
ipcMain.handle('settings:set', (_e, patch) => settings.set(patch));
ipcMain.handle('settings:pickDir', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: settings.get().exportDir });
  if (!r.canceled && r.filePaths[0]) settings.set({ exportDir: r.filePaths[0] });
  return settings.get();
});

// ---------- pages ----------
ipcMain.handle('pages:list', () => store.list());
ipcMain.handle('pages:get', (_e, id) => store.get(id));
ipcMain.handle('pages:create', () => store.create());
ipcMain.handle('pages:update', (_e, id, patch) => {
  const p = store.update(id, patch);
  if (p && ('title' in patch || 'icon' in patch)) send('pages:changed');
  return p;
});
ipcMain.handle('pages:delete', async (_e, id) => {
  const p = store.get(id);
  if (!p) return false;
  const r = await dialog.showMessageBox(win, {
    type: 'warning', buttons: ['删除', '取消'], defaultId: 1, cancelId: 1,
    message: `删除「${p.title}」？`, detail: '页面会移到应用数据里的 trash 文件夹，可以手动找回。',
  });
  if (r.response !== 0) return false;
  if (rec?.pageId === id) stopRecording();
  store.remove(id);
  return true;
});

// ---------- recording ----------
const elapsed = () => (rec ? rec.base + (Date.now() - rec.segStart) / 1000 : 0);

function onResult(who, r) {
  if (!rec) return;
  const page = store.get(rec.pageId);
  if (!page) return;
  rec.heard ||= {};
  if (!r.isFinal) {
    if (r.text && rec.heard[who] == null) rec.heard[who] = elapsed(); // when this sentence began
    send('transcript:interim', { pageId: page.id, who, text: r.text });
    return;
  }
  send('transcript:interim', { pageId: page.id, who, text: '' });
  const began = rec.heard[who];
  rec.heard[who] = null;
  if (!r.text) return;
  const t = elapsed();
  const start = began ?? Math.max(0, t - 2);
  const last = page.transcript[page.transcript.length - 1];
  // Same speaker continuing within 15 s joins the previous paragraph (up to a sensible length).
  if (last && last.who === who && start - (last.end ?? last.t) < 15 && last.text.length < 700) {
    last.text += (/[\u4e00-\u9fff\u3002\uff0c\uff1f\uff01]$/.test(last.text) ? '' : ' ') + r.text;
    last.end = t;
  } else {
    page.transcript.push({ who, t: start, end: t, text: r.text });
  }
  store.touch(page.id);
  const index = page.transcript.length - 1;
  send('transcript:line', { pageId: page.id, index, line: page.transcript[index] });
}

ipcMain.handle('rec:start', (_e, pageId, who) => {
  const s = settings.get();
  if (!providerOrder(s).length) {
    return { ok: false, error: '还没填语音识别的 API key（AssemblyAI / Deepgram / OpenAI 任一个）' };
  }
  const page = store.get(pageId);
  if (!page) return { ok: false, error: '页面不存在' };
  if (!rec || rec.pageId !== pageId) {
    stopRecording();
    page.startedAt ||= Date.now();
    rec = { pageId, segStart: Date.now(), base: page.durationSec || 0 };
    send('rec:state', { pageId, recording: true });
  }
  streams[who]?.close();
  streams[who] = new FailoverStt({
    settings: s,
    who,
    onResult: (r) => onResult(who, r),
    onUtteranceEnd: () => {},
    onStatus: (status, label) => send('stt:status', { who, status, label }),
  });
  return { ok: true, sampleRate: 16000 };
});

ipcMain.on('rec:audio', (_e, who, buf) => streams[who]?.send(Buffer.from(buf)));
ipcMain.handle('rec:stop', () => stopRecording());
ipcMain.handle('rec:state', () => (rec ? { pageId: rec.pageId, recording: true, elapsed: elapsed() } : { recording: false }));

function stopRecording() {
  for (const k of Object.keys(streams)) {
    streams[k].close();
    delete streams[k];
  }
  if (!rec) return;
  const page = store.get(rec.pageId);
  if (page) {
    page.durationSec = Math.round(elapsed());
    store.touch(page.id);
  }
  send('rec:state', { pageId: rec.pageId, recording: false });
  rec = null;
}

// ---------- AI write-ups ----------
ipcMain.handle('ai:run', async (_e, pageId, kind) => {
  const page = store.get(pageId);
  if (!page) return { ok: false, error: '页面不存在' };
  if (!page.transcript.length) return { ok: false, error: '还没有转写内容' };
  const key = `${pageId}:${kind}`;
  aiJobs.get(key)?.abort();
  const ctrl = new AbortController();
  aiJobs.set(key, ctrl);
  const s = settings.get();
  let text = '';
  const emit = (t) => {
    text += t;
    send('ai:delta', { pageId, kind, text: t });
  };
  send('ai:start', { pageId, kind });
  try {
    if (kind === 'summary') {
      await llm.streamText(s, { ...llm.summaryPrompt(s, page), signal: ctrl.signal, onDelta: emit });
    } else {
      const chunks = llm.scriptChunks(page);
      for (let i = 0; i < chunks.length; i += 1) {
        if (i) emit('\n\n');
        await llm.streamText(s, { ...llm.scriptPrompt(s, page, chunks[i], i + 1, chunks.length), signal: ctrl.signal, onDelta: emit });
      }
    }
    store.update(pageId, { [kind]: text.trim() });
    send('ai:done', { pageId, kind, text: text.trim() });
    return { ok: true };
  } catch (err) {
    const message = ctrl.signal.aborted ? '已取消' : (err.message || String(err));
    send('ai:error', { pageId, kind, message });
    return { ok: false, error: message };
  } finally {
    if (aiJobs.get(key) === ctrl) aiJobs.delete(key);
  }
});
ipcMain.handle('ai:cancel', (_e, pageId, kind) => aiJobs.get(`${pageId}:${kind}`)?.abort());

// ---------- export ----------
async function writePdf(html, file) {
  const tmp = path.join(app.getPath('temp'), `meeting-notes-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(tmp, html, 'utf8');
  const w = new BrowserWindow({ show: false, webPreferences: { javascript: false } });
  try {
    await w.loadFile(tmp);
    const pdf = await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { marginType: 'none' } });
    fs.writeFileSync(file, pdf);
  } finally {
    w.destroy();
    fs.rmSync(tmp, { force: true });
  }
}

async function exportPage(page, { format, sections }, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (format === 'pdf') await writePdf(buildHtml(page, sections), file);
  else fs.writeFileSync(file, buildMarkdown(page, sections), 'utf8');
}

ipcMain.handle('export:run', async (_e, pageId, opts) => {
  const page = store.get(pageId);
  if (!page) return { ok: false, error: '页面不存在' };
  const s = settings.get();
  const ext = opts.format === 'pdf' ? 'pdf' : 'md';
  const d = new Date(page.startedAt || page.createdAt);
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  try { fs.mkdirSync(s.exportDir, { recursive: true }); } catch { /* the dialog falls back to another folder */ }
  const r = await dialog.showSaveDialog(win, {
    title: '导出会议记录',
    defaultPath: path.join(s.exportDir, `${stamp} ${safeFileName(page.title)}.${ext}`),
    filters: ext === 'pdf' ? [{ name: 'PDF', extensions: ['pdf'] }] : [{ name: 'Markdown', extensions: ['md'] }],
  });
  if (r.canceled || !r.filePath) return { ok: false, canceled: true };
  try {
    await exportPage(page, opts, r.filePath);
    settings.set({ defaultFormat: ext, exportDir: path.dirname(r.filePath) });
    return { ok: true, file: r.filePath };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('export:show', (_e, file) => shell.showItemInFolder(file));
ipcMain.handle('export:open', (_e, file) => shell.openPath(file));

// ---------- self test (npm run selftest): audio capture + both exports, no keys needed ----------
if (SELFTEST) {
  const out = path.join(app.getPath('temp'), 'meeting-notes-selftest');
  const log = (m) => fs.appendFileSync(path.join(out, 'selftest.log'), `${m}\n`);
  fs.mkdirSync(out, { recursive: true });
  log(`start ${new Date().toISOString()}`);
  setTimeout(() => { log('timeout'); app.quit(); }, 30000);
  ipcMain.handle('selftest:export', async () => {
    const page = store.create();
    page.title = '自测 Selftest: 周会';
    page.durationSec = 754;
    page.transcript = [
      { who: 'them', t: 3, text: 'Morning everyone, let us start with the storage migration.' },
      { who: 'me', t: 9, text: '好的，我这边上周把 erasure coding 的测试跑完了。' },
    ];
    page.summary = '## 概要\n讨论了存储迁移。\n\n## 待办\n- [ ] **我** — 整理测试报告\n- [x] **对方** — 开通权限';
    page.notes = '- 记得问 **预算**\n  - 子项';
    const sections = { summary: true, notes: true, script: true, transcript: true };
    await exportPage(page, { format: 'md', sections }, path.join(out, 'test.md'));
    await exportPage(page, { format: 'pdf', sections }, path.join(out, 'test.pdf'));
    store.remove(page.id);
    // Screenshot of the window as a user with no API keys sees it.
    fs.writeFileSync(path.join(out, 'nokeys.png'), (await win.webContents.capturePage()).toPNG());
    return { md: fs.statSync(path.join(out, 'test.md')).size, pdf: fs.statSync(path.join(out, 'test.pdf')).size };
  });
  ipcMain.on('selftest:result', (_e, result) => { log(`SELFTEST ${JSON.stringify(result)}`); app.quit(); });
  setTimeout(() => {
    require('child_process').spawn('powershell', ['-NoProfile', '-Command',
      "1..3 | % { (New-Object Media.SoundPlayer 'C:\\Windows\\Media\\Windows Notify System Generic.wav').PlaySync() }"]);
  }, 1500);
}
