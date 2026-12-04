// Meeting pages, one JSON file each under userData/pages. Kept in memory and written back
// (debounced) after every change, so a crash loses at most about a second.
//
// page = {
//   id, title, icon, createdAt, updatedAt,
//   startedAt,                 // ms, first time recording started
//   durationSec,               // total recorded time
//   speakers: { me, them },    // display names for the two audio sources
//   transcript: [{ who, t, text }],   // t = seconds since startedAt
//   notes, summary, script     // Markdown
// }
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class Store {
  constructor(dir) {
    this.dir = dir;
    this.pages = new Map();
    this.timers = new Map();
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const p = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        if (p.id) this.pages.set(p.id, p);
      } catch (err) {
        console.error('bad page file', f, err.message);
      }
    }
  }

  list() {
    return [...this.pages.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(({ id, title, icon, createdAt, updatedAt, durationSec, transcript }) => ({
        id, title, icon, createdAt, updatedAt, durationSec, lines: transcript.length,
      }));
  }

  get(id) {
    return this.pages.get(id) || null;
  }

  create() {
    const now = Date.now();
    const d = new Date(now);
    const pad = (n) => String(n).padStart(2, '0');
    const page = {
      id: crypto.randomUUID(),
      title: `会议 ${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`,
      icon: '🎙️',
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      durationSec: 0,
      speakers: { me: '我', them: '对方' },
      transcript: [],
      notes: '',
      summary: '',
      script: '',
    };
    this.pages.set(page.id, page);
    this.save(page.id, true);
    return page;
  }

  // Only these fields can be changed from the window; the transcript is written by the recorder.
  update(id, patch) {
    const p = this.pages.get(id);
    if (!p) return null;
    for (const k of ['title', 'icon', 'notes', 'summary', 'script']) {
      if (typeof patch[k] === 'string') p[k] = patch[k];
    }
    if (patch.speakers) p.speakers = { ...p.speakers, ...patch.speakers };
    if (patch.line && Number.isInteger(patch.line.index) && p.transcript[patch.line.index]) {
      const text = String(patch.line.text ?? '').trim();
      if (text) p.transcript[patch.line.index].text = text;
      else p.transcript.splice(patch.line.index, 1);
    }
    this.touch(id);
    return p;
  }

  touch(id) {
    const p = this.pages.get(id);
    if (!p) return;
    p.updatedAt = Date.now();
    this.save(id);
  }

  save(id, now = false) {
    clearTimeout(this.timers.get(id));
    const write = () => {
      this.timers.delete(id);
      const p = this.pages.get(id);
      if (!p) return;
      const file = path.join(this.dir, `${id}.json`);
      try {
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(p), 'utf8');
        fs.renameSync(`${file}.tmp`, file);
      } catch (err) {
        console.error('page write failed', err);
      }
    };
    if (now) write();
    else this.timers.set(id, setTimeout(write, 800));
  }

  flushAll() {
    for (const id of [...this.timers.keys()]) this.save(id, true);
  }

  // Deleted pages are moved to a trash folder next to the pages, not erased.
  remove(id) {
    this.save(id, true);
    this.pages.delete(id);
    const trash = path.join(this.dir, '..', 'trash');
    fs.mkdirSync(trash, { recursive: true });
    try { fs.renameSync(path.join(this.dir, `${id}.json`), path.join(trash, `${id}.json`)); } catch { /* already gone */ }
  }
}

module.exports = { Store };
