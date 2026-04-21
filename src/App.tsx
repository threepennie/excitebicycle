import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

const W = 960
const H = 540
const TRACK_LENGTH = 9800
const SEGMENT = 20
const TRACK_POINTS = Math.floor(TRACK_LENGTH / SEGMENT) + 2
const BASE_Y = 390
const DEBUG_LOG_LIMIT = 10

type Dust = { x:number; y:number; vx:number; vy:number; life:number; maxLife:number }
type Burst = { x:number; y:number; text:string; life:number; maxLife:number; vy:number }
type Coolant = { x:number; height:number; yOffset:number; radius:number; value:number; bob:number; taken:boolean }
type Rival = { x:number; y:number; vx:number; vy:number; angle:number; onGround:boolean; color:string; seed:number; aggression:number; jumpsRemaining:number; crashTimer:number; crashed:boolean; rivalBias:number; crashSpin:number; crashPose:number }
type Rider = { x:number; y:number; vx:number; vy:number; angle:number; angularVel:number; onGround:boolean; crashed:boolean; crashTimer:number; heat:number; boosting:boolean; airborneBoostReady:boolean; justLaunchedTimer:number; jumpsRemaining:number; jumpPressedLastFrame:boolean; airtime:number; jumpStartY:number; peakHeight:number; lastLandingText:string; lastLandingTimer:number; crashSpin:number; crashVisualTimer:number; crashPose:number; rivalPressure:number }
type InputSnapshot = { accelerate:boolean; brake:boolean; jump:boolean; lean:number; start:boolean; pad:boolean; keys:string[] }
type DebugEntry = { level:'info'|'warn'|'error'; message:string }
type SelfTestResult = { name:string; ok:boolean; detail?:string }
type SelfTestSummary = { ok:boolean; passed:number; total:number; results:SelfTestResult[] }
type World = {
  elapsed:number; cameraX:number; gameStarted:boolean; finished:boolean; finishTime:number;
  rider:Rider; rivals:Rival[]; dust:Dust[]; coolants:Coolant[]; landingBursts:Burst[];
  audioUnlocked:boolean; muted:boolean; padConnected:boolean; padLabel:string;
  loopError:string|null; loopStopped:boolean; fps:number; frameCount:number; bestTime:number;
  debugVisible:boolean; debugLog:DebugEntry[]; lastError:string; lastInputSnapshot:InputSnapshot|null; selfTestSummary:SelfTestSummary|null;
}
type AudioSystem = { unlock:()=>void; setMuted:(muted:boolean)=>void; updateEngine:(r:Rider, muted:boolean)=>void; destroy:()=>void } | null

const clamp = (v:number,min:number,max:number)=>Math.max(min,Math.min(max,v))
function normalizeAngle(a:number){ let v=a; while(v>Math.PI)v-=Math.PI*2; while(v<-Math.PI)v+=Math.PI*2; return v }

function buildTrack(){
  const heights = new Array<number>(TRACK_POINTS).fill(0)
  const ramps = [
    { start: 500, width: 180, height: 32 }, { start: 1080, width: 220, height: 45 }, { start: 1710, width: 150, height: 28 },
    { start: 2320, width: 260, height: 60 }, { start: 3200, width: 180, height: 35 }, { start: 3980, width: 240, height: 52 },
    { start: 4840, width: 180, height: 40 }, { start: 5480, width: 210, height: 65 }, { start: 6260, width: 260, height: 42 },
    { start: 6980, width: 220, height: 58 }, { start: 7560, width: 180, height: 36 }, { start: 8120, width: 280, height: 70 },
    { start: 8940, width: 220, height: 52 }, { start: 9440, width: 180, height: 44 },
  ]
  const rollers = [
    { start: 1450, width: 340, height: 14, waves: 3 }, { start: 2760, width: 420, height: 11, waves: 4 },
    { start: 5900, width: 360, height: 15, waves: 3 }, { start: 8650, width: 380, height: 13, waves: 4 },
  ]
  const plateaus = [ { start: 3520, width: 240, height: 26 }, { start: 7340, width: 280, height: 20 } ]
  const pits = [ { start: 2080, width: 170, depth: 18 }, { start: 4420, width: 210, depth: 20 }, { start: 6760, width: 190, depth: 16 }, { start: 9180, width: 180, depth: 18 } ]
  for(let i=0;i<TRACK_POINTS;i++){
    const x=i*SEGMENT
    let y=0
    y += Math.sin(i*0.17)*2
    y += Math.sin(i*0.041)*4
    for(const r of ramps){ if(x>=r.start && x<=r.start+r.width){ const t=(x-r.start)/r.width; y -= Math.sin(t*Math.PI)*r.height } }
    for(const rr of rollers){ if(x>=rr.start && x<=rr.start+rr.width){ const t=(x-rr.start)/rr.width; y -= Math.sin(t*Math.PI*rr.waves)*rr.height } }
    for(const p of plateaus){ if(x>=p.start && x<=p.start+p.width){ const edge=Math.min(1,Math.min((x-p.start)/60,(p.start+p.width-x)/60)); y -= p.height*Math.max(0,edge) } }
    for(const p of pits){ if(x>=p.start && x<=p.start+p.width){ const t=(x-p.start)/p.width; y += Math.sin(t*Math.PI)*p.depth } }
    heights[i]=y
  }
  return { heights, features:{rollers,pits} }
}
const TRACK_DATA = buildTrack()
const trackY = (x:number)=>{ const cx=clamp(x,0,TRACK_LENGTH); const i=clamp(Math.floor(cx/SEGMENT),0,TRACK_POINTS-2); const t=(cx-i*SEGMENT)/SEGMENT; return BASE_Y + TRACK_DATA.heights[i]*(1-t)+TRACK_DATA.heights[i+1]*t }
const trackSlope = (x:number)=>Math.atan2(trackY(x+2)-trackY(x-2),4)

function makeCoolants():Coolant[]{
  const specs=[640,1180,1260,1850,2470,2550,3380,4120,4200,5010,5670,5750,6440,6520,7210,7300,8040,8470,8560,9230,9580]
  const hs=[40,72,122,54,96,146,58,88,138,70,105,155,62,124,76,148,68,98,152,82,118]
  return specs.map((x,i)=>({x,height:hs[i],yOffset:16+(i%3)*6,radius:16,value:26+(i%4)*6,bob:Math.random()*Math.PI*2,taken:false}))
}
function makeRival(x:number,color:string):Rival{ return {x,y:trackY(x),vx:150+Math.random()*35,vy:0,angle:0,onGround:true,color,seed:Math.random()*1000,aggression:0.9+Math.random()*0.3,jumpsRemaining:2+Math.floor(Math.random()*2),crashTimer:0,crashed:false,rivalBias:Math.random()*0.3,crashSpin:0,crashPose:0} }
function createInitialWorld():World{ return { elapsed:0,cameraX:0,gameStarted:false,finished:false,finishTime:0,rider:{x:80,y:trackY(80),vx:0,vy:0,angle:0,angularVel:0,onGround:true,crashed:false,crashTimer:0,heat:0,boosting:false,airborneBoostReady:false,justLaunchedTimer:0,jumpsRemaining:3,jumpPressedLastFrame:false,airtime:0,jumpStartY:trackY(80),peakHeight:0,lastLandingText:'',lastLandingTimer:0,crashSpin:0,crashVisualTimer:0,crashPose:0,rivalPressure:0},rivals:[makeRival(350,'#2476ff'),makeRival(650,'#e94f37'),makeRival(980,'#34c759')],dust:[],coolants:makeCoolants(),landingBursts:[],audioUnlocked:false,muted:false,padConnected:false,padLabel:'Joypad未検出',loopError:null,loopStopped:false,fps:60,frameCount:0,bestTime:0,debugVisible:true,debugLog:[],lastError:'',lastInputSnapshot:null,selfTestSummary:null } }

