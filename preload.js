const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (fn) => ipcRenderer.on(channel, (_e, payload) => fn(payload));
const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('api', {
  getSettings: call('settings:get'),
  setSettings: call('settings:set'),
  pickExportDir: call('settings:pickDir'),

  listPages: call('pages:list'),
  getPage: call('pages:get'),
  createPage: call('pages:create'),
  updatePage: call('pages:update'),
  deletePage: call('pages:delete'),
  onPagesChanged: on('pages:changed'),

  startRec: call('rec:start'),
  stopRec: call('rec:stop'),
  recState: call('rec:state'),
  sendAudio: (who, buf) => ipcRenderer.send('rec:audio', who, buf),
  onRecState: on('rec:state'),
  onSttStatus: on('stt:status'),
  onInterim: on('transcript:interim'),
  onLine: on('transcript:line'),

  runAi: call('ai:run'),
  cancelAi: call('ai:cancel'),
  onAiStart: on('ai:start'),
  onAiDelta: on('ai:delta'),
  onAiDone: on('ai:done'),
  onAiError: on('ai:error'),

  exportPage: call('export:run'),
  showFile: call('export:show'),
  openFile: call('export:open'),

  selftestExport: call('selftest:export'),
  selftestDone: (r) => ipcRenderer.send('selftest:result', r),
});
