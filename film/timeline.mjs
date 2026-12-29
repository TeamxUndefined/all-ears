// One plan for picture and sound: where each voice starts, which second of the recording is heard at every frame, when each line of text comes and goes.
import fs from 'node:fs';import{rateAt}from'../public/pace.mjs';
const J=f=>JSON.parse(fs.readFileSync(new URL(f,import.meta.url))),FPS=60,clips=[],cards=[];
const mt=J('../proof/meeting/meeting.json'),parts=(id,w)=>id==='own'?mt.passages.map((p,i)=>({...p,decision:mt.plan.parts[i].decision})):J(`../public/stories/${id}/text.json`).parts.map((p,i)=>({...p,decision:J(`../public/stories/${id}/plan.json`)[w].parts[i].decision}));
const add=(id,wish,a,b,t,pre=0)=>{const ps=parts(id,wish);let s=ps[a].start-pre;const end=ps[b].end+.12,at=Math.round(t*FPS),map=[];while(s<end){map.push([+s.toFixed(5),+rateAt(ps,s,1.4).toFixed(4)]);for(let k=0;k<8;k++)s+=rateAt(ps,s,1.4)/FPS/8}
 clips.push({id,wish,at,end:at+map.length,map,turns:ps.filter(p=>p.start>map[0][0]&&p.start<end).map(p=>at+map.findIndex(m=>m[0]>=p.start)),stops:ps.slice(a,b+1).map(p=>p.decision[0]).join('')});return (at+map.length)/FPS};
const card=(id,from,to)=>cards.push({id,from,to});
card('why',2.3,6.5);let t=add('khichdi',1,0,5,10.2);
card('tortoise',t+.75,t+3.35);t=add('kachbo',0,4,8,t+7.1);
card('bench',t+.75,t+3.35);t=add('ball',0,0,7,t+7.1);
card('tale',t+.75,t+3.6);t=add('kasav',0,6,6,t+4.5,1.9);t=add('aamai',0,6,6,t+1.25,1.9);t=add('kochchhop',0,6,6,t+1.25,1.9);
card('call',t+.75,t+4.1);const bring=t+3.5;t=add('own',0,3,16,t+12.4,2.6);
const how=t+.8;card('how',how,how+5.4);const end=how+5.1;card('end',end,1e4);const len=end+6.6;
fs.writeFileSync(new URL('timeline.json',import.meta.url),JSON.stringify({FPS,clips,cards,bring,frames:Math.round(len*FPS)}));
console.log('length',len.toFixed(1));for(const c of clips)console.log(c.id,(c.at/60).toFixed(2),(c.end/60).toFixed(2),c.stops);for(const c of cards)console.log(c.id,c.from.toFixed(2),c.to.toFixed(2));