function pushLog(world:World, level:DebugEntry['level'], message:string){
  const entry={level,message:`[${new Date().toLocaleTimeString()}] ${message}`}
  world.debugLog.unshift(entry)
  world.debugLog=world.debugLog.slice(0,DEBUG_LOG_LIMIT)
  if(level==='error') world.lastError=message
  if(level==='error') console.error(message); else if(level==='warn') console.warn(message); else console.log(message)
}

function spawnDust(world:World, x:number, y:number, strength=1){ for(let i=0;i<2+Math.floor(strength*2);i++) world.dust.push({x,y,vx:-20-Math.random()*40,vy:-20-Math.random()*10,life:0.4+Math.random()*0.4,maxLife:0.8}) }
function spawnLandingBurst(world:World,x:number,y:number,text:string,strength=1){ world.landingBursts.push({x,y,text,life:0.9,maxLife:0.9,vy:-28-strength*10}); for(let i=0;i<8+Math.floor(strength*3);i++) world.dust.push({x,y,vx:(Math.random()-0.5)*(70+strength*25),vy:-20-Math.random()*(40+strength*15),life:0.35+Math.random()*0.35,maxLife:0.7}) }

function evaluateLandingBonus(r:Pick<Rider,'peakHeight'|'angle'>, slope:number, impact:number){
  const h=r.peakHeight; const angleDiff=Math.abs(normalizeAngle(r.angle-slope))
  if(h<90 || impact>320 || angleDiff>0.42) return 0
  if(h>=180 && angleDiff<0.16 && impact<220) return 30
  if(h>=130 && angleDiff<0.24 && impact<260) return 20
  return 12
}

function updateCoolantPickups(world:World, dt:number){
  const r=world.rider
  for(const c of world.coolants){
    if(c.taken) continue
    c.bob += dt*3.2
    const cy=trackY(c.x)-c.height-Math.sin(c.bob)*c.yOffset
    const dx=r.x-c.x, dy=(r.y-22)-cy, rr=c.radius+30
    if(dx*dx+dy*dy<rr*rr){
      c.taken=true
      r.heat=Math.max(0,r.heat-c.value)
      for(let i=0;i<10;i++) world.dust.push({x:c.x,y:cy,vx:(Math.random()-0.5)*90,vy:-40-Math.random()*70,life:0.45+Math.random()*0.35,maxLife:0.8})
    }
  }
}

function crashRider(world:World){
  const r=world.rider
  r.crashed=true; r.crashTimer=1; r.vx=0; r.vy=0; r.angularVel=0; r.airborneBoostReady=false; r.justLaunchedTimer=0; r.crashSpin=(Math.random()-0.5)*0.7; r.crashVisualTimer=0; r.crashPose=0
  spawnDust(world,r.x,r.y,3); spawnLandingBurst(world,r.x,r.y-10,'WIPEOUT',1.4)
}

function updateRider(world:World, dt:number, input:InputSnapshot){
  const r=world.rider
  if(!world.gameStarted){ if(input.start) world.gameStarted=true; return }
  if(world.finished) return
  world.elapsed += dt
  const jumpJustPressed=input.jump && !r.jumpPressedLastFrame
  r.jumpPressedLastFrame=input.jump
  if(r.lastLandingTimer>0) r.lastLandingTimer -= dt
  const nearestRivalGap = world.rivals.length ? Math.min(...world.rivals.map(rv=>Math.abs(rv.x-r.x))) : 9999
  r.rivalPressure = nearestRivalGap < 180 ? 1 : 0

  if(r.crashed){
    r.crashTimer -= dt; r.crashVisualTimer += dt; r.vx=0; r.vy=0; r.angularVel=0; r.crashSpin += 8.5*dt; r.crashPose = Math.sin(r.crashVisualTimer*22)*0.55
    r.angle += (trackSlope(r.x)+r.crashPose-r.angle)*0.18
    r.y = trackY(r.x) - Math.abs(Math.sin(r.crashVisualTimer*18))*8
    if(r.crashTimer<=0){ r.crashed=false; r.angle=trackSlope(r.x); r.angularVel=0; r.y=trackY(r.x); r.vy=0; r.vx=0; r.airborneBoostReady=false; r.justLaunchedTimer=0; r.jumpsRemaining=3; r.airtime=0; r.jumpStartY=r.y; r.peakHeight=0; r.crashSpin=0; r.crashVisualTimer=0; r.crashPose=0 }
  } else {
    const accel=input.accelerate?205:0, brake=input.brake?230:0, drag=r.onGround?14:1.8
    if(input.accelerate && r.heat<100){ r.vx += accel*dt; r.heat += 24*dt; r.boosting=true } else { r.boosting=false; r.heat -= 20*dt }
    if(input.brake) r.vx -= brake*dt
    if(r.heat>=100){ r.heat=100; r.vx -= 90*dt }
    r.heat = Math.max(0,r.heat)
    r.vx -= drag*dt
    r.vx = clamp(r.vx,0,360)
    r.angularVel += input.lean*8.2*dt
    r.angle += input.lean*1.9*dt
    if(jumpJustPressed && r.jumpsRemaining>0){
      const jumpIndex=4-r.jumpsRemaining
      const jumpPower=[270,245,220][jumpIndex] ?? 205
      r.vy = Math.min(r.vy,0)
      r.vy -= jumpPower
      if(r.onGround){ r.jumpStartY=trackY(r.x); r.peakHeight=0; r.airtime=0 }
      r.onGround=false; r.airborneBoostReady=false; r.justLaunchedTimer=0; r.jumpsRemaining -= 1
      spawnDust(world,r.x-6,r.y+10,1.4+jumpIndex*0.25)
    }
  }

  const prevGrounded=r.onGround, slopeBefore=trackSlope(r.x), launchAssist=Math.max(0,-slopeBefore)
  r.vy += 360*dt; r.x += r.vx*dt; r.y += r.vy*dt; r.angle += r.angularVel*dt; r.angularVel *= r.onGround?0.72:0.985
  const groundY=trackY(r.x), slope=trackSlope(r.x)
  if(prevGrounded && r.y < groundY-4){ r.onGround=false; r.airborneBoostReady=true; r.justLaunchedTimer=0.16; r.jumpStartY=trackY(r.x); r.peakHeight=0; r.airtime=0; r.vy -= Math.max(0,r.vx-120)*(0.24+launchAssist*0.85) }
  if(!r.onGround){ r.airtime += dt; r.peakHeight=Math.max(r.peakHeight,Math.max(0,r.jumpStartY-r.y)) }
  if(!r.onGround && r.justLaunchedTimer>0){ r.justLaunchedTimer -= dt; if(input.accelerate && r.airborneBoostReady) r.vy -= 220*dt }

  if(r.y >= groundY){
    const impact=Math.abs(r.vy)
    r.y=groundY; r.onGround=true; r.airborneBoostReady=false; r.justLaunchedTimer=0; r.vy=0; r.jumpsRemaining=3
    const diff=normalizeAngle(r.angle-slope)
    if(Math.abs(diff)>1.08 || impact>360){ crashRider(world) }
    else {
      r.angle += (slope-r.angle)*0.22
      const landingBonus=evaluateLandingBonus(r,slope,impact)
      if(landingBonus>0){ r.heat=Math.max(0,r.heat-landingBonus); r.lastLandingText=`SMOOTH LANDING -${landingBonus}`; r.lastLandingTimer=0.95; spawnLandingBurst(world,r.x,r.y-18,r.lastLandingText,landingBonus/12) }
      if(impact>60 || r.vx>60) spawnDust(world,r.x-8,r.y+12,Math.min(2.5,impact/90))
      r.airtime=0; r.peakHeight=0; r.jumpStartY=r.y
    }
  } else r.onGround=false

  updateCoolantPickups(world,dt)
  if(r.x>=TRACK_LENGTH && !world.finished){ world.finished=true; world.finishTime=world.elapsed; if(!world.bestTime || world.finishTime<world.bestTime){ world.bestTime=world.finishTime; window.localStorage.setItem('excite_clone_best',String(world.bestTime)) } }
  world.cameraX = Math.max(0, Math.min(TRACK_LENGTH - W*0.55, r.x - 180))
}

