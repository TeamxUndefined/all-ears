// Hinged, inextensible strip of paper. Pure geometry; all dimensions below are page widths.
// No timers, media methods, network requests or reads of CSS animation time.
export const TURN_MS = 600;
// Each fast leaf completes its own 700ms; the stagger is additional time.
export const FAST_LEAF_MS = 700;
const FAST_LAST_OFFSET_MS = 135;
export const STRIPS = 20;
const PI=Math.PI;
const clamp=x=>Math.min(1,Math.max(0,x));
export function poseAt(age,{duration=TURN_MS,strips=STRIPS,bend=.54}={}) {
  const t=clamp(age/duration), p=t*t*t*(10+t*(-15+6*t));
  let x=0,z=0;
  const points=[{x,z}], tangents=[];
  for(let i=0;i<strips;i++){
    const s=(i+.5)/strips;
    // Each strip follows its neighbor; the outside edge leads the softly lagging spine.
    const theta=PI*p+bend*(2*s-1)*Math.sin(PI*p);
    x+=Math.cos(theta)/strips; z+=Math.sin(theta)/strips;
    points.push({x,z}); tangents.push(theta);
  }
  return {points,tangents,p};
}
export function passageTurn(startMs,mode='selected',key=0,{phone=false,reduced=false}={}){
  if(reduced) return [];
  // One real departing leaf carries text; faster passages get two thin follower leaves.
  const offsets=mode==='fast'&&!phone ? [0,70,135] : [0];
  return offsets.map((offset,i)=>({
    start:startMs+offset, duration:mode==='fast'? (phone?530:FAST_LEAF_MS):TURN_MS,
    key, follower:i>0, layer:i, phone
  }));
}
export function visibleLeaves(now,events){
  return events.flatMap((e,index)=>{
    const age=now-e.start; if(age<0||age>=e.duration) return [];
    return [{...e,index,age,pose:poseAt(age,{duration:e.duration,strips:e.phone?8:STRIPS})}];
  });
}
// Stable, seekable event list. Interruptions start a new leaf without resetting old motion;
// timeline playback/frames can always be evaluated with the same absolute t.
export function frameAt(ms,events,{reduced=false}={}){
  return reduced?[]:visibleLeaves(ms,events);
}
function poly(ctx,points){
  ctx.beginPath();ctx.moveTo(points[0][0],points[0][1]);
  for(let i=1;i<points.length;i++)ctx.lineTo(points[i][0],points[i][1]);
  ctx.closePath();
}
export function projected(point,{hinge,top,width,height}){
  // Orthographic x keeps the silhouette monotone through the turn. Raised corners
  // climb slightly into the existing cover's light; top/bottom fan with equal weight.
  return {x:hinge+point.x*width,top:top-point.z*width*.23,
    bottom:top+height-point.z*width*.07};
}
export function drawFrame(ctx,leaves,box,palette={},textureFor=()=>null){
  const {hinge,top,width,height}=box;
  const paper=palette.paper||'#efdfbf',reverse=palette.reverse||'#e5d4b6',shade=palette.shade||'52,36,18';
  // A newer change may overlap an older one. Old trajectories keep running under it.
  for(const leaf of leaves){
    const {points,tangents,p}=leaf.pose;
    const n=tangents.length, lift=Math.sin(PI*p), back=p>.5;
    const edge=projected(points[n],box),tex=back||leaf.follower?null:textureFor(leaf.key);
    const surface=ctx.createLinearGradient(hinge,top,hinge+width,top);
    surface.addColorStop(0,back?reverse:paper);surface.addColorStop(1,back?paper:reverse);
    ctx.save();
    if(lift>0){
      const sx=edge.x+width*.065*lift,sw=width*(.01+.07*lift);
      const grad=ctx.createLinearGradient(sx-sw,0,sx+sw,0);
      grad.addColorStop(0,'rgba('+shade+',0)');grad.addColorStop(.5,'rgba('+shade+','+(.13*lift)+')');grad.addColorStop(1,'rgba('+shade+',0)');
      ctx.fillStyle=grad;ctx.fillRect(sx-sw,top,sw*2,height);
    }
    // Paint spine to edge while the outer part folds forward. Each strip is a quad.
    for(let i=0;i<n;i++){
      const a=projected(points[i],box),b=projected(points[i+1],box);
      // Overlap inward by half a pixel and share one gradient for the whole leaf.
      const span=b.x-a.x,overlap=span<0?-.55:.55;
      const corners=[[a.x,a.top],[b.x,b.top],[b.x,b.bottom],[a.x,a.bottom]];
      if(i<n-1){corners[1][0]+=overlap;corners[2][0]+=overlap;}
      poly(ctx,corners);ctx.fillStyle=surface;ctx.fill();
      if(tex&&span>.12){
        const u=i/n,du=1/n;ctx.save();poly(ctx,corners);ctx.clip();
        // Texture is optional and only used for the outgoing front face. Small
        // strips approximate the bowed quadrilateral using a local affine map.
        ctx.transform(span/(tex.width*du),(b.top-a.top)/(tex.width*du),0,
          (a.bottom-a.top)/tex.height,a.x,a.top);
        ctx.drawImage(tex,tex.width*u,0,Math.max(.001,tex.width*du),tex.height,
          0,0,tex.width*du,tex.height);ctx.restore();
      }
    }
    ctx.restore();
  }
}

