// 작은 마크다운 변환기 (작업 이력용)
// 원문의 HTML은 모두 이스케이프한 뒤, 정해진 문법만 태그로 바꾼다 → 따로 정화(sanitize)할 필요가 없다
// 지원: 제목(#~####), 굵게, 기울임, 취소선, 인라인 코드, 코드 블록(```), 글머리(-,*,+), 번호 목록, 체크(- [ ], - [x]),
//       인용(>), 구분선(---), 링크([글](http…) 와 http… 자동 링크), 하이라이트(==…==, V8.9). 목록은 들여쓰기 2칸마다 한 단계
// v2.8.31: 표(| a | b | 와 둘째 줄 | --- | --- |). 편집기에서 넣은 표가 타임라인에도 표로 보이게
// V8.9: 빈 줄을 여러 번 넣으면 그만큼 간격을 띄운다. 목록 항목 아래에 들여 쓴 인용(  > …)·코드 블록(  ```)은 그 항목 안에 들여 쓴 채로 그린다
const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function inline(src) {
  const codes = [];
  let s = src.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = esc(s);
  const links = [];
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => { links.push(`<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`); return `\u0001${links.length - 1}\u0001`; });
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, p, u) => { links.push(`<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`); return `${p}\u0001${links.length - 1}\u0001`; });
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
    .replace(/==([^=\n]+)==/g, '<mark>$1</mark>');
  s = s.replace(/\u0001(\d+)\u0001/g, (_, i) => links[+i]);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[+i])}</code>`);
}

// 표 칸: \| 와 인라인 코드 안의 |는 나누지 않는다
function cells(row) {
  const s = row.trim().replace(/^\|/, '').replace(/\|$/, ''), out = [''];
  let code = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { out[out.length - 1] += '|'; i++; } else if (s[i] === '|' && !code) out.push('');
    else { if (s[i] === '`') code = !code; out[out.length - 1] += s[i]; }
  }
  return out.map(c => c.trim());
}
const TR = /^\s*\|.*\|/, TDEL = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const GAP = '<div class="mdgap" aria-hidden="true"></div>';
export function renderMd(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let para = [];
  const stack = []; // 열린 목록: { type: 'ul'|'ol', indent }
  const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
  const closeLists = (toIndent = -1) => {
    while (stack.length && stack[stack.length - 1].indent > toIndent) out.push(`</li></${stack.pop().type}>`);
  };
  // 들여 쓴 블록(인용·코드)이 들어갈 자리: 목록 안이면 들여쓰기에 맞는 항목 안으로, 목록 밖이면 그만큼 왼쪽 여백
  const nest = lead => {
    const lv = Math.floor(lead / 2);
    if (stack.length && lv > 0) { closeLists(lv - 1); if (stack.length) return ''; }
    closeLists();
    return lv > 0 ? ` style="margin-left:${Math.min(lv, 6) * 1.2}em"` : '';
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // 빈 줄은 적은 만큼 한 줄씩 띄운다 (맨 앞 빈 줄은 무시, 맨 끝 빈 줄은 아래에서 걷어 낸다)
    if (!line.trim()) { flushPara(); closeLists(); if (out.length) out.push(GAP); continue; }
    let fm;
    if ((fm = line.match(/^(\s*)```/))) { // 코드 블록 (들여 쓴 만큼은 줄마다 걷어 낸다)
      flushPara();
      const lead = fm[1].replace(/\t/g, '  ').length;
      const st0 = nest(lead);
      const buf = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i].replace(new RegExp(`^ {0,${lead}}`), ''));
      out.push(`<pre${st0}><code>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }
    if ((fm = line.match(/^(\s*)>\s?(.*)$/))) { // 인용 (같은 들여쓰기의 > 줄을 묶는다)
      flushPara();
      const lead = fm[1].replace(/\t/g, '  ').length;
      const st0 = nest(lead);
      const buf = [fm[2]];
      let m2;
      while (i + 1 < lines.length && (m2 = lines[i + 1].match(/^(\s*)>\s?(.*)$/)) && m2[1].replace(/\t/g, '  ').length === lead) { buf.push(m2[2]); i++; }
      out.push(`<blockquote${st0}>${buf.map(inline).join('<br>')}</blockquote>`);
      continue;
    }
    if (TR.test(line) && TDEL.test(lines[i + 1] || '')) { // 표
      flushPara(); closeLists();
      const head = cells(line), rows = [];
      i++;
      while (i + 1 < lines.length && TR.test(lines[i + 1])) rows.push(cells(lines[++i]));
      const tr = (cs, tag) => `<tr>${head.map((_, k) => { const c = cs[k] || '', b = c.match(/^\[([ xX])\]$/); return `<${tag}>${b ? `<span class="cbx${b[1] === ' ' ? '' : ' on'}" aria-hidden="true"></span>` : inline(c)}</${tag}>`; }).join('')}</tr>`;
      out.push(`<div class="mdtb"><table>${tr(head, 'th')}${rows.map(r => tr(r, 'td')).join('')}</table></div>`);
      continue;
    }
    let m;
    if ((m = line.match(/^(#{1,4})\s+(.*)$/))) { flushPara(); closeLists(); out.push(`<h${m[1].length + 2}>${inline(m[2])}</h${m[1].length + 2}>`); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flushPara(); closeLists(); out.push('<hr>'); continue; }
    if ((m = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/))) {
      flushPara();
      const indent = Math.floor(m[1].replace(/\t/g, '  ').length / 2);
      const type = /\d/.test(m[2]) ? 'ol' : 'ul';
      let body = m[3], cls = '';
      const cb = body.match(/^\[([ xX])\]\s+(.*)$/);
      if (cb) { cls = ' class="task"'; body = `<span class="cbx${cb[1] === ' ' ? '' : ' on'}" aria-hidden="true"></span>${inline(cb[2])}`; }
      else body = inline(body);
      const top = stack[stack.length - 1];
      if (!top || indent > top.indent) { stack.push({ type, indent }); out.push(`<${type}><li${cls}>${body}`); }
      else {
        closeLists(indent);
        const t2 = stack[stack.length - 1];
        if (t2 && t2.indent === indent && t2.type === type) out.push(`</li><li${cls}>${body}`);
        else { if (t2 && t2.indent === indent) out.push(`</li></${stack.pop().type}>`); stack.push({ type, indent }); out.push(`<${type}><li${cls}>${body}`); }
      }
      continue;
    }
    if (stack.length && /^\s+\S/.test(line)) { out.push('<br>' + inline(line.trim())); continue; } // 목록 항목 이어 쓰기
    closeLists();
    para.push(line);
  }
  flushPara(); closeLists();
  while (out[out.length - 1] === GAP) out.pop();
  return out.join('');
}

// 미리보기·검색용: 서식 기호를 걷어 낸 평문
export function plainMd(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, m => m.replace(/```/g, ''))
    .replace(/^#{1,4}\s+/gm, '').replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, '').replace(/^\s*([-*+]|\d+[.)])\s+/gm, '')
    .replace(/^\s*>\s?/gm, '').replace(/\*\*|__|~~|==|`/g, '').replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1');
}