function updateRivals(world:World, dt:number){
  if(!world.gameStarted || world.finished) return
  const player=world.rider
  for(const b of world.rivals){
    const slope=trackSlope(b.x), gapToPlayer=player.x-b.x, catchup=gapToPlayer>0?Math.min(55,gapToPlayer*0.07):Math.max(-20,gapToPlayer*0.03), pressureBonus=Math.abs(gapToPlayer)<220?20:0
    const base=205 + Math.sin(world.elapsed*(0.9+b.rivalBias)+b.seed)*18 + catchup + pressureBonus
    if(b.crashed){ b.crashTimer-=dt; b.vx=Math.max(0,b.vx-180*dt); b.angle += 4.5*dt; b.y=trackY(b.x)-Math.abs(Math.sin(b.crashTimer*18))*6; if(b.crashTimer<=0){ b.crashed=false; b.angle=trackSlope(b.x); b.vy=0; b.jumpsRemaining=2+Math.floor(b.aggression*1.2) } continue }
    b.vx += (base-b.vx)*0.65*dt; b.vx=Math.max(155,Math.min(315+b.aggression*20,b.vx))
    const localSlope=trackSlope(b.x+16), steepness=Math.abs(localSlope)
    if(b.onGround && localSlope<-0.12 && b.vx>205 && b.jumpsRemaining>0){ b.vy -= 170+b.aggression*18; b.onGround=false; b.jumpsRemaining -= 1 }
    if(!b.onGround && b.y<trackY(b.x)-30 && b.jumpsRemaining>0 && steepness<0.16 && gapToPlayer>-120){ b.vy -= 95*dt*60; b.jumpsRemaining -= 1 }
    b.vy += 420*dt; b.x += b.vx*dt; b.y += b.vy*dt; b.angle += ((slope+Math.sin(world.elapsed*3+b.seed)*0.04)-b.angle)*0.22
    const gy=trackY(b.x), landingSlope=trackSlope(b.x)
    if(b.y>=gy){ const impact=Math.abs(b.vy); b.y=gy; b.vy=0; b.onGround=true; b.angle += (landingSlope-b.angle)*0.3; b.jumpsRemaining=2+Math.floor(b.aggression*1.2); if(impact>260 && Math.abs(normalizeAngle(b.angle-landingSlope))>0.72){ b.crashed=true; b.crashTimer=0.75; spawnDust(world,b.x,gy,2.2) } else if(impact>70 || b.vx>180) spawnDust(world,b.x-4,gy+8,1+impact/180) } else b.onGround=false
    if(Math.abs(gapToPlayer)<75) b.vx += Math.sign(gapToPlayer || 1)*6*dt
    if(b.x>TRACK_LENGTH+400) b.x -= TRACK_LENGTH+800
  }
}

function updateDust(world:World, dt:number){
  for(let i=world.dust.length-1;i>=0;i--){ const p=world.dust[i]; p.life-=dt; p.x+=p.vx*dt; p.y+=p.vy*dt; p.vx*=0.98; p.vy += 24*dt; if(p.life<=0) world.dust.splice(i,1) }
  for(let i=world.landingBursts.length-1;i>=0;i--){ const b=world.landingBursts[i]; b.life-=dt; b.y += b.vy*dt; if(b.life<=0) world.landingBursts.splice(i,1) }
}

