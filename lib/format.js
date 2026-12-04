// Builds the exported documents: Markdown, and the HTML that is printed to PDF.
const MD = require('./md');

const pad = (n) => String(n).padStart(2, '0');

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

function formatDuration(sec) {
  const m = Math.round((sec || 0) / 60);
  return m >= 60 ? `${Math.floor(m / 60)} 小时 ${m % 60} 分钟` : `${m} 分钟`;
}

function dateText(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function rawScript(page) {
  const name = (who) => page.speakers?.[who] || who;
  return page.transcript.map((l) => `**[${formatTime(l.t)}] ${name(l.who)}:** ${l.text}`).join('\n\n');
}

const SECTION_TITLES = {
  summary: '会议纪要',
  notes: '我的笔记',
  script: '整理稿',
  transcript: '逐字稿',
};

// sections: { summary, notes, script, transcript } booleans
function buildMarkdown(page, sections) {
  const parts = [`# ${page.icon ? `${page.icon} ` : ''}${page.title}`];
  const meta = [`- **时间**：${dateText(page.startedAt || page.createdAt)}`];
  if (page.durationSec) meta.push(`- **时长**：${formatDuration(page.durationSec)}`);
  meta.push(`- **参与者**：${page.speakers.me}、${page.speakers.them}`);
  parts.push(meta.join('\n'));
  const body = {
    summary: page.summary,
    notes: page.notes,
    script: page.script,
    transcript: rawScript(page),
  };
  for (const k of ['summary', 'notes', 'script', 'transcript']) {
    if (!sections[k] || !String(body[k] || '').trim()) continue;
    // Shift the section's own headings down one level so they sit under its ## title.
    const text = body[k].replace(/^(#{1,3})\s/gm, (_m, h) => `${h}#`.slice(0, 4) + ' ');
    parts.push(`## ${SECTION_TITLES[k]}\n\n${text.trim()}`);
  }
  return `${parts.join('\n\n')}\n`;
}

const PDF_CSS = `
  @page { size: A4; margin: 18mm 16mm; }
  body { font-family: "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif; color: #37352f;
         font-size: 11pt; line-height: 1.65; }
  h1 { font-size: 22pt; margin: 0 0 8px; }
  h2 { font-size: 15pt; margin: 22px 0 8px; padding-bottom: 4px; border-bottom: 1px solid #e9e9e7; }
  h3 { font-size: 12.5pt; margin: 16px 0 6px; }
  h4 { font-size: 11pt; margin: 12px 0 4px; }
  p { margin: 6px 0; }
  ul, ol { margin: 4px 0; padding-left: 22px; }
  li { margin: 2px 0; }
  li.task { list-style: none; margin-left: -18px; }
  blockquote { border-left: 3px solid #37352f; margin: 6px 0; padding: 0 12px; color: #555; }
  code { background: #f1f1ef; padding: 1px 4px; border-radius: 3px; font-size: 90%; }
  pre { background: #f7f6f3; padding: 10px; border-radius: 4px; white-space: pre-wrap; }
  hr { border: none; border-top: 1px solid #e9e9e7; }
  a { color: #2383e2; }
`;

function buildHtml(page, sections) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${MD.esc(page.title)}</title>
<style>${PDF_CSS}</style></head><body>${MD.render(buildMarkdown(page, sections))}</body></html>`;
}

function safeFileName(s) {
  return String(s).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'meeting';
}

module.exports = { formatTime, formatDuration, dateText, buildMarkdown, buildHtml, safeFileName, rawScript };