// Source-time sampler: no Date.now(), timers, event history or audio callbacks required.
// A seek changes the visible leaves immediately. The first passage has no departing page.
export function passageFrame(t, rows, {fast=true,phone=false,reduced=false}={}) {
  if(reduced||!Number.isFinite(t))return [];
  const candidates=[];
  for(let i=rows.length-1;i>0;i--){
    const at=rows[i].start,age=(t-at)*1000;
    if(age<0) continue;
    const mode=fast&&rows[i].decision==='rest'?'fast':'selected';
    const horizon=mode==='fast' ? FAST_LEAF_MS + FAST_LAST_OFFSET_MS * 2 : TURN_MS;
    // A fast group ends only after every staggered leaf has completed 700ms.
    if(age>=horizon) continue;
    candidates.unshift(...passageTurn(at*1000,mode,i-1,{phone}));
  }
  // The outgoing text must stay above its trailing sheets. More recent passage
  // changes remain on top of older ones when an interaction interrupts a turn.
  return frameAt(t*1000,candidates).sort((a,b)=>a.key-b.key || b.layer-a.layer);
}
function texture(recto,row,text,no,count,width,height,dpr,colors) {
  const c=document.createElement('canvas');c.width=Math.ceil(width*dpr);c.height=Math.ceil(height*dpr);
  const g=c.getContext('2d');if(!g)return null;g.scale(dpr,dpr);
  const base=g.createLinearGradient(0,0,width*.3,height);base.addColorStop(0,colors.paper);base.addColorStop(1,colors.reverse);g.fillStyle=base;g.fillRect(0,0,width,height);
  const seam=g.createLinearGradient(0,0,width*.22,0);seam.addColorStop(0,'rgba(42,32,16,.24)');seam.addColorStop(.205,'rgba(42,32,16,.10)');seam.addColorStop(.545,'rgba(42,32,16,.03)');seam.addColorStop(1,'transparent');g.fillStyle=seam;g.fillRect(0,0,width,height);
  const rect=getComputedStyle(recto),left=parseFloat(rect.paddingLeft),right=parseFloat(rect.paddingRight),top=parseFloat(rect.paddingTop),bottom=parseFloat(rect.paddingBottom);
  const font=(el)=>{const s=getComputedStyle(el);g.fillStyle=s.color;g.font=s.font||s.fontWeight+' '+s.fontSize+' '+s.fontFamily;return s;};
  const label=recto.querySelector('#partNo'),words=recto.querySelector('#words'),folio=recto.querySelector('#folio');
  g.textBaseline='top';font(label);g.fillText(row.label??row.speaker??'You hear',left,top);
  const s=font(words),line=parseFloat(s.lineHeight),maxWidth=width-left-right;
  let y=top+label.offsetHeight+parseFloat(s.marginTop),lines=[],buffer='';
  const maxLines=Math.max(1,Math.floor((height-bottom-folio.offsetHeight-y)/line));
  for(const word of String(text??'').split(/\s+/u)){
    let attempt=buffer?buffer+' '+word:word;
    if(buffer&&g.measureText(attempt).width>maxWidth){lines.push(buffer);buffer=word;if(lines.length>=maxLines)break;}
    else buffer=attempt;
  }
  if(buffer&&lines.length<maxLines)lines.push(buffer);
  g.save();g.beginPath();g.rect(left,y,maxWidth,maxLines*line);g.clip();
  for(const l of lines){g.fillText(l,left,y);y+=line;}g.restore();
  font(folio);g.textAlign='right';g.fillText(String(no+1)+' of '+count,width-right,height-bottom-folio.offsetHeight);return c;
}
// An inert canvas paints only the lifting leaf. The real #words stays selectable,
// accessible and current underneath. It never calls or waits on the player.
export function makeLeafTurn(book,recto) {
  let canvas=null,ctx=null,cache=new Map(),saved='',wasVisible=false,last='',priorRows=null;
  function clear(){if(canvas&&wasVisible){canvas.hidden=true;canvas.style.display='none';wasVisible=false;last='';cache.clear();}}
  return {clear,draw(t,rows,opts){
    if(rows!==priorRows){priorRows=rows;cache.clear();last='';}
    const phone=matchMedia('(max-width: 900px)').matches;
    // A small phone holds its card still; the lift belongs on the two-page stage.
    const leaves=phone?[]:passageFrame(t,rows,{phone,reduced:opts.reduced,fast:opts.fast});
    if(!leaves.length){clear();return;}
    if(!canvas){canvas=document.createElement('canvas');canvas.ariaHidden='true';canvas.setAttribute('role','presentation');
      canvas.className='page-turn-surface';canvas.style.cssText='position:absolute;pointer-events:none;z-index:2;transform:translateZ(2px);display:block;';canvas.hidden=true;book.append(canvas);ctx=canvas.getContext('2d');}
    if(!ctx){return;}
    const w=recto.offsetWidth,h=recto.offsetHeight;if(!w||!h){clear();return;}
    const dpr=Math.min(2,devicePixelRatio||1),pad=Math.ceil(w*.245),hinge=w;
    const theme=document.documentElement.dataset.theme,stamp=[w,h,dpr,phone,theme].join('|');
    if(saved!==stamp){
      canvas.width=Math.round((hinge+w)*dpr);canvas.height=Math.round((h+pad)*dpr);
      canvas.style.left=-hinge+'px';canvas.style.top=-pad+'px';canvas.style.width=hinge+w+'px';canvas.style.height=h+pad+'px';
      saved=stamp;last='';cache.clear();
    }
    const serial=[...leaves.map(l=>l.key+':'+l.age),stamp].join('|');
    if(wasVisible&&serial===last)return;
    last=serial;canvas.hidden=false;wasVisible=true;canvas.style.display='block';
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,hinge+w,h+pad);
    const style=getComputedStyle(recto);
    const palette={paper:style.getPropertyValue('--paper').trim()||'#fbf7ec',reverse:style.getPropertyValue('--paper-2').trim()||'#f1e9d6',shade:'42,32,16'};
    const box={hinge,top:pad,width:w,height:h};
    for(const leaf of leaves){
      ctx.save();
      // Hand the sheet to the real left page gradually as it touches down.
      const tail=1-leaf.pose.p;ctx.globalAlpha=tail<.1?clamp(tail/.1):1;
      drawFrame(ctx,[leaf],box,palette,i=>{
        if(!cache.has(i))cache.set(i,texture(recto,rows[i],opts.words(rows[i]),i,rows.length,w,h,dpr,palette));
        return cache.get(i);
      });ctx.restore();
    }
    const present=new Set(leaves.map(l=>l.key));for(const k of cache.keys())if(!present.has(k))cache.delete(k);
  }};
}