function runSelfTests():SelfTestSummary{
  const results:SelfTestResult[]=[]
  const test=(name:string, fn:()=>void)=>{ try{ fn(); results.push({name,ok:true}) } catch(e){ results.push({name,ok:false,detail:e instanceof Error?e.message:String(e)}) } }
  const assert=(cond:unknown, msg:string)=>{ if(!cond) throw new Error(msg) }
  test('track is generated',()=>{ assert(Array.isArray(TRACK_DATA.heights),'track should be an array'); assert(TRACK_DATA.heights.length===TRACK_POINTS,'track length should match TRACK_POINTS') })
  test('track helpers are finite',()=>{ assert(Number.isFinite(trackY(0)),'trackY(0) finite'); assert(Number.isFinite(trackY(TRACK_LENGTH)),'trackY(end) finite'); assert(Number.isFinite(trackSlope(100)),'trackSlope finite') })
  test('normalizeAngle stays in range',()=>{ assert(normalizeAngle(Math.PI*3)<=Math.PI,'upper'); assert(normalizeAngle(-Math.PI*3)>=-Math.PI,'lower') })
  test('landing bonus positive on clean landing',()=>{ assert(evaluateLandingBonus({peakHeight:200,angle:0},0,180)>0,'bonus') })
  test('landing bonus zero on low landing',()=>{ assert(evaluateLandingBonus({peakHeight:40,angle:0},0,100)===0,'no bonus') })
  test('coolants exist',()=>{ const c=makeCoolants(); assert(c.length>0,'coolants'); assert(c.every(v=>Number.isFinite(v.x)&&v.radius>0),'valid') })
  test('track features exist',()=>{ assert(TRACK_DATA.features.rollers.length>0,'rollers'); assert(TRACK_DATA.features.pits.length>0,'pits') })
  test('rival base speed is fast enough',()=>{ assert(makeRival(100,'#fff').vx>=150,'rival speed') })
  test('world reset shape is valid',()=>{ const w=createInitialWorld(); assert(w.rider.x===80,'spawn'); assert(w.rivals.length===3,'rivals'); assert(w.coolants.length>0,'coolants') })
  test('step without start keeps elapsed at zero',()=>{ const w=createInitialWorld(); updateRider(w,0.016,{accelerate:false,brake:false,jump:false,lean:0,start:false,pad:false,keys:[]}); assert(w.elapsed===0,'elapsed') })
  test('clamp keeps values in range',()=>{ assert(clamp(5,0,3)===3,'high'); assert(clamp(-2,0,3)===0,'low') })
  test('trackY clamps out-of-range x',()=>{ assert(Number.isFinite(trackY(-100)),'neg'); assert(Number.isFinite(trackY(TRACK_LENGTH+100)),'overflow') })
  test('starting input flips gameStarted',()=>{ const w=createInitialWorld(); updateRider(w,0.016,{accelerate:false,brake:false,jump:false,lean:0,start:true,pad:false,keys:[]}); assert(w.gameStarted===true,'start') })
  test('render helpers can be called with a real canvas',()=>{ const c=document.createElement('canvas'); c.width=W; c.height=H; const ctx=c.getContext('2d'); assert(ctx,'2d'); renderWorld(ctx as CanvasRenderingContext2D, createInitialWorld()) })
  const failed=results.filter(r=>!r.ok)
  return {ok:failed.length===0,passed:results.length-failed.length,total:results.length,results}
}

function createAudioSystem(onInfo:(m:string)=>void, onWarn:(m:string)=>void):AudioSystem{
  const AudioCtx=(window as Window & {AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext}).AudioContext || (window as Window & {AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext}).webkitAudioContext
  if(!AudioCtx){ onWarn('AudioContext unavailable'); return null }
  const ctxAudio=new AudioCtx()
  const master=ctxAudio.createGain(); master.gain.value=0.16; master.connect(ctxAudio.destination)
  const engineGain=ctxAudio.createGain(); engineGain.gain.value=0; engineGain.connect(master)
  const engineOsc=ctxAudio.createOscillator(); engineOsc.type='sawtooth'; engineOsc.frequency.value=80; engineOsc.connect(engineGain); engineOsc.start()
  const engineBuzz=ctxAudio.createOscillator(); engineBuzz.type='square'; engineBuzz.frequency.value=40; const engineBuzzGain=ctxAudio.createGain(); engineBuzzGain.gain.value=0; engineBuzz.connect(engineBuzzGain); engineBuzzGain.connect(master); engineBuzz.start()
  const musicBus=ctxAudio.createGain(); musicBus.gain.value=0.1; musicBus.connect(master)
  const noiseBuffer=ctxAudio.createBuffer(1, ctxAudio.sampleRate*0.3, ctxAudio.sampleRate); const noiseData=noiseBuffer.getChannelData(0); for(let i=0;i<noiseData.length;i++) noiseData[i]=Math.random()*2-1
  const music={step:0,nextNoteTime:0,tempo:168,melody:[76,79,83,79,74,76,79,71,72,76,79,76,71,74,76,67],bass:[40,40,43,43,36,36,38,38,41,41,43,43,35,35,38,38],drums:[1,0,1,0,1,1,0,1,1,0,1,0,1,1,0,1]}
  const midiToFreq=(m:number)=>440*Math.pow(2,(m-69)/12)
  function playTone(freq:number,start:number,duration:number,type:OscillatorType,gainValue:number){ const osc=ctxAudio.createOscillator(); const gain=ctxAudio.createGain(); osc.type=type; osc.frequency.setValueAtTime(freq,start); gain.gain.setValueAtTime(0.0001,start); gain.gain.linearRampToValueAtTime(gainValue,start+0.005); gain.gain.exponentialRampToValueAtTime(0.0001,start+duration); osc.connect(gain); gain.connect(musicBus); osc.start(start); osc.stop(start+duration+0.02) }
  function playNoise(start:number,duration:number,gainValue:number){ const src=ctxAudio.createBufferSource(); src.buffer=noiseBuffer; const filter=ctxAudio.createBiquadFilter(); filter.type='highpass'; filter.frequency.value=1200; const gain=ctxAudio.createGain(); gain.gain.setValueAtTime(gainValue,start); gain.gain.exponentialRampToValueAtTime(0.0001,start+duration); src.connect(filter); filter.connect(gain); gain.connect(musicBus); src.start(start); src.stop(start+duration) }
  function scheduleMusic(muted:boolean){ if(muted) return; while(music.nextNoteTime < ctxAudio.currentTime+0.18){ const beat=60/music.tempo/2; const idx=music.step%music.melody.length; playTone(midiToFreq(music.melody[idx]),music.nextNoteTime,beat*0.9,'square',0.055); playTone(midiToFreq(music.bass[idx]),music.nextNoteTime,beat*0.95,'triangle',0.045); if(music.drums[idx]) playNoise(music.nextNoteTime,beat*0.08,0.03); if(idx%4===2) playNoise(music.nextNoteTime+beat*0.5,beat*0.05,0.02); music.nextNoteTime += beat; music.step += 1 } }
  onInfo('Audio system created')
  return { unlock(){ if(ctxAudio.state==='suspended') void ctxAudio.resume(); music.nextNoteTime=Math.max(ctxAudio.currentTime+0.05,music.nextNoteTime||0) }, setMuted(muted:boolean){ master.gain.setTargetAtTime(muted?0.0001:0.16,ctxAudio.currentTime,0.03) }, updateEngine(rider:Rider, muted:boolean){ const speedRatio=rider.vx/360; const targetFreq=72+speedRatio*140+(rider.boosting?18:0); const buzzFreq=28+speedRatio*65; const targetGain=!rider.crashed?0.02+speedRatio*0.11+(rider.boosting?0.02:0):0.008; engineOsc.frequency.setTargetAtTime(targetFreq,ctxAudio.currentTime,0.03); engineBuzz.frequency.setTargetAtTime(buzzFreq,ctxAudio.currentTime,0.03); engineGain.gain.setTargetAtTime(muted?0.0001:targetGain,ctxAudio.currentTime,0.04); engineBuzzGain.gain.setTargetAtTime(muted?0.0001:targetGain*0.42,ctxAudio.currentTime,0.04); scheduleMusic(muted) }, destroy(){ try{engineOsc.stop()}catch{} try{engineBuzz.stop()}catch{} void ctxAudio.close().catch(()=>undefined) } }
}

