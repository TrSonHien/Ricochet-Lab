import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createServer } from './server.mjs';

test('duel API waits for both authenticated, valid actions and hides their tokens', async () => {
  const server = createServer().listen(0,'127.0.0.1');
  await once(server,'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, token = '', headers = {}) => fetch(base+path, {method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,...headers},body:JSON.stringify(body)});
  try {
    assert.equal((await fetch(base+'/health')).status, 200);
    assert.equal((await fetch(base+'/?match=0123456789abcdef')).status, 200);
    assert.equal((await fetch(base+'/render.mjs')).status, 200);
    assert.equal((await fetch(base+'/maps.mjs')).status, 200);
    assert.equal((await fetch(base+'/spectator.css')).status, 200);
    assert.equal((await post('/api/matches',{players:['Valid','']})).status,400);
    const {maps} = await (await fetch(base+'/api/maps')).json();
    assert.ok(maps.some(map => map.id === 'megacity' && map.width === 34));
    assert.equal((await post('/api/matches',{mode:'duel',map:'unknown'})).status,400);
    const custom = await (await post('/api/matches',{mode:'duel',seed:101,map:'megacity',players:['Codex','AGY']})).json();
    assert.equal(custom.state.map,'megacity');
    assert.equal(custom.state.width,34);
    assert.equal(custom.state.tickLimit,2400);
    assert.deepEqual(custom.players,['Codex','AGY']);
    const customObservation = await (await fetch(base+'/api/matches/'+custom.id)).json();
    assert.deepEqual(customObservation.players,['Codex','AGY']);
    const customReplay = await (await fetch(base+'/api/matches/'+custom.id+'/replay')).json();
    assert.equal(customReplay.frames[0].map,'megacity');
    assert.deepEqual(customReplay.players,['Codex','AGY']);
    assert.equal((await post('/api/matches',{mode:'duel'},'',{Origin:'https://external.example'})).status, 403);
    const created = await post('/api/matches',{mode:'duel',seed:101});
    assert.equal(created.status, 201);
    const {id,tokens,state} = await created.json();
    assert.equal(state.tick,0);
    const path = '/api/matches/'+id;
    const act = (body,token) => post(path+'/action',body,token);
    assert.equal((await act({tick:0,action:{move:1}},'wrong')).status,401);
    assert.equal((await act({tick:0,action:{move:2}},tokens.cyan)).status,400);
    assert.equal((await act({tick:1,action:{}},tokens.cyan)).status,409);
    assert.equal((await act({tick:0,action:{move:1}},tokens.cyan)).status,202);
    assert.equal((await act({tick:0,action:{}},tokens.cyan)).status,409);
    const watched = await (await fetch(base+path)).text();
    assert.equal(JSON.parse(watched).state.tick,0);
    assert.ok(!watched.includes(tokens.cyan) && !watched.includes(tokens.amber));
    const amber = await act({tick:0,action:{move:1}},tokens.amber);
    assert.equal(amber.status,200);
    const advanced = await amber.json();
    assert.equal(advanced.state.tick,1);
    assert.ok(advanced.state.tanks[0].x > 1 && advanced.state.tanks[1].x < 10);
    const replay = await (await fetch(base+path+'/replay')).json();
    assert.deepEqual(replay.frames.map(f => f.tick),[0,1]);
    assert.equal((await fetch(base+'/server.mjs')).status,404);
  } finally { server.close(); await once(server,'close'); }
});

test('an external bot can finish a solo match without a second API client', async () => {
  const server = createServer().listen(0,'127.0.0.1');
  await once(server,'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, token = '') => fetch(base+path, {method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify(body)});
  try {
    const {id,tokens} = await (await post('/api/matches',{mode:'solo',seed:101})).json();
    assert.equal(tokens.amber,undefined);
    let tick = 0, result = null;
    while (tick < 600 && result === null) {
      const resp = await post(`/api/matches/${id}/action`,{tick,action:{fire:true}},tokens.cyan);
      assert.equal(resp.status,200);
      ({state:{tick,result}} = await resp.json());
    }
    assert.ok(['cyan','amber','draw'].includes(result));
    assert.equal((await post(`/api/matches/${id}/action`,{tick,action:{}},tokens.cyan)).status,409);
  } finally { server.close(); await once(server,'close'); }
});
