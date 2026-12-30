import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { artPath, type Note } from './card.ts';
import { openDb } from './db.ts';
import { rankRookies, TOP } from './rank.ts';

/** Used when a repo has no note yet. */
const PLAIN = '#3b4048';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const notes = JSON.parse(readFileSync('notes.json', 'utf8')) as Record<string, Note>;
const db = openDb();
const ranked = rankRookies(db).slice(0, TOP);
const { at } = db.prepare('SELECT max(at) AS at FROM snapshots').get() as { at: number };
const date = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'long', timeZone: 'Asia/Seoul' }).format(at);

function brief(n: Note) {
  const flow = n.flow ? `<h3>동작 흐름</h3><ol class="flow">${n.flow.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : '';
  const parts = n.parts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
  return `<p>${esc(n.why)}</p>${flow}<h3>구성</h3><dl>${parts}</dl>
<p class="fit"><b>좋을 때</b> ${esc(n.good)}</p><p class="fit"><b>주의</b> ${esc(n.bad)}</p>`;
}

/** Black or white, whichever reads better on `hex` (WCAG relative luminance). */
function inkOn(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#14161a' : '#fff';
}

const items = ranked.map((r, i) => {
  const n = notes[r.name];
  const name = r.name.split('/')[1]!;
  const color = n?.color ?? PLAIN;
  const artFile = artPath(r.name);
  const art = existsSync(artFile) ? readFileSync(artFile, 'utf8') : `<span class="letter" aria-hidden="true">${esc(name[0]!)}</span>`;
  const what = esc(n?.what ?? '아직 요약이 없는 레포');
  const tags = (n?.tags ?? (r.language ? [r.language] : [])).map(esc).join(' · ');
  const style = `style="--c:${color};--on:${inkOn(color)};--i:${i}"`;
  const stars = `★ ${r.stars.toLocaleString('en-US')}`;
  return `<li ${style}><button class="tile" type="button" aria-haspopup="dialog" data-i="${i}">
<span class="top"><span class="rank">${r.rank}</span><span>${stars}</span></span><strong>${esc(name)}</strong><span class="what">${what}</span><span class="art">${art}</span></button>
<dialog aria-label="${esc(name)} 요약"><div class="cover"><div><span class="top"><span class="rank">${r.rank}</span><span>${stars}</span></span><h2>${esc(name)}</h2><p>${what}</p><small>${tags}</small></div><span class="art">${art}</span></div>
<div class="brief">${n ? brief(n) : ''}</div>
<div class="bar"><button type="button" data-go="-1">이전</button><button type="button" data-go="1">다음</button><a href="https://github.com/${esc(r.name)}">GitHub</a><button type="button" data-go="0" class="close">닫기</button></div></dialog></li>`;
});

mkdirSync('site', { recursive: true });
writeFileSync('site/index.html', readFileSync('src/page.html', 'utf8').replace('{{date}}', () => date).replace('{{items}}', () => items.join('\n')));
const missing = ranked.filter((r) => !notes[r.name]).map((r) => r.name);
console.log(`site/index.html: ${ranked.length} repos${missing.length ? `, no notes for ${missing.join(', ')}` : ''}`);