function drawCloud(ctx:CanvasRenderingContext2D,x:number,y:number,s:number){ ctx.beginPath(); ctx.arc(x,y,18*s,0,Math.PI*2); ctx.arc(x+22*s,y-8*s,22*s,0,Math.PI*2); ctx.arc(x+48*s,y,18*s,0,Math.PI*2); ctx.fill() }
function drawSky(ctx:CanvasRenderingContext2D,cameraX:number){ const grad=ctx.createLinearGradient(0,0,0,H); grad.addColorStop(0,'#7fd4ff'); grad.addColorStop(1,'#cceeff'); ctx.fillStyle=grad; ctx.fillRect(0,0,W,H); ctx.fillStyle='rgba(255,255,255,0.85)'; for(let i=0;i<6;i++){ const x=(i*210 - (cameraX*0.2)%1200 + 1200)%1200 - 80; const y=60+(i%3)*28; drawCloud(ctx,x,y,1+(i%2)*0.15) } }
function drawSign(ctx:CanvasRenderingContext2D,x:number,y:number){ ctx.fillStyle='#f7f7f7'; ctx.fillRect(x,y,18,8); ctx.fillStyle='#444'; ctx.fillRect(x+6,y+8,4,20) }
function drawBackground(ctx:CanvasRenderingContext2D,cameraX:number){ ctx.fillStyle='#74b25c'; for(let i=0;i<10;i++){ const x=i*140 - (cameraX*0.45)%140; ctx.beginPath(); ctx.moveTo(x,310); ctx.lineTo(x+70,220+(i%3)*20); ctx.lineTo(x+140,310); ctx.fill() } ctx.fillStyle='#d9d16e'; ctx.fillRect(0,330,W,30); for(let i=0;i<20;i++){ const x=i*80 - (cameraX*0.7)%80; drawSign(ctx,x,312+(i%2)*6) } }
function drawTrack(ctx:CanvasRenderingContext2D,cameraX:number){ ctx.beginPath(); ctx.moveTo(-20,H); for(let sx=0;sx<=W+20;sx+=4) ctx.lineTo(sx,trackY(cameraX+sx)); ctx.lineTo(W+20,H); ctx.closePath(); ctx.fillStyle='#a36a36'; ctx.fill(); ctx.beginPath(); for(let sx=0;sx<=W+20;sx+=4) ctx.lineTo(sx,trackY(cameraX+sx)); ctx.lineWidth=12; ctx.strokeStyle='#d9a066'; ctx.stroke(); ctx.beginPath(); for(let sx=0;sx<=W+20;sx+=18){ const wx=cameraX+sx; const y=trackY(wx); if(sx===0) ctx.moveTo(sx,y-3); else ctx.lineTo(sx,y-3+Math.sin(wx*0.03)*1.5) } ctx.lineWidth=2; ctx.strokeStyle='rgba(255,255,255,0.35)'; ctx.stroke(); const finishX=TRACK_LENGTH-cameraX; if(finishX>-40&&finishX<W+100){ const baseY=trackY(TRACK_LENGTH); ctx.fillStyle='#fff'; ctx.fillRect(finishX-6,baseY-120,12,120) } }
function drawDust(ctx:CanvasRenderingContext2D,cameraX:number,dust:Dust[]){ for(const p of dust){ const alpha=Math.max(0,p.life/p.maxLife); ctx.fillStyle=`rgba(236, 209, 160, ${alpha*0.7})`; ctx.beginPath(); ctx.arc(p.x-cameraX,p.y,6*alpha+1,0,Math.PI*2); ctx.fill() } }
function drawLandingBursts(ctx:CanvasRenderingContext2D,cameraX:number,bursts:Burst[]){ for(const b of bursts){ const alpha=Math.max(0,b.life/b.maxLife); ctx.fillStyle=`rgba(160,255,210,${alpha})`; ctx.font='bold 18px system-ui'; ctx.textAlign='center'; ctx.fillText(b.text,b.x-cameraX,b.y) } ctx.textAlign='left' }
function drawCoolants(ctx:CanvasRenderingContext2D,cameraX:number,coolants:Coolant[]){ for(const c of coolants){ if(c.taken) continue; const x=c.x-cameraX; if(x<-40||x>W+40) continue; const y=trackY(c.x)-c.height-Math.sin(c.bob)*c.yOffset; ctx.save(); ctx.translate(x,y); ctx.fillStyle='rgba(80,240,255,0.18)'; ctx.beginPath(); ctx.arc(0,0,c.radius+10,0,Math.PI*2); ctx.fill(); ctx.fillStyle='#62f0ff'; ctx.beginPath(); ctx.moveTo(0,-16); ctx.lineTo(12,-4); ctx.lineTo(6,-4); ctx.lineTo(16,14); ctx.lineTo(-2,4); ctx.lineTo(4,4); ctx.lineTo(-8,-16); ctx.closePath(); ctx.fill(); ctx.strokeStyle='#d8ffff'; ctx.lineWidth=2; ctx.stroke(); ctx.fillStyle='#d8ffff'; ctx.font='bold 10px system-ui'; ctx.textAlign='center'; ctx.fillText('COOL',0,-24); ctx.restore() } ctx.textAlign='left' }
function drawBikeEntity(ctx:CanvasRenderingContext2D,cameraX:number,ent:Rider|Rival,color:string,isPlayer=false,boosting=false){ const x=ent.x-cameraX; const y=ent.y; ctx.save(); ctx.translate(x,y-10); const crashTilt=ent.crashed ? (ent.crashSpin||0)+(ent.crashPose||0) : 0; ctx.rotate(ent.angle+crashTilt); ctx.fillStyle='#222'; ctx.beginPath(); ctx.arc(-18,14,11,0,Math.PI*2); ctx.arc(18,14,11,0,Math.PI*2); ctx.fill(); ctx.strokeStyle=color; ctx.lineWidth=5; ctx.beginPath(); ctx.moveTo(-18,14); ctx.lineTo(-2,0); ctx.lineTo(12,4); ctx.lineTo(18,14); ctx.moveTo(-2,0); ctx.lineTo(4,-10); ctx.lineTo(14,-10); ctx.stroke(); ctx.strokeStyle='#111'; ctx.lineWidth=3; ctx.beginPath(); if(ent.crashed){ ctx.moveTo(-2,0); ctx.lineTo(-18,-2); ctx.lineTo(-26,-10); ctx.moveTo(4,-10); ctx.lineTo(20,-4); ctx.lineTo(26,4) } else { ctx.moveTo(-2,0); ctx.lineTo(-8,-14); ctx.lineTo(-14,-22); ctx.moveTo(4,-10); ctx.lineTo(16,-18) } ctx.stroke(); ctx.fillStyle=ent.crashed?'#ff7b7b':'#ffd9b3'; ctx.beginPath(); ctx.arc(ent.crashed?-6:-14, ent.crashed?-18:-28, 7, 0, Math.PI*2); ctx.fill(); ctx.strokeStyle=isPlayer?'#ffef99':'#ddd'; ctx.lineWidth=4; ctx.beginPath(); if(ent.crashed){ ctx.moveTo(-10,-14); ctx.lineTo(0,-2); ctx.lineTo(12,10) } else { ctx.moveTo(-9,-22); ctx.lineTo(2,-8); ctx.lineTo(9,-2) } ctx.stroke(); if(isPlayer&&boosting&&!ent.crashed){ ctx.fillStyle='rgba(255,220,90,0.85)'; ctx.beginPath(); ctx.moveTo(-30,8); ctx.lineTo(-48-Math.random()*10,4-Math.random()*4); ctx.lineTo(-30,14); ctx.closePath(); ctx.fill() } ctx.restore() }
function drawBar(ctx:CanvasRenderingContext2D,x:number,y:number,w:number,h:number,value:number,color:string){ ctx.fillStyle='rgba(255,255,255,0.15)'; ctx.fillRect(x,y,w,h); ctx.fillStyle=color; ctx.fillRect(x,y,w*clamp(value,0,1),h); ctx.strokeStyle='rgba(255,255,255,0.5)'; ctx.strokeRect(x,y,w,h) }
function drawOverlay(ctx:CanvasRenderingContext2D,title:string,sub:string){ ctx.fillStyle='rgba(0,0,0,0.48)'; ctx.fillRect(W*0.19,H*0.16,W*0.62,H*0.22); ctx.fillStyle='#fff'; ctx.textAlign='center'; ctx.font='bold 34px system-ui'; ctx.fillText(title,W/2,H*0.26); ctx.font='18px system-ui'; ctx.fillText(sub,W/2,H*0.32); ctx.textAlign='left' }
function drawStartScreen(ctx:CanvasRenderingContext2D,world:World){ ctx.fillStyle='rgba(0,0,0,0.82)'; ctx.fillRect(0,0,W,H); ctx.textAlign='center'; ctx.fillStyle='#ffcc00'; ctx.font='bold 72px system-ui'; ctx.fillText('EXCITE BICYCLE',W/2,108); ctx.fillStyle='#fff'; ctx.font='22px system-ui'; ctx.fillText('エキサイトバイシクル',W/2,146); ctx.strokeStyle='#ffcc00'; ctx.lineWidth=2; ctx.beginPath(); ctx.moveTo(W*0.15,164); ctx.lineTo(W*0.85,164); ctx.stroke(); ctx.fillStyle='#ffcc00'; ctx.font='bold 18px system-ui'; ctx.fillText('── 操作方法 ──',W/2,196); const rows=[['← →  /  Joypad左スティック','体重移動'],['Z  /  ↑  /  RT / RB','アクセル'],['X  /  ↓  /  LT / B','ブレーキ'],['Space  /  A ボタン','ジャンプ（最大3段）'],['Enter  /  START','スタート / リスタート'],['M','ミュート']]; ctx.font='16px system-ui'; for(let i=0;i<rows.length;i++){ const y=224+i*30; ctx.fillStyle='#ccc'; ctx.textAlign='right'; ctx.fillText(rows[i][0],W/2-20,y); ctx.fillStyle='#ffe566'; ctx.textAlign='left'; ctx.fillText(' '+rows[i][1],W/2+20,y) } if(Math.floor(world.frameCount/28)%2===0){ ctx.fillStyle='#fff'; ctx.textAlign='center'; ctx.font='bold 22px system-ui'; ctx.fillText('▶  PRESS ENTER / START ボタン  ◀',W/2,H-32) } ctx.textAlign='left' }
function wrapText(ctx:CanvasRenderingContext2D,text:string,x:number,y:number,maxWidth:number,lineHeight:number){ const words=String(text).split(' '); let line=''; let yy=y; for(let n=0;n<words.length;n++){ const testLine=line+words[n]+' '; const metrics=ctx.measureText(testLine); if(metrics.width>maxWidth&&n>0){ ctx.fillText(line,x,yy); line=words[n]+' '; yy += lineHeight } else line=testLine } ctx.fillText(line,x,yy) }
function drawFatalOverlay(ctx:CanvasRenderingContext2D,message:string){ ctx.fillStyle='rgba(20,20,30,0.85)'; ctx.fillRect(0,0,W,H); ctx.fillStyle='#ff8f8f'; ctx.font='bold 28px system-ui'; ctx.textAlign='center'; ctx.fillText('RUNTIME ERROR',W/2,H/2-24); ctx.fillStyle='#fff'; ctx.font='16px monospace'; wrapText(ctx,message||'unknown error',W/2,H/2+10,700,22); ctx.textAlign='left' }
function drawHUD(ctx:CanvasRenderingContext2D,world:World){ ctx.fillStyle='rgba(0,0,0,0.6)'; ctx.fillRect(16,16,280,154); ctx.fillRect(W-220,16,204,128); ctx.fillStyle='#fff'; ctx.font='bold 20px system-ui'; ctx.fillText(`TIME ${world.elapsed.toFixed(2)}s`,28,44); ctx.fillText(`BEST ${world.bestTime ? `${world.bestTime.toFixed(2)}s` : '--'}`,28,72); ctx.fillText(`DIST ${Math.min(100,(world.rider.x/TRACK_LENGTH)*100).toFixed(1)}%`,28,100); const leadGap=world.rivals.length?Math.min(...world.rivals.map(rv=>Math.abs(rv.x-world.rider.x))).toFixed(0):'--'; ctx.font='bold 16px system-ui'; ctx.fillText(`RIVAL ${leadGap}px`,28,128); ctx.fillStyle='#fff'; ctx.fillText('SPEED',W-206,40); drawBar(ctx,W-206,50,170,14,world.rider.vx/360,'#ffcc00'); ctx.fillStyle='#fff'; ctx.fillText('HEAT',W-206,86); drawBar(ctx,W-206,96,170,14,world.rider.heat/100,world.rider.heat>0.75?'#ff4d4d':'#66ff99'); ctx.fillStyle='#fff'; ctx.font='bold 16px system-ui'; ctx.fillText(`JUMP x${world.rider.jumpsRemaining}`,W-206,132); if(world.rider.lastLandingTimer>0){ ctx.fillStyle='#9dffd2'; ctx.font='bold 16px system-ui'; ctx.fillText(world.rider.lastLandingText,28,132) } if(!world.gameStarted) drawStartScreen(ctx,world); else if(world.finished) drawOverlay(ctx,'FINISH!',`記録 ${world.finishTime.toFixed(2)} 秒 ${world.bestTime===world.finishTime?'- NEW BEST':''}`); else if(world.rider.crashed) drawOverlay(ctx,'CRASH!','1秒ペナルティで再開') }
function drawDebugPanel(ctx:CanvasRenderingContext2D,world:World){ if(!world.debugVisible) return; const x=16,y=H-188; ctx.fillStyle='rgba(0,0,0,0.72)'; ctx.fillRect(x,y,500,172); ctx.strokeStyle=world.loopError?'#ff6b6b':'#66ff99'; ctx.strokeRect(x,y,500,172); ctx.fillStyle='#fff'; ctx.font='bold 14px monospace'; ctx.fillText('DEBUG',x+10,y+18); ctx.font='12px monospace'; const r=world.rider; const latestLog=world.debugLog[0]?.message||'ok'; const lines=[`fps=${world.fps.toFixed(1)} dt=${(1000/Math.max(1,world.fps)).toFixed(1)}ms frame=${world.frameCount}`,`x=${r.x.toFixed(1)} y=${r.y.toFixed(1)} vx=${r.vx.toFixed(1)} vy=${r.vy.toFixed(1)}`,`ground=${trackY(r.x).toFixed(1)} slope=${trackSlope(r.x).toFixed(3)} angle=${r.angle.toFixed(3)}`,`onGround=${r.onGround} crashed=${r.crashed} heat=${r.heat.toFixed(1)} jumps=${r.jumpsRemaining}`,`dust=${world.dust.length} coolantsLeft=${world.coolants.filter(c=>!c.taken).length} rivals=${world.rivals.length}`,`input a=${!!world.lastInputSnapshot?.accelerate} b=${!!world.lastInputSnapshot?.brake} j=${!!world.lastInputSnapshot?.jump} lean=${(world.lastInputSnapshot?.lean??0).toFixed(2)}`,`cameraX=${world.cameraX.toFixed(1)} started=${world.gameStarted} finished=${world.finished} audio=${world.audioUnlocked}`,world.loopError?`loopError=${world.loopError}`:`last=${latestLog}`]; for(let i=0;i<lines.length;i++) ctx.fillText(lines[i],x+10,y+38+i*17) }
function renderWorld(ctx:CanvasRenderingContext2D,world:World){ drawSky(ctx,world.cameraX); drawBackground(ctx,world.cameraX); drawTrack(ctx,world.cameraX); drawCoolants(ctx,world.cameraX,world.coolants); drawDust(ctx,world.cameraX,world.dust); drawLandingBursts(ctx,world.cameraX,world.landingBursts); const visible=[...world.rivals,world.rider].sort((a,b)=>a.y-b.y); for(const ent of visible){ if(ent===world.rider) drawBikeEntity(ctx,world.cameraX,ent,'#ffcc00',true,world.rider.boosting); else drawBikeEntity(ctx,world.cameraX,ent,(ent as Rival).color,false,false) } drawHUD(ctx,world); drawDebugPanel(ctx,world); if(world.loopError&&world.loopStopped) drawFatalOverlay(ctx,world.loopError) }

