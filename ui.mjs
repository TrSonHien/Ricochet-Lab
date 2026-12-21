import { baseline, createArena, createFreeForAll, TRIAD_MAP, step, RATE, TICK_LIMIT, MAPS } from './arena.mjs';
import { drawArena, fitArena, updateScoreboard, bindFullscreen } from './render.mjs';
const $ = id => document.getElementById(id);
const canvas = $('board'), ctx = canvas.getContext('2d');
const demoNames = ['Chase','Orbit'];
const triadNames = ['Chase','Orbit','Skirmish'];
const catalog=[...MAPS,TRIAD_MAP];
for (const map of catalog) {
  const option = document.createElement('option');
  option.value = map.id;
  option.textContent = `${map.name} · ${map.width} × ${map.height}`;
  $('map').append(option);
}
let model = createArena(101), names = demoNames, mode = 'idle', timer, generation = 0, held = false, cursor = 0, replay;
const speed = () => Number($('speed').value);
const delay = rate => 1000 / rate / speed();

function paint() {
  const {tanks,tick,result} = model;
  drawArena(ctx, model, fitArena(canvas, model), names);
  $('score').classList.toggle('ffa-score',tanks.length===3);
  $('violet-team').hidden=tanks.length!==3;
  updateScoreboard(tanks,names);
  const seconds = Math.max(0,Math.ceil(((model.tickLimit ?? TICK_LIMIT)-tick)/RATE));
  $('clock').textContent = `${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;
  $('tick').textContent = `T${String(tick).padStart(3,'0')}`;
  const map = catalog.find(item => item.id === (model.map ?? 'classic'));
  $('map-info').textContent = `${map?.name ?? 'Custom arena'} · ${model.width} × ${model.height} · ${model.walls.length} walls`;
  $('arena-info').textContent = `Seed ${model.seed} · ${RATE} ticks/s · ${map?.description ?? 'Custom arena'}`;
  if (result) $('status').textContent = result === 'draw' ? 'Round over · Draw' : `Round over · ${names[tanks.findIndex(t=>t.id===result)]} wins`;
}
function reset(next, message) {
  clearTimeout(timer); generation++; mode = next; held = false;
  $('pause').disabled = next === 'idle'; $('pause').textContent = 'Pause';
  $('speed').disabled = next === 'watch'; $('timeline').hidden = next !== 'replay';
  $('mode').textContent = next === 'watch' ? 'Live match' : next === 'replay' ? 'Replay' : 'Demo';
  $('status').textContent = message;
  return generation;
}
function selectedArena() {
  const raw = $('seed').value, seed = Number(raw);
  if (!raw || !Number.isInteger(seed) || seed < 0 || seed >= 2**32) {
    $('status').textContent = 'Enter a seed from 0 to 4294967295.';
    return null;
  }
  return $('map').value===TRIAD_MAP.id?createFreeForAll(seed):createArena(seed,$('map').value);
}
function runDemo() {
  const arena = selectedArena();
  if (!arena) return;
  names=arena.tanks.length===3?triadNames:demoNames;
  const key = reset('demo',names.join(' vs '));
  model = arena; paint();
  const animate = () => {
    if (key !== generation) return;
    if (!held) { step(model,model.tanks.map((_,i)=>baseline(model,i,i===1?'orbit':'chase'))); paint(); }
    if (!model.result) timer = setTimeout(animate,delay(RATE));
    else $('pause').disabled = true;
  };
  timer = setTimeout(animate,delay(RATE));
}
async function get(path) {
  const res = await fetch(path,{signal:AbortSignal.timeout(5000)});
  if (!res.ok) throw new Error(res.status === 404 ? 'Match not found or expired.' : `Unable to load match (${res.status}).`);
  return res.json();
}
function replayFrame() {
  model = {...replay.frames[cursor],walls:replay.walls};
  $('seek').value = cursor;
  $('elapsed').textContent = `${(model.tick/replay.rate).toFixed(1)}s`;
  if (!model.result) $('status').textContent = 'Match replay';
  paint();
}
function pauseReplay() {
  held = true; clearTimeout(timer);
  $('pause').textContent = cursor === replay.frames.length-1 ? 'Replay' : 'Play';
}
function scheduleReplay() {
  clearTimeout(timer);
  if (held) return;
  if (cursor === replay.frames.length-1) { pauseReplay(); return; }
  const key = generation;
  timer = setTimeout(() => {
    if (key !== generation || held) return;
    cursor++; replayFrame(); scheduleReplay();
  },delay(replay.rate));
}
function showReplay(data) {
  reset('replay','Match replay');
  replay = data; cursor = 0; names = data.players ?? names;
  $('seek').max = data.frames.length-1;
  $('duration').textContent = `${(data.frames.at(-1).tick/data.rate).toFixed(1)}s`;
  replayFrame(); scheduleReplay();
}
function watch(id) {
  if (!/^[a-f0-9]{16}$/.test(id)) { $('status').textContent = 'Enter a 16-character lowercase hexadecimal match ID.'; return; }
  const key = reset('watch',`Loading match ${id}…`);
  const path = '/api/matches/'+id;
  const poll = async () => {
    if (key !== generation) return;
    if (held) { timer = setTimeout(poll,150); return; }
    try {
      const {state,players} = await get(path);
      if (key !== generation) return;
      names = players ?? ['Cyan','Amber'];
      if (state.result) {
        const data = await get(path+'/replay');
        if (key !== generation) return;
        showReplay(data); return;
      }
      model = state;
      $('status').textContent = `Live · ${id}`; paint();
      timer = setTimeout(poll,150);
    } catch (error) {
      if (key === generation) reset('idle',error.message);
    }
  };
  poll();
}
function preview() {
  const arena = selectedArena();
  if (!arena) return;
  model = arena; names = arena.tanks.length===3?triadNames:demoNames;
  reset('idle','Ready to run demo'); paint();
}
$('map').addEventListener('change',preview);
$('seed').addEventListener('change',() => { if (mode === 'idle') preview(); });
$('demo').addEventListener('click',runDemo);
$('pause').addEventListener('click',() => {
  if (mode === 'idle') return;
  if (mode === 'replay') {
    if (!held) { pauseReplay(); return; }
    if (cursor === replay.frames.length-1) { cursor = 0; replayFrame(); }
    held = false; $('pause').textContent = 'Pause'; scheduleReplay(); return;
  }
  held = !held; $('pause').textContent = held ? 'Resume' : 'Pause';
});
$('seek').addEventListener('input',() => {
  if (mode !== 'replay') return;
  cursor = Number($('seek').value); replayFrame();
  if (cursor === replay.frames.length-1) pauseReplay();
  else if (!held) scheduleReplay();
  else $('pause').textContent = 'Play';
});
$('speed').addEventListener('change',() => { if (mode === 'replay') scheduleReplay(); });
$('watch').addEventListener('submit',e=>{e.preventDefault(); watch($('match').value.trim());});
bindFullscreen($('fullscreen'),paint);
paint(); $('pause').disabled = true;
const initial = new URLSearchParams(location.search).get('match');
if (initial && /^[a-f0-9]{16}$/.test(initial)) { $('match').value = initial; watch(initial); }
