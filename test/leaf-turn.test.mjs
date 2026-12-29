import test from 'node:test';import assert from 'node:assert/strict';
import {poseAt,passageTurn,frameAt,TURN_MS} from '../public/leaf-turn.mjs';
test('right page settles on left, hinge fixed, sheet never stretches',()=>{
 for(const age of [0,1,113,350,601,699,700]){
  const {points,tangents}=poseAt(age);assert.deepEqual(points[0],{x:0,z:0});
  for(let i=0;i<tangents.length;i++){let a=points[i],b=points[i+1];assert.ok(Math.abs(Math.hypot(b.x-a.x,b.z-a.z)-1/tangents.length)<1e-12);}
  if(age===0)assert.ok(points.at(-1).x>.999999);
  if(age===700)assert.ok(points.at(-1).x<-.999999);
 }
});
test('every sampled point moves right-to-left, no bounce, at 60 Hz and 4x slowed',()=>{
 for(const step of [1000/60,1000/240]){
   let last=poseAt(0).points;
   for(let i=1;i<=Math.ceil(700/step);i++){let a=poseAt(i*step).points;
     for(let p=0;p<a.length;p++) assert.ok(a[p].x<=last[p].x+1e-12);
     last=a;
   }
 }
});
test('landing velocity approaches zero; page is stationary thereafter',()=>{
 let last=poseAt(699).points.at(-1),end=poseAt(700).points.at(-1);
 assert.ok(Math.hypot(last.x-end.x,last.z-end.z)<1e-6);
 assert.deepEqual(poseAt(800),poseAt(TURN_MS));
});
test('deterministic absolute time; a seek to an older frame is reproducible',()=>{
 let timeline=[...passageTurn(1000,'fast','old'),...passageTurn(1360,'selected','new')];
 const a=frameAt(1511.3,timeline);frameAt(1700,timeline);assert.deepEqual(frameAt(1511.3,timeline),a);
});
test('new passage starts now, old page trajectories do not reset on interrupt',()=>{
 const first=passageTurn(0,'fast','A'),second=passageTurn(185,'selected','B');
 const a=frameAt(185,first),b=frameAt(185,[...first,...second]);
 assert.deepEqual(a,b.slice(0,a.length));assert.equal(b.at(-1).key,'B');assert.equal(b.at(-1).age,0);
 assert.equal(frameAt(900,[...first,...second]).length,0);
});
test('single calm selected leaf, layered fast leaves, simplified phone, no reduced-motion leaf',()=>{
 assert.equal(passageTurn(0).length,1);assert.equal(passageTurn(0)[0].duration,TURN_MS);
 assert.equal(passageTurn(0,'fast').length,3);
 assert.equal(passageTurn(0,'fast',0,{phone:true}).length,1);
 assert.deepEqual(passageTurn(0,'fast',0,{reduced:true}),[]);
 assert.deepEqual(frameAt(150,passageTurn(0),{reduced:true}),[]);
});
import {passageFrame} from '../public/leaf-turn.mjs';
test('recording sampler lets a direct seek reproduce a passage frame independently of previous calls',()=>{
 const rows=[{id:2,start:0,decision:'keep'},{id:3,start:5,decision:'rest'},{id:4,start:10,decision:'keep'}];
 const target=passageFrame(5.26,rows);assert.equal(target.length,3);
 assert.equal(passageFrame(10.26,rows).length,1);assert.deepEqual(passageFrame(5.26,rows),target);
 assert.deepEqual(passageFrame(7,rows),[]);assert.deepEqual(passageFrame(1,rows),[]);
 assert.deepEqual(passageFrame(5.26,rows,{reduced:true}),[]);
});
import {makePresentationClock} from '../public/leaf-turn.mjs';
test('250 ms quantized media clock never reverses, freezes or snaps while progressing, at 1x and 1.4x, 60 and 240 Hz',()=>{
 for(const rate of [1,1.4])for(const hz of [60,240]) {
   const clock=makePresentationClock();let prev=0;
   for(let i=0;i<=hz*3;i++){const now=i*1000/hz,coarse=Math.floor(now/250)*.25*rate;
     const v=clock.read(coarse,rate,now,true),advance=v-prev;
     if(i)assert.ok(advance>=(rate/hz)*.87&&advance<=(rate/hz)*1.13,`delta ${advance} at ${i}/${hz}`);
     prev=v;}
 }
});
test('paused or stalled samples cannot rewind, explicit seek resets immediately; frozen samples have bounded lead',()=>{
 const clock=makePresentationClock();clock.read(9,1,0,true);
 for(let i=1;i<=90;i++)clock.read(9,1,i*1000/60,true);
 assert.ok(Math.abs(clock.read(9,1,1510,false)-9.3)<1e-9);
 clock.reset(2);assert.equal(clock.read(2,1,1511,false),2);
});
import {makeDeck} from '../public/deck.mjs';
test('trailing leaves never paint over the text-carrying original and newer passage stacks still draw last',()=>{
 const rows=[{start:0},{start:2,decision:'rest'},{start:2.4,decision:'keep'}];
 for(const t of [2.071,2.14,2.3,2.4,2.53]){
   const frame=passageFrame(t,rows),original=frame.filter(l=>l.key===0);
   assert.equal(original.at(-1).follower,false);
   if(t>=2.4)assert.equal(frame.at(-1).key,1);
 }
});
test('actual generated-voice deck exposes every add, seek and effective timeline deletion to the visual clock',async()=>{
 class Sound extends EventTarget {
  paused=true;currentTime=0;readyState=4;src='';duration=NaN;
  play(){this.paused=false;return Promise.resolve();} pause(){this.paused=true;}
  removeAttribute(){this.src='';this.currentTime=0;}
 }
 const sound=new Sound(),rows=[0,1,2].map(i=>({id:String(i),order:i,text:'some sample words',seconds:10}));
 const deck=makeDeck(sound,rows,{load:async i=>({status:'ready',url:'sample:'+i.id})});
 const c=makePresentationClock();const get=(now)=>c.read(deck.currentTime,1,now,!deck.paused,deck.transportRevision);
 await deck.play();deck.currentTime=21;await new Promise(r=>setImmediate(r));const anchor=get(0);
 assert.ok(anchor>=20);const before=deck.transportRevision;
 await deck.add(rows[0]);assert.ok(deck.transportRevision>before);assert.equal(get(16),deck.currentTime);assert.ok(get(16)<anchor);
 deck.currentTime=21;await new Promise(r=>setImmediate(r));get(32);const rev=deck.transportRevision;
 assert.ok(deck.drop('0'));assert.ok(deck.transportRevision>rev);assert.equal(get(48),deck.currentTime);
});

test('a word at any width is uncovered after at most half a normal turn',()=>{
 for(let column=0;column<=100;column++){
   const word=column/100;
   let lastCovered=-1;
   for(let age=0;age<=TURN_MS;age++)if(poseAt(age).points.at(-1).x>=word)lastCovered=age;
   assert.ok(lastCovered<=TURN_MS/2,`column ${word}: covered through ${lastCovered} ms`);
 }
});
