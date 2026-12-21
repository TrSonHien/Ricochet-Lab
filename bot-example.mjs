// Edit decide() or use its interface from a controller in any language.
const base = process.env.ARENA_URL || 'http://127.0.0.1:8787';
const clamp = x => Math.max(-1,Math.min(1,x));
export function decide(state, side) {
  const me = state.tanks.find(t=>t.id===side), other = state.tanks.find(t=>t.id!==side);
  const dx = other.x-me.x, dy = other.y-me.y, d = Math.hypot(dx,dy);
  const aim = Math.atan2(dy,dx);
  const wander = .48*Math.sin(state.tick/26);
  const err = a => Math.atan2(Math.sin(a-me.angle),Math.cos(a-me.angle));
  return {move:Math.abs(err(aim+wander))>.8 ? 0 : d<1.7 ? -.6 : .9,
    turn:clamp(err(aim+wander)/.18),fire:Math.abs(err(aim))<.24};
}
async function req(path, body, token) {
  const res = await fetch(base+path,body === undefined ? {signal:AbortSignal.timeout(5000)} : {
    method:'POST',headers:{'Content-Type':'application/json',...(token ? {Authorization:`Bearer ${token}`} : {})},
    body:JSON.stringify(body),signal:AbortSignal.timeout(5000)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${res.status}: ${data.error}`);
  return data;
}
const [{href}, arg] = [new URL(import.meta.url),process.argv[1]];
if (arg && href === (await import('node:url')).pathToFileURL(arg).href) {
  const args = process.argv.slice(2);
  const isDuel = args[0] === 'join';
  const side = isDuel ? args[2] : 'cyan';
  let id = args[1], token = process.env.ARENA_BOT_TOKEN, state;
  if (isDuel) {
    if (!/^[a-f0-9]{16}$/.test(id ?? '') || !['cyan','amber'].includes(side) || !token) throw new Error('Use: ARENA_BOT_TOKEN=… node bot-example.mjs join MATCH_ID cyan|amber');
    ({state} = await req(`/api/matches/${id}`));
  } else {
    const seed = Number(args[0] ?? 101);
    const map = args[1] ?? 'classic';
    const created = await req('/api/matches',{mode:'solo',seed,map,players:['Example','Orbit']});
    ({id,state} = created); token = created.tokens.cyan;
  }
  const path = `/api/matches/${id}`;
  console.log(`Match ${id} · watch at ${base}/?match=${id}`);
  while (!state.result) {
    const tick = state.tick;
    ({state} = await req(path+'/action',{tick,action:decide(state,side)},token));
    const until = Date.now()+15000;
    while (!state.result && state.tick === tick) {
      if (Date.now() > until) throw new Error('No action from the other bot within 15 seconds');
      await new Promise(resolve=>setTimeout(resolve,25));
      ({state} = await req(path));
    }
  }
  console.log(JSON.stringify({id,seed:state.seed,ticks:state.tick,result:state.result,hp:state.tanks.map(t=>t.hp)}));
}
