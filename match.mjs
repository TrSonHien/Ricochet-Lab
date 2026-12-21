import { access, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { baseline, createArena, createFreeForAll, TRIAD_MAP, normalize, RATE, step, TICK_LIMIT, MAPS } from './arena.mjs';
import { drawArena, fitArena, TEAM_COLORS, updateScoreboard, bindFullscreen } from './render.mjs';

export const SEED = 101;
const sideIds = ['cyan', 'amber'];

async function loadBot(path, name) {
  const file = resolve(path);
  await access(file);
  const {createBot,createFreeForAllBot} = await import(pathToFileURL(file).href);
  if (typeof createBot !== 'function' && typeof createFreeForAllBot !== 'function') throw new Error(`${path} must export createBot() or createFreeForAllBot()`);
  return {name,createBot,createFreeForAllBot};
}

// Existing 1v1 controllers keep their original algorithm. They focus on one
// live target at a time, and still see every projectile as friendly or hostile.
export function adaptDuelBot(createBot) {
  return async () => {
    let decide, targetId, ownSide;
    return async (state, side) => {
      const index=state.tanks.findIndex(t=>t.id===side), me=state.tanks[index];
      const enemies=state.tanks.filter(t=>t.id!==side && t.hp>0);
      if (!enemies.length) return {};
      let target=enemies.find(t=>t.id===targetId);
      if (!target) {
        target=enemies.sort((a,b)=>Math.hypot(me.x-a.x,me.y-a.y)-Math.hypot(me.x-b.x,me.y-b.y))[0];
        targetId=target.id;
        ownSide ??= me.x <= state.width/2 ? 'cyan' : 'amber';
        decide=await createBot();
      }
      const ownIndex=ownSide==='cyan'?0:1;
      const own={...me,id:ownSide}, opponent={...target,id:sideIds[1-ownIndex]};
      const view={...state,tanks:ownIndex===0?[own,opponent]:[opponent,own],
        shots:state.shots.map(s=>({...s,owner:s.owner===index?ownIndex:1-ownIndex}))};
      return decide(view,ownSide);
    };
  };
}

export async function playRound(players, record = false, map = 'classic') {
  const freeForAll=players.length===3 || map===TRIAD_MAP.id;
  const arena=freeForAll?createFreeForAll(SEED,map):createArena(SEED,map);
  if (players.length!==arena.tanks.length) throw new Error(`Expected ${arena.tanks.length} players for ${map}`);
  const bots=await Promise.all(players.map(player => {
    const factory=freeForAll ? player.createFreeForAllBot ?? (player.createBot && adaptDuelBot(player.createBot)) : player.createBot;
    if (typeof factory!=='function') throw new Error(`${player.name} has no controller for ${map}`);
    return factory();
  }));
  if (bots.some(bot => typeof bot !== 'function')) throw new Error('Bot factory must return a decision function');
  const frames = [];
  function capture() {
    if (!record) return;
    const { walls, ...frame } = arena;
    frames.push(structuredClone(frame));
  }
  capture();
  while (!arena.result) {
    const actions = await Promise.all(bots.map(async (bot, i) => {
      try {
        if (!arena.tanks[i].hp) return normalize({});
        return normalize(await bot(structuredClone(arena), arena.tanks[i].id));
      } catch (error) {
        throw new Error(`${players[i].name} failed at tick ${arena.tick}: ${error.message}`, { cause: error });
      }
    }));
    step(arena, actions);
    capture();
    if (record && freeForAll && map==='megacity' && arena.tick%300===0) {
      console.log(`Megacity · ${players.map(player=>player.name).join(' / ')} · tick ${arena.tick}/${arena.tickLimit} · HP ${arena.tanks.map(tank=>tank.hp).join('-')}`);
    }
  }
  const winner = arena.result === 'draw' ? 'draw' : players[arena.tanks.findIndex(t=>t.id===arena.result)].name;
  return {
    map, mapName: map===TRIAD_MAP.id?TRIAD_MAP.name:MAPS.find(candidate => candidate.id === map).name,
    width: arena.width, height: arena.height, tickLimit: arena.tickLimit ?? TICK_LIMIT,
    players: players.map(player => player.name), winner,
    hp: arena.tanks.map(tank => tank.hp), ticks: arena.tick,
    ...(record ? { walls: arena.walls, frames } : {})
  };
}

function reportRound(round) {
  console.log(`${round.mapName} · ${round.players.join(' vs ')}: ${round.winner} · HP ${round.hp.join('-')} · ${round.ticks} ticks`);
}
function summarize(players, rounds) {
  const names=players.map(player=>player.name), score=names.map(()=>0), health=names.map(()=>0);
  for (const round of rounds) {
    const maxHP=Math.max(...round.hp), leaders=round.hp.filter(hp=>hp===maxHP).length;
    names.forEach((name,i)=>{
      const hp=round.hp[round.players.indexOf(name)];
      if (hp===maxHP) score[i]+=6/leaders;
      health[i]+=hp;
    });
  }
  const maxScore=Math.max(...score), maxHealth=Math.max(...health.filter((_,i)=>score[i]===maxScore));
  const leaders=names.filter((_,i)=>score[i]===maxScore && health[i]===maxHealth);
  const winner=leaders.length===1?leaders[0]:'draw', points=score.map(value=>value/6);
  console.log(`Total: ${names.map((name,i)=>`${name} ${Number(points[i].toFixed(2))}`).join(' · ')} · ${winner}`);
  return {names,rounds,points,health,winner,seed:SEED,rate:RATE};
}
async function playPair(first, second, record = false, maps = ['classic']) {
  const rounds=[];
  for (const map of maps) for (const players of [[first,second],[second,first]]) {
    const round=await playRound(players,record,map);
    rounds.push(round); reportRound(round);
  }
  return summarize([first,second],rounds);
}
async function playTriad(players,record=false,map=TRIAD_MAP.id) {
  const rounds=[];
  for (let i=0;i<players.length;i++) {
    const rotated=[...players.slice(i),...players.slice(0,i)];
    const round=await playRound(rotated,record,map);
    rounds.push(round); reportRound(round);
  }
  return summarize(players,rounds);
}

export function replayHTML(data, css) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ricochet Lab · Match Replay</title>
<style>${css}</style>
</head>
<body><main>
<header class="topbar">
  <div class="brand"><span class="brand-mark" aria-hidden="true">R</span><div><h1>Ricochet Lab</h1><p class="subtitle" id="details"></p></div></div>
  <div class="topbar-actions"><div class="replay-summary"><span id="total"></span><strong id="champion"></strong></div><button id="fullscreen" type="button">Fullscreen</button></div>
</header>
<div class="toolbar">
  <div class="controls" aria-label="Replay controls"><button class="primary" id="play">Play</button><label for="round">Round</label><button id="previous" aria-label="Previous round">‹</button><select id="round"></select><button id="next" aria-label="Next round">›</button><label for="speed">Speed</label><select id="speed"><option value="0.5">½×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select></div>
  <span class="mode">Replay</span>
</div>
<section class="stage" aria-label="Final replay">
  <div class="score${data.names.length===3?' ffa-score':''}">
    <div class="team" id="cyan-team" data-color="blue"><span class="team-marker" aria-hidden="true"></span><div><span class="team-name" id="cyan-name"></span><div class="team-detail"><span class="hp" id="cyan-hp"></span><span class="hp-value" id="cyan-value"></span></div></div></div>
    <div class="clock-box"><div class="clock" id="clock"></div><span class="tick" id="tick"></span></div>
    <div class="team team-right" id="amber-team" data-color="orange"><span class="team-marker" aria-hidden="true"></span><div><span class="team-name" id="amber-name"></span><div class="team-detail"><span class="hp" id="amber-hp"></span><span class="hp-value" id="amber-value"></span></div></div></div>
    ${data.names.length===3?'<div class="team" id="violet-team" data-color="violet"><span class="team-marker" aria-hidden="true"></span><div><span class="team-name" id="violet-name"></span><div class="team-detail"><span class="hp" id="violet-hp"></span><span class="hp-value" id="violet-value"></span></div></div></div>':''}
  </div>
  <div class="arena-wrap"><canvas id="board" width="1408" height="896" aria-label="Top-down arena replay with agent names"></canvas></div>
  <div class="timeline"><span id="elapsed">0.0s</span><input type="range" id="seek" min="0" max="1" value="0" aria-label="Seek replay"><span id="duration"></span></div>
  <div class="stage-bottom"><p id="status" role="status"></p><p class="map-info" id="map-info"></p></div>
</section>
<footer class="footer"><p class="arena-info">Rotated starting positions on each map · ${data.rate} simulation ticks/s · 3 HP</p></footer>
</main>
<script id="match-data" type="application/json">${JSON.stringify(data).replaceAll('<', '\u003c')}</script>
<script>
const TEAM_COLORS = ${JSON.stringify(TEAM_COLORS)};
${drawArena.toString()}
${fitArena.toString()}
${updateScoreboard.toString()}
${bindFullscreen.toString()}
const $ = id => document.getElementById(id);
const data = JSON.parse($('match-data').textContent);
const ctx = $('board').getContext('2d');
let roundIndex = 0, cursor = 0, timer = null;
$('details').textContent = data.names.join(' vs ') + ' · Seed ' + data.seed + ' · ' + data.rounds.length + ' rounds';
$('total').textContent = data.names.map((name,i) => name + ' ' + Number(data.points[i].toFixed(2))).join(' · ');
$('champion').textContent = data.winner === 'draw' ? 'Draw' : data.winner + ' wins';
for (let i = 0; i < data.rounds.length; i++) {
  const option = document.createElement('option');
  option.value = i;
  option.textContent = (i + 1) + ' · ' + data.rounds[i].mapName + ' · ' + data.rounds[i].players.join(' / ');
  $('round').append(option);
}
function pause() {
  clearInterval(timer); timer = null; $('play').textContent = cursor === data.rounds[roundIndex].frames.length-1 ? 'Replay' : 'Play';
}
function paint() {
  const round = data.rounds[roundIndex], frame = round.frames[cursor];
  // A competitor keeps their color when changing starting sides.
  const colors = round.players.map(name=>TEAM_COLORS[data.names.indexOf(name)]);
  drawArena(ctx, {...frame, walls:round.walls}, fitArena($('board'), frame), round.players, colors);
  updateScoreboard(frame.tanks, round.players, colors);
  const seconds = Math.max(0,Math.ceil((round.tickLimit-frame.tick)/data.rate));
  $('clock').textContent = String(Math.floor(seconds/60)).padStart(2,'0') + ':' + String(seconds%60).padStart(2,'0');
  $('tick').textContent = 'T' + String(frame.tick).padStart(3,'0');
  $('seek').value = cursor;
  $('elapsed').textContent = (frame.tick/data.rate).toFixed(1) + 's';
  $('duration').textContent = (round.ticks/data.rate).toFixed(1) + 's';
  $('map-info').textContent = round.mapName + ' · ' + round.width + ' × ' + round.height + ' · ' + round.walls.length + ' walls';
  $('status').textContent = cursor === round.frames.length-1 ? (round.winner === 'draw' ? 'Round ended in a draw' : round.winner + ' wins this round') + ' · HP ' + round.hp.join('–') : 'Round ' + (roundIndex+1) + ' of ' + data.rounds.length;
}
function selectRound(index) {
  pause(); roundIndex = index; cursor = 0; $('round').value = index;
  $('play').textContent = 'Play'; $('seek').max = data.rounds[index].frames.length-1;
  $('previous').disabled = index === 0; $('next').disabled = index === data.rounds.length-1; paint();
}
function play() {
  if (cursor >= data.rounds[roundIndex].frames.length-1) {cursor = 0; paint();}
  $('play').textContent = 'Pause';
  timer = setInterval(() => {
    cursor++; paint();
    if (cursor >= data.rounds[roundIndex].frames.length-1) pause();
  }, 1000/data.rate/Number($('speed').value));
}
$('play').addEventListener('click', () => timer === null ? play() : pause());
$('round').addEventListener('change', () => selectRound(Number($('round').value)));
$('previous').addEventListener('click', () => {if (roundIndex > 0) selectRound(roundIndex-1);});
$('next').addEventListener('click', () => {if (roundIndex < data.rounds.length-1) selectRound(roundIndex+1);});
$('seek').addEventListener('input', () => {cursor = Number($('seek').value); paint(); if (cursor >= data.rounds[roundIndex].frames.length-1) pause(); else if (timer === null) $('play').textContent = 'Play';});
$('speed').addEventListener('change', () => {if (timer !== null) {pause(); play();}});
bindFullscreen($('fullscreen'),paint);
selectRound(0);
</script></body></html>`;
}

async function main() {
  const [command, path, map = 'classic'] = process.argv.slice(2);
  if (command === 'train' && path) {
    const {decide:example}=await import('./bot-example.mjs');
    const maps = map === 'all' ? MAPS.map(item => item.id) : [map];
    if (maps.some(id => !MAPS.some(item => item.id === id))) throw new Error(`Unknown map: ${map}`);
    const bot = await loadBot(path, 'Candidate');
    const sparring = [
      { name: 'Chase', createBot: () => (state, side) => baseline(state, sideIds.indexOf(side), 'chase') },
      { name: 'Orbit', createBot: () => (state, side) => baseline(state, sideIds.indexOf(side), 'orbit') },
      { name: 'Example', createBot: () => example },
      { name: 'Idle', createBot: () => () => ({}) }
    ];
    for (const opponent of sparring) await playPair(bot, opponent, false, maps);
  } else if (command === 'train-ffa' && path) {
    const bot=await loadBot(path,'Candidate');
    const chase={name:'Chase',createFreeForAllBot:()=> (state,side)=>baseline(state,state.tanks.findIndex(t=>t.id===side))};
    const orbit={name:'Orbit',createFreeForAllBot:()=> (state,side)=>baseline(state,state.tanks.findIndex(t=>t.id===side),'orbit')};
    await playTriad([bot,chase,orbit],false,process.argv[4]??TRIAD_MAP.id);
  } else if (command === 'ffa-megacity-v2') {
    const args = process.argv.slice(3);
    const paths = { codex: 'bots/codex-megacity.mjs', agy: 'bots/agy-megacity.mjs', hermes: 'bots/hermes-megacity.mjs' };
    let outFile = 'ffa-megacity-v2-replay.html';
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--codex') paths.codex = args[++i];
      else if (args[i] === '--agy') paths.agy = args[++i];
      else if (args[i] === '--hermes') paths.hermes = args[++i];
      else if (args[i] === '--out') outFile = args[++i];
      else throw new Error(`Unknown option for ffa-megacity-v2: ${args[i]}`);
    }
    const players = await Promise.all([
      loadBot(paths.codex, 'Codex'),
      loadBot(paths.agy, 'AGY'),
      loadBot(paths.hermes, 'Hermes')
    ]);
    for (const player of players) {
      if (typeof player.createFreeForAllBot !== 'function') {
        throw new Error(`${player.name} V2 submission must export native createFreeForAllBot() (no 1v1 adapter allowed)`);
      }
    }
    const data = await playTriad(players, true, 'megacity');
    const css = await readFile(new URL('./spectator.css', import.meta.url), 'utf8');
    await writeFile(outFile, replayHTML(data, css));
    console.log(`Replay saved to ${outFile}`);
  } else if (command === 'ffa') {
    const players=await Promise.all([loadBot('bots/codex.mjs','Codex'),loadBot('bots/agy.mjs','AGY'),loadBot('bots/hermes.mjs','Hermes')]);
    const selectedMap=path??TRIAD_MAP.id;
    const data=await playTriad(players,true,selectedMap);
    const css=await readFile(new URL('./spectator.css',import.meta.url),'utf8');
    const output=selectedMap===TRIAD_MAP.id?'ffa-replay.html':`ffa-${selectedMap}-replay.html`;
    await writeFile(output,replayHTML(data,css));
    console.log(`Replay saved to ${output}`);
  } else if (command === 'final' || command === 'series' || command === 'duel') {
    if (command === 'duel' && !MAPS.some(item => item.id === path)) throw new Error(`Unknown map: ${path ?? '(missing)'}`);
    const codex = await loadBot('bots/codex.mjs', 'Codex');
    const agy = await loadBot('bots/agy.mjs', 'AGY');
    const maps = command === 'series' ? MAPS.map(item => item.id) : [command === 'duel' ? path : 'classic'];
    const data = await playPair(codex, agy, true, maps);
    const output = command === 'series' ? 'series-replay.html' : command === 'duel' ? `duel-${path}-replay.html` : 'final-replay.html';
    const css = await readFile(new URL('./spectator.css',import.meta.url),'utf8');
    await writeFile(output, replayHTML(data,css));
    console.log(`Replay saved to ${output}`);
  } else {
    console.log('Usage: node match.mjs train bots/<name>.mjs [map-id|all] | node match.mjs final | node match.mjs duel <map-id> | node match.mjs series | node match.mjs train-ffa bots/<name>.mjs [triad|megacity] | node match.mjs ffa [triad|megacity] | node match.mjs ffa-megacity-v2 [--codex p --agy p --hermes p --out file]');
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
