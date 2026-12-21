export const TEAM_COLORS = ['#067da5', '#bc6012', '#7552b8'];

// Match the physical aspect ratio while keeping the canvas sharp on desktops.
export function fitArena(canvas, model) {
  const unit = Math.min(128, 1920 / model.width);
  const width = Math.ceil(model.width * unit), height = Math.ceil(model.height * unit);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width; canvas.height = height;
  }
  return unit;
}

export function drawArena(ctx, model, unit, names = model.tanks.map(t => t.id), colors = TEAM_COLORS) {
  const {width,height,walls,tanks,shots} = model;
  const rect = ctx.canvas.getBoundingClientRect();
  const displayScale = Math.min(rect.width / ctx.canvas.width, rect.height / ctx.canvas.height) || 1;
  const pixel = 1 / displayScale;
  ctx.setTransform(unit,0,0,unit,0,0);
  ctx.fillStyle = '#fcfdfc'; ctx.fillRect(0,0,width,height);
  ctx.fillStyle = '#e6eaeb';
  for (let x=.5;x<width;x++) for (let y=.5;y<height;y++) ctx.fillRect(x-.012,y-.012,.024,.024);
  // Draw the physical wall rectangles exactly where the simulation places them.
  ctx.fillStyle = '#d7dfe1';
  for (const w of walls) ctx.fillRect(w.x+.045,w.y+.055,w.w,w.h);
  ctx.fillStyle = '#25343d';
  for (const w of walls) {
    ctx.fillRect(w.x,w.y,w.w,w.h);
    ctx.strokeStyle = '#50616c'; ctx.lineWidth = .018; ctx.strokeRect(w.x,w.y,w.w,w.h);
  }
  ctx.strokeStyle = '#25343d'; ctx.lineWidth = .065; ctx.strokeRect(.033,.033,width-.066,height-.066);
  for (const s of shots) {
    ctx.strokeStyle = colors[s.owner]; ctx.lineWidth = Math.max(.021, pixel/unit*1.15);
    ctx.globalAlpha = .48; ctx.beginPath(); ctx.moveTo(s.x,s.y); ctx.lineTo(s.x-s.vx,s.y-s.vy); ctx.stroke(); ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.fillStyle = '#20313e'; ctx.arc(s.x,s.y,Math.max(.037,pixel/unit*1.6),0,Math.PI*2); ctx.fill();
  }
  tanks.forEach((t,i) => {
    const color = colors[i];
    ctx.save(); ctx.translate(t.x,t.y);
    ctx.globalAlpha = t.hp ? 1 : .35;
    // A translucent locator ring makes tanks visible even on the largest map.
    ctx.beginPath(); ctx.strokeStyle = color; ctx.lineWidth = Math.max(.017,pixel/unit*1.1);
    ctx.arc(0,0,Math.max(.30,pixel/unit*9),0,Math.PI*2); ctx.globalAlpha *= .34; ctx.stroke();
    ctx.globalAlpha = t.hp ? 1 : .35; ctx.rotate(t.angle);
    ctx.fillStyle = '#20313e';
    ctx.fillRect(-.22,-.205,.43,.09); ctx.fillRect(-.22,.115,.43,.09);
    ctx.fillStyle = color; ctx.fillRect(-.18,-.112,.34,.224);
    ctx.fillRect(.02,-.036,.30,.072);
    ctx.fillStyle = '#e7f0f3'; ctx.beginPath(); ctx.arc(0,0,.063,0,Math.PI*2); ctx.fill();
    ctx.restore();
  });

  // Screen-space labels stay readable when the physical scale changes. Place
  // them outside tank bodies and away from one another whenever possible.
  ctx.setTransform(1,0,0,1,0,0);
  const labels = [], fontSize = 13 * pixel, padding = 5 * pixel, labelHeight = 26 * pixel;
  ctx.font = `700 ${fontSize}px Inter, Segoe UI, system-ui, sans-serif`;
  ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
  for (let i = 0; i < tanks.length; i++) {
    const tank = tanks[i], x = tank.x * unit, y = tank.y * unit;
    const text = String(names[i] ?? tank.id);
    const textWidth = Math.min(ctx.measureText(text).width, ctx.canvas.width - 4 * padding);
    const w = Math.max(47 * pixel, textWidth + padding * 2);
    const gap = Math.max(.32 * unit, 11 * pixel) + 4 * pixel;
    const candidates = [[x-w/2,y-gap-labelHeight],[x-w/2,y+gap],[x+gap,y-labelHeight/2],[x-gap-w,y-labelHeight/2]];
    const positions = candidates.map(([left,top]) => ({x:Math.max(2*pixel,Math.min(ctx.canvas.width-w-2*pixel,left)),y:Math.max(2*pixel,Math.min(ctx.canvas.height-labelHeight-2*pixel,top)),w,h:labelHeight}));
    const overlap = (a,b) => a.x < b.x+b.w+3*pixel && a.x+a.w+3*pixel > b.x && a.y < b.y+b.h+3*pixel && a.y+a.h+3*pixel > b.y;
    const clear = box => !labels.some(other => overlap(box,other)) && !tanks.some(t => {
      const r = Math.max(.24*unit,7*pixel), tx=t.x*unit, ty=t.y*unit;
      return overlap(box,{x:tx-r,y:ty-r,w:2*r,h:2*r});
    });
    const box = positions.find(clear) ?? positions.find(box => !labels.some(other => overlap(box,other))) ?? positions[0];
    labels.push(box);
    ctx.globalAlpha = tank.hp ? 1 : .68;
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = colors[i]; ctx.lineWidth = pixel;
    ctx.beginPath(); ctx.roundRect(box.x,box.y,box.w,box.h,4*pixel); ctx.fill(); ctx.stroke();
    ctx.fillStyle = colors[i]; ctx.fillText(text,box.x+box.w/2,box.y+9*pixel,textWidth);
    const pipWidth=10*pixel, pipGap=3*pixel, start=box.x+box.w/2-(3*pipWidth+2*pipGap)/2;
    for (let hp=0;hp<3;hp++) {
      ctx.fillStyle = hp<tank.hp ? colors[i] : '#d8e0e4';
      ctx.fillRect(start+hp*(pipWidth+pipGap),box.y+19*pixel,pipWidth,3*pixel);
    }
    ctx.globalAlpha = 1;
  }
}

export function updateScoreboard(tanks, names, colors = TEAM_COLORS) {
  for (let i=0;i<tanks.length;i++) {
    const {id,hp} = tanks[i];
    document.getElementById(id+'-team').style.setProperty('--team',colors[i]);
    document.getElementById(id+'-name').textContent = names[i];
    document.getElementById(id+'-value').textContent = `${hp} / 3`;
    const health = document.getElementById(id+'-hp');
    if (!health.children.length) for (let j=0;j<3;j++) health.append(document.createElement('i'));
    for (let j=0;j<3;j++) health.children[j].classList.toggle('active',j<hp);
    health.setAttribute('aria-label',`${hp} health out of 3`);
  }
}

export function bindFullscreen(button, paint) {
  button.hidden = !document.fullscreenEnabled;
  button.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      button.textContent = 'Fullscreen unavailable';
    }
  });
  document.addEventListener('fullscreenchange', () => {
    button.textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
    paint();
  });
  window.addEventListener('resize',paint);
}
