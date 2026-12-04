// Small Markdown renderer shared by the window (script tag) and the PDF export (require).
// Covers what meeting notes use: headings, lists, task lists, quotes, code, bold/italic, rules.
(function (root) {
  function esc(s) {
    return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function inline(s) {
    return esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\s][^*]*?)\*/g, '$1<em>$2</em>')
      .replace(/~~(.+?)~~/g, '<del>$1</del>')
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
  }

  function render(text) {
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    let html = '';
    const stack = []; // open lists: { indent, tag }
    let para = [];
    let inCode = false;
    let code = [];

    const closeLists = (indent = -1) => {
      while (stack.length && stack[stack.length - 1].indent > indent) html += `</li></${stack.pop().tag}>`;
    };
    const flushPara = () => {
      if (para.length) html += `<p>${para.map(inline).join('<br>')}</p>`;
      para = [];
    };

    for (const raw of lines) {
      if (inCode) {
        if (/^\s*```/.test(raw)) { html += `<pre><code>${esc(code.join('\n'))}</code></pre>`; inCode = false; code = []; } else code.push(raw);
        continue;
      }
      if (/^\s*```/.test(raw)) { flushPara(); closeLists(); inCode = true; continue; }
      const line = raw.replace(/\s+$/, '');
      if (!line.trim()) { flushPara(); continue; }

      const h = line.match(/^(#{1,4})\s+(.*)/);
      if (h) { flushPara(); closeLists(); html += `<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`; continue; }
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { flushPara(); closeLists(); html += '<hr>'; continue; }
      if (/^\s*>/.test(line)) { flushPara(); closeLists(); html += `<blockquote>${inline(line.replace(/^\s*>\s?/, ''))}</blockquote>`; continue; }

      const li = line.match(/^(\s*)([-*+•]|\d+[.)])\s+(.*)/);
      if (li) {
        flushPara();
        const indent = li[1].replace(/\t/g, '  ').length;
        const tag = /\d/.test(li[2]) ? 'ol' : 'ul';
        let body = li[3];
        let cls = '';
        const task = body.match(/^\[( |x|X)\]\s+(.*)/);
        if (task) {
          cls = ' class="task"';
          body = `<input type="checkbox" disabled${task[1] === ' ' ? '' : ' checked'}> ${inline(task[2])}`;
        } else body = inline(body);
        let top = stack[stack.length - 1];
        if (top && indent <= top.indent) {
          closeLists(indent);
          top = stack[stack.length - 1];
          // Same level but a different list type (e.g. "1." after "-"): start a new list.
          if (top && top.indent === indent && top.tag !== tag) {
            html += `</li></${stack.pop().tag}>`;
            top = stack[stack.length - 1];
          }
        }
        if (!top || indent > top.indent) {
          html += `<${tag}>`;
          stack.push({ indent, tag });
        } else {
          html += '</li>';
        }
        html += `<li${cls}>${body}`;
        continue;
      }
      closeLists();
      para.push(line.trim());
    }
    if (inCode) html += `<pre><code>${esc(code.join('\n'))}</code></pre>`;
    flushPara();
    closeLists();
    return html;
  }

  const api = { render, esc, inline };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MD = api;
}(this));