// Frequency-locked presentation clock; only explicit transport discontinuities reset it.
// Stale coarse audio samples must not repeatedly pull silk and paper backwards.
export function makePresentationClock() {
  let visual=0,lastNow=NaN,lastSample=NaN,sampleAt=NaN,revision;
  return {
    reset(t){visual=t;lastNow=lastSample=sampleAt=NaN;},
    read(t,rate,now,running,currentRevision){
      if(![t,rate,now].every(Number.isFinite))return visual;
      if(!Number.isFinite(lastNow)||currentRevision!==revision){revision=currentRevision;visual=t;lastNow=sampleAt=now;lastSample=t;return t;}
      const dt=Math.max(0,now-lastNow);lastNow=now;
      if(t!==lastSample){lastSample=t;sampleAt=now;}
      if(!running){visual=Math.max(t,visual);sampleAt=now;return visual;}
      // After returning from a hidden tab, do not spend seconds catching up.
      if(dt>400){visual=Math.max(t,visual);sampleAt=now;return visual;}
      const leadLimit=.30*Math.max(0,rate), step=rate*Math.min(dt,80)/1000;
      const guess=visual+step,estimated=t+Math.min((now-sampleAt)/1000*rate,leadLimit);
      const correction=Math.max(-step*.12,Math.min(step*.12,(estimated-guess)*Math.min(1,dt/160)));
      visual=Math.max(visual,Math.min(t+leadLimit,guess+correction));return visual;
    }
  };
}