export default function App(){
  const canvasRef=useRef<HTMLCanvasElement|null>(null)
  const audioRef=useRef<AudioSystem>(null)
  const worldRef=useRef<World>(createInitialWorld())
  const keysRef=useRef<Set<string>>(new Set())
  const frameRef=useRef<number>(0)
  const lastTimeRef=useRef<number>(0)
  const [, forceRender]=useState(0)

  const repaint=useCallback(()=>forceRender(v=>(v+1)%1000000),[])
  const logInfo=useCallback((m:string)=>{ pushLog(worldRef.current,'info',m); repaint() },[repaint])
  const logWarn=useCallback((m:string)=>{ pushLog(worldRef.current,'warn',m); repaint() },[repaint])
  const logError=useCallback((m:string)=>{ worldRef.current.loopError=m; pushLog(worldRef.current,'error',m); repaint() },[repaint])
  const resetWorld=useCallback(()=>{ const bestTime=worldRef.current.bestTime || Number(window.localStorage.getItem('excite_clone_best')||0); const summary=worldRef.current.selfTestSummary; const next=createInitialWorld(); next.bestTime=bestTime; next.selfTestSummary=summary; pushLog(next,'info','Game reset complete'); worldRef.current=next; repaint() },[repaint])
  const ensureAudio=useCallback(()=>{ try{ if(!audioRef.current) audioRef.current=createAudioSystem(logInfo,logWarn); if(audioRef.current && !worldRef.current.audioUnlocked){ audioRef.current.unlock(); worldRef.current.audioUnlocked=true; pushLog(worldRef.current,'info','Audio unlocked'); repaint() } } catch(e){ logError(`Audio init failed: ${e instanceof Error ? e.message : String(e)}`) } },[logError,logInfo,logWarn,repaint])
  const readInput=useCallback(():InputSnapshot=>{ const keys=keysRef.current; let accelerate=keys.has('KeyZ')||keys.has('ArrowUp'); let brake=keys.has('KeyX')||keys.has('ArrowDown'); let jump=keys.has('Space'); let lean=0; if(keys.has('ArrowLeft')) lean-=1; if(keys.has('ArrowRight')) lean+=1; let start=keys.has('Enter'); const pads=navigator.getGamepads?navigator.getGamepads():[]; const gp=Array.from(pads).find(Boolean); if(gp){ worldRef.current.padConnected=true; worldRef.current.padLabel=`${gp.id} 接続`; const axisX=gp.axes[0]||0; const dpadLeft=gp.buttons[14]?.pressed; const dpadRight=gp.buttons[15]?.pressed; const jumpButton=gp.buttons[0]?.pressed; const accelButton=gp.buttons[2]?.pressed||gp.buttons[5]?.pressed||(gp.buttons[7]?.value||0)>0.3; const brakeButton=gp.buttons[1]?.pressed||(gp.buttons[6]?.value||0)>0.3; const startButton=gp.buttons[9]?.pressed; accelerate ||= !!accelButton; brake ||= !!brakeButton; jump ||= !!jumpButton; start ||= !!startButton; if(Math.abs(axisX)>0.18) lean += axisX; if(dpadLeft) lean -= 1; if(dpadRight) lean += 1; if(!worldRef.current.audioUnlocked && gp.buttons.some(b=>b.pressed||(b.value||0)>0.2)) ensureAudio() } else { worldRef.current.padConnected=false; worldRef.current.padLabel='Joypad未検出' } const snapshot={accelerate,brake,jump,lean:clamp(lean,-1,1),start,pad:!!gp,keys:[...keys].slice(0,6)}; worldRef.current.lastInputSnapshot=snapshot; return snapshot },[ensureAudio])

  useEffect(()=>{ const summary=runSelfTests(); worldRef.current.selfTestSummary=summary; if(summary.ok) pushLog(worldRef.current,'info',`Self tests passed (${summary.passed}/${summary.total})`); else { const details=summary.results.filter(r=>!r.ok).map(r=>`${r.name}: ${r.detail}`).join(' | '); logError(`Self tests failed: ${details}`) } worldRef.current.bestTime=Number(window.localStorage.getItem('excite_clone_best')||0); repaint() },[logError,repaint])
  useEffect(()=>{ const onError=(event:ErrorEvent)=>logError(`ERROR: ${event.message} @ ${event.filename || 'inline'}:${event.lineno || 0}`); const onRejection=(event:PromiseRejectionEvent)=>logError(`PROMISE ERROR: ${String(event.reason)}`); window.addEventListener('error',onError); window.addEventListener('unhandledrejection',onRejection); return ()=>{ window.removeEventListener('error',onError); window.removeEventListener('unhandledrejection',onRejection) } },[logError])
  useEffect(()=>{ const onKeyDown=(e:KeyboardEvent)=>{ if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code)) e.preventDefault(); keysRef.current.add(e.code); if(!worldRef.current.audioUnlocked && ['KeyZ','ArrowUp','Space','Enter'].includes(e.code)) ensureAudio(); if(e.code==='KeyD'){ worldRef.current.debugVisible=!worldRef.current.debugVisible; repaint() } if(e.code==='KeyM'){ worldRef.current.muted=!worldRef.current.muted; audioRef.current?.setMuted(worldRef.current.muted); repaint() } if(e.code==='KeyR') resetWorld(); if(e.code==='Enter' && (!worldRef.current.gameStarted || worldRef.current.finished)){ if(worldRef.current.finished) resetWorld(); worldRef.current.gameStarted=true; repaint() } }; const onKeyUp=(e:KeyboardEvent)=>keysRef.current.delete(e.code); const onPointerDown=()=>{ if(!worldRef.current.audioUnlocked) ensureAudio() }; const onGamepadConnected=(e:GamepadEvent)=>{ worldRef.current.padConnected=true; worldRef.current.padLabel=`${e.gamepad.id} 接続`; pushLog(worldRef.current,'info',`Gamepad connected: ${e.gamepad.id}`); if(!worldRef.current.audioUnlocked) ensureAudio(); repaint() }; const onGamepadDisconnected=()=>{ worldRef.current.padConnected=false; worldRef.current.padLabel='Joypad未検出'; pushLog(worldRef.current,'warn','Gamepad disconnected'); repaint() }; window.addEventListener('keydown',onKeyDown); window.addEventListener('keyup',onKeyUp); window.addEventListener('pointerdown',onPointerDown,{once:true}); window.addEventListener('gamepadconnected',onGamepadConnected as EventListener); window.addEventListener('gamepaddisconnected',onGamepadDisconnected); return ()=>{ window.removeEventListener('keydown',onKeyDown); window.removeEventListener('keyup',onKeyUp); window.removeEventListener('gamepadconnected',onGamepadConnected as EventListener); window.removeEventListener('gamepaddisconnected',onGamepadDisconnected) } },[ensureAudio,repaint,resetWorld])
  useEffect(()=>{ const ctx=canvasRef.current?.getContext('2d'); if(!ctx){ logError('Canvas initialization failed'); return } const loop=(ts:number)=>{ const world=worldRef.current; try{ const dt=Math.min(0.033,(ts-lastTimeRef.current)/1000 || 0.016); lastTimeRef.current=ts; world.fps=1/Math.max(dt,0.0001); world.frameCount += 1; const input=readInput(); updateRider(world,dt,input); updateRivals(world,dt); updateDust(world,dt); audioRef.current?.updateEngine(world.rider,world.muted); renderWorld(ctx,world) } catch(e){ world.loopError=`${e instanceof Error ? e.name : 'Error'}: ${e instanceof Error ? e.message : String(e)}`; pushLog(world,'error',world.loopError); world.loopStopped=true; renderWorld(ctx,world) } if(!world.loopStopped) frameRef.current=window.requestAnimationFrame(loop); if(world.frameCount%10===0) repaint() }; frameRef.current=window.requestAnimationFrame(loop); return ()=>{ window.cancelAnimationFrame(frameRef.current); audioRef.current?.destroy(); audioRef.current=null } },[logError,readInput,repaint])

  const info=worldRef.current
  const selfTestText=useMemo(()=>{ if(!info.selfTestSummary) return '自己テスト未実行'; return info.selfTestSummary.ok ? `自己テスト成功 ${info.selfTestSummary.passed}/${info.selfTestSummary.total}` : `自己テスト失敗 ${info.selfTestSummary.passed}/${info.selfTestSummary.total}` },[info.selfTestSummary])

  return (
    <div style={{minHeight:'100vh',background:'#0a0a0a',color:'#f5f5f5',display:'flex',alignItems:'center',justifyContent:'center',padding:16}}>
      <div style={{width:'100%',maxWidth:1400,display:'grid',gridTemplateColumns:'1fr 280px',gap:16,alignItems:'start'}}>
        <canvas ref={canvasRef} width={W} height={H} aria-label="Excite Bike Clone" style={{width:'100%',height:'auto',border:'4px solid #262626',borderRadius:16,background:'#87ceeb',boxShadow:'0 20px 40px rgba(0,0,0,0.45)'}} />
        <div style={{background:'#171717',border:'1px solid #262626',borderRadius:16,padding:16,lineHeight:1.6}}>
          <h1 style={{fontSize:18,fontWeight:700,margin:'0 0 8px'}}>Excite Clone React Debug</h1>
          <p style={{fontSize:14,color:'#d4d4d4'}}>React.js で作り直したデバッグ版です。自己テスト成功ログは info 扱いに分離し、エラー時のみ fatal overlay を出します。</p>
          <h2 style={{fontSize:14,fontWeight:700,margin:'16px 0 8px'}}>操作</h2>
          <ul style={{fontSize:14,color:'#d4d4d4',paddingLeft:18,margin:0}}>
            <li>Joypad: 左スティック / 十字キーで前後の体重移動</li>
            <li>A / Space: ジャンプ（最大3段）</li>
            <li>X / RT / RB / Z / ↑: アクセル</li>
            <li>B / LT / X / ↓: ブレーキ</li>
            <li>START / Enter: 開始 / リスタート</li>
            <li>D: デバッグ表示 ON/OFF</li>
            <li>R: 強制リセット</li>
            <li>M: ミュート</li>
          </ul>
          <h2 style={{fontSize:14,fontWeight:700,margin:'16px 0 8px'}}>接続状態</h2>
          <div style={{display:'inline-block',padding:'4px 8px',borderRadius:999,fontSize:12,fontWeight:700,background:info.padConnected?'rgba(52,211,153,.15)':'rgba(248,113,113,.15)',color:info.padConnected?'#86efac':'#fca5a5'}}>{info.padLabel}</div>
          <h2 style={{fontSize:14,fontWeight:700,margin:'16px 0 8px'}}>診断</h2>
          <p style={{fontSize:12,color:'#a3a3a3'}}>{selfTestText}</p>
          <p style={{fontSize:12,color:'#a3a3a3'}}>最新ログ: {info.debugLog[0]?.message || 'なし'}</p>
          <p style={{fontSize:12,color:'#a3a3a3'}}>エラー状態: {info.loopError || 'なし'}</p>
        </div>
      </div>
    </div>
  )
}
