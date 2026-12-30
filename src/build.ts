import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { artPath, type Note } from './card.ts';
import { openDb } from './db.ts';
import { listed, readLines, TOP, TOPICS } from './lines.ts';
import type { Ranked } from './rank.ts';

/** Used when a repo has no note yet. */
const PLAIN = '#3b4048';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const notes = JSON.parse(readFileSync('notes.json', 'utf8')) as Record<string, Note>;
const db = openDb();
const lines = readLines();
const tracks = listed(db, lines);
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

const topicOf = (r: Ranked) => lines[r.name]?.topic ?? '';
const count = (n: number) => n.toLocaleString('en-US');

/** One ranking: topic filter, picture cards, then the plain list. `starsOf` is the number it ranks by. */
function track(id: string, rows: Ranked[], starsOf: (r: Ranked) => string) {
  const items = rows.slice(0, TOP).map((r, i) => {
    const n = notes[r.name];
    const name = r.name.split('/')[1]!;
    const color = n?.color ?? PLAIN;
    const artFile = artPath(r.name);
    const art = existsSync(artFile) ? readFileSync(artFile, 'utf8') : `<span class="letter" aria-hidden="true">${esc(name[0]!)}</span>`;
    const what = esc(n?.what ?? lines[r.name]?.what ?? '아직 요약이 없는 레포');
    const tags = (n?.tags ?? (r.language ? [r.language] : [])).map(esc).join(' · ');
    const style = `style="--c:${color};--on:${inkOn(color)};--i:${i}"`;
    const stars = starsOf(r);
    return `<li ${style} data-topic="${topicOf(r)}"><button class="tile" type="button" aria-haspopup="dialog" data-i="${i}">
<span class="top"><span class="rank">${r.rank}</span><span>${stars}</span></span><strong>${esc(name)}</strong><span class="what">${what}</span><span class="art">${art}</span></button>
<dialog aria-label="${esc(name)} 요약"><div class="cover"><div><span class="top"><span class="rank">${r.rank}</span><span>${stars}${r.gain === r.stars ? '' : ` <small>전체 ${count(r.stars)}</small>`}</span></span><h2>${esc(name)}</h2><p>${what}</p><small>${tags}</small></div><span class="art">${art}</span></div>
<div class="brief">${n ? brief(n) : ''}</div>
<div class="bar"><button type="button" data-go="-1">이전</button><button type="button" data-go="1">다음</button><a href="https://github.com/${esc(r.name)}" target="_blank" rel="noopener">GitHub</a><button type="button" data-go="0" class="close">닫기</button></div></dialog></li>`;
  });

  const more = rows.slice(TOP).map((r) => `<li data-topic="${topicOf(r)}"><a href="https://github.com/${esc(r.name)}" target="_blank" rel="noopener"><strong>${esc(r.name.split('/')[1]!)}</strong><span class="stars">${starsOf(r)}</span><span class="line">${esc(lines[r.name]?.what ?? r.description ?? '')}</span></a></li>`);

  const chips = ['', ...TOPICS].flatMap((t) => {
    const size = rows.filter((r) => !t || topicOf(r) === t).length;
    return size ? `<label><input type="radio" name="topic-${id}" autocomplete="off" value="${t}"${t ? '' : ' checked'}>${t || '전체'}<small>${size}</small></label>` : [];
  });

  return `<div class="track" id="${id}">
<fieldset class="topics" aria-label="주제">
${chips.join('\n')}
</fieldset>
<section><ol class="grid">
${items.join('\n')}
</ol></section>
<section><h2 class="more">그 밖의 인기 레포</h2><ol class="rest">
${more.join('\n')}
</ol></section></div>`;
}

mkdirSync('site', { recursive: true });
const parts: Record<string, string> = {
  date,
  gain: track('gain', tracks.gain, (r) => `★ +${count(r.gain)}`),
  new: track('new', tracks.new, (r) => `★ ${count(r.stars)}`),
};
writeFileSync('site/index.html', readFileSync('src/page.html', 'utf8').replace(/\{\{(\w+)\}\}/g, (_, key: string) => parts[key]!));
const missing = new Set(Object.values(tracks).flatMap((rows) => rows.slice(0, TOP)).filter((r) => !notes[r.name]).map((r) => r.name));
console.log(`site/index.html: ${tracks.gain.length} surging, ${tracks.new.length} new${missing.size ? `, no notes for ${[...missing].join(', ')}` : ''}`);
