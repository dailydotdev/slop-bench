// Blind pairwise voting page. Pairs are two pages for the same brief from different
// setups, shown with anonymous ids in random left/right order. Voters pick the page that
// looks less AI-made (or "can't tell"). Votes stay in the browser until exported as JSON.
// Output: results/<batch>/vote/ (index.html, pairs.json, images copied under img/).

import { readdirSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { p, parseRunId } from '../lib/config.mjs';

export function buildVote(batch, { pairs = 300 } = {}) {
  if (!batch) throw new Error('--batch NAME is required');
  const base = p('results', batch);
  const runs = readdirSync(join(base, 'runs')).filter(id => !id.startsWith('.') && existsSync(join(base, 'runs', id, 'shots', '1440.png')));
  const entrant = id => { const r = parseRunId(id); return `${r.agent}__${r.setup}`; }; // agent + setup
  const anon = id => createHash('sha256').update(batch + ':' + id).digest('hex').slice(0, 10);
  const out = join(base, 'vote');
  mkdirSync(join(out, 'img'), { recursive: true });
  const key = {};
  for (const id of runs) {
    const a = anon(id);
    key[a] = id;
    copyFileSync(join(base, 'runs', id, 'shots', '1440.png'), join(out, 'img', `${a}.png`));
    copyFileSync(join(base, 'runs', id, 'shots', '390.png'), join(out, 'img', `${a}-m.png`));
  }
  // Seeded shuffle, then balanced sampling across briefs and setup pairs.
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const byBrief = {};
  for (const id of runs) (byBrief[parseRunId(id).brief] ||= []).push(id);
  const all = [];
  for (const ids of Object.values(byBrief))
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++)
      if (entrant(ids[i]) !== entrant(ids[j])) all.push(rnd() < 0.5 ? [ids[i], ids[j]] : [ids[j], ids[i]]);
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  const chosen = all.slice(0, pairs).map(([a, b]) => [anon(a), anon(b)]);
  writeFileSync(join(out, 'pairs.json'), JSON.stringify(chosen));
  writeFileSync(join(base, 'vote-key.json'), JSON.stringify(key, null, 2)); // kept outside vote/ so voters can't see it
  writeFileSync(join(out, 'index.html'), PAGE.replace('__PAIRS__', JSON.stringify(chosen)).replace('__BATCH__', batch));
  console.log(`vote page: results/${batch}/vote/index.html (${chosen.length} pairs of ${all.length} possible). Share the vote/ folder only.`);
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Which page looks less AI-made?</title>
<style>
body{margin:0;font:15px/1.4 system-ui,sans-serif;background:#f4f4f0;color:#1b1b1b}
header{padding:12px 20px;display:flex;gap:16px;align-items:center;background:#fff;border-bottom:1px solid #ddd;position:sticky;top:0;z-index:2}
header b{flex:1}
main{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:12px}
.side{background:#fff;border:1px solid #ddd;height:calc(100vh - 140px);overflow:auto}
.side img{width:100%;display:block}
footer{display:flex;gap:12px;justify-content:center;padding:10px;background:#fff;border-top:1px solid #ddd;position:sticky;bottom:0}
button{font:inherit;padding:10px 18px;border:1px solid #888;background:#fff;border-radius:6px;cursor:pointer}
button:hover{background:#eee}
label{font-size:13px}
</style></head><body>
<header><b>Which page looks less like AI made it? <span id="pos"></span></b>
<label><input type="checkbox" id="mobile"> phone view</label>
<input id="who" placeholder="your name (optional)" size="16">
<button id="export">Export votes</button></header>
<main><div class="side" id="L"><img id="li" alt="Page A"></div><div class="side" id="R"><img id="ri" alt="Page B"></div></main>
<footer><button data-v="L">A (left) [1]</button><button data-v="T">Can't tell [2]</button><button data-v="R">B (right) [3]</button><button data-v="S">Skip [0]</button></footer>
<script>
const PAIRS=__PAIRS__, KEY='votes:__BATCH__';
let votes=JSON.parse(localStorage.getItem(KEY)||'[]');
let i=votes.length;
const mobile=document.getElementById('mobile');
function show(){
  if(i>=PAIRS.length){document.getElementById('pos').textContent='done, thank you. Export your votes.';return;}
  const [a,b]=PAIRS[i], m=mobile.checked?'-m':'';
  document.getElementById('li').src='img/'+a+m+'.png';
  document.getElementById('ri').src='img/'+b+m+'.png';
  document.getElementById('L').scrollTop=document.getElementById('R').scrollTop=0;
  document.getElementById('pos').textContent='('+(i+1)+' of '+PAIRS.length+')';
}
function vote(v){
  if(i>=PAIRS.length)return;
  const [a,b]=PAIRS[i];
  if(v!=='S')votes.push({a,b,winner:v==='L'?a:v==='R'?b:null,tie:v==='T',who:document.getElementById('who').value||null,mobile:mobile.checked,at:new Date().toISOString()});
  localStorage.setItem(KEY,JSON.stringify(votes));i++;show();
}
document.querySelectorAll('footer button').forEach(b=>b.onclick=()=>vote(b.dataset.v));
document.addEventListener('keydown',e=>{const m={'1':'L','2':'T','3':'R','0':'S'}[e.key];if(m&&e.target.tagName!=='INPUT')vote(m);});
mobile.onchange=show;
document.getElementById('export').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(votes,null,1)],{type:'application/json'}));a.download='votes-'+(document.getElementById('who').value||'anon')+'.json';a.click();};
show();
</script></body></html>`;
