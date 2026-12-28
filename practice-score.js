"use strict";

// Vue Partition du mode Entraînement. `engrave` transforme les notes d'une
// portée en figures (rondes, noires, croches, silences, liaisons, altérations) ;
// `paint` les dessine. L'espacement est proportionnel au temps, pour défiler
// exactement avec la musique.
(function(root){
  // Même orthographe que les noms affichés ailleurs : Do♯, Mi♭, Fa♯, La♭, Si♭.
  const LETTER=[0,0,1,2,2,3,3,4,5,5,6,6],ALTER=[0,1,0,-1,0,0,1,0,-1,0,-1,0];
  const stepOf=midi=>Math.floor(midi/12)*7+LETTER[midi%12];
  const FULL=[[4,4,0],[3,2,1],[2,2,0],[1.5,1,1],[1,1,0],[.75,.5,1],[.5,.5,0],[.25,.25,0]];
  const FREE=[...FULL.map(v=>[...v,false]),[.125,.125,0,false],[2/3,1,0,true],[1/3,.5,0,true],[1/6,.25,0,true],[1/12,.125,0,true]];
  const near=(a,b,tolerance=.045)=>Math.abs(a-b)<=tolerance;
  const onGrid=v=>near(v*4,Math.round(v*4),.18);
  const snap=v=>Math.round(v*4)/4;

  // Découpe une durée en figures liées, sans jamais traverser une barre de mesure.
  function pieces(at,length,bar){
    const out=[];let cursor=at,left=length;
    while(left>.2){
      const into=((cursor%bar)+bar)%bar,beat=into%1,room=Math.min(left,bar-into,beat===.25||beat===.75?1-beat:Infinity);
      const value=FULL.find(v=>v[0]<=room+.01);if(!value)break;
      out.push({at:cursor,base:value[1],dots:value[2]});cursor+=value[0];left-=value[0];
    }
    return out;
  }
  function freeValue(length){
    if(length>.35&&length<.65)return[.5,.5,0,false]; // croches swinguées
    return FREE.reduce((best,v)=>Math.abs(Math.log(v[0]/length))<Math.abs(Math.log(best[0]/length))?v:best);
  }

  // notes : [{rel,dur,midi}] d'une seule portée, positions relatives à `start`.
  function engrave(notes,{start,length,beatsPerBar}){
    const groups=[];
    for(const n of [...notes].sort((a,b)=>a.rel-b.rel||a.midi-b.midi)){
      const last=groups[groups.length-1];if(last&&n.rel-last.rel<.04)last.notes.push(n);else groups.push({rel:n.rel,notes:[n]});
    }
    const items=[];
    const rests=(from,to)=>{if(to-from<.24||!onGrid(start+from)||!onGrid(start+to))return;for(const p of pieces(snap(start+from),snap(to-from),beatsPerBar))items.push({...p,rel:p.at-start,rest:true})};
    let end=0;
    groups.forEach((g,k)=>{
      const next=groups[k+1]?groups[k+1].rel:length,gap=next-g.rel,held=Math.min(gap,Math.max(...g.notes.map(n=>n.dur)));
      // Un petit silence d'articulation (staccato) s'écrit comme une note pleine.
      const size=gap-held<Math.min(.45,gap*.5+.02)?gap:held,at=start+g.rel;
      rests(end,g.rel);
      if(onGrid(at)&&onGrid(size)&&size>.2)pieces(snap(at),snap(size),beatsPerBar).forEach((p,j,all)=>items.push({...p,rel:p.at-start,notes:g.notes,tied:j>0,ties:j<all.length-1}));
      else{const [,base,dots,tuplet]=freeValue(size);items.push({at,rel:g.rel,base,dots,tuplet,notes:g.notes,tied:false,ties:false})}
      end=g.rel+size;
    });
    rests(end,length);

    // Altérations : écrites quand elles changent, oubliées à la barre de mesure.
    let bar=null,state=new Map();
    for(const item of items){
      const now=Math.floor(item.at/beatsPerBar+.01);if(now!==bar){bar=now;state=new Map()}
      if(item.rest)continue;
      item.heads=item.notes.map(n=>{
        const step=stepOf(n.midi),alter=ALTER[n.midi%12],before=state.get(step)||0;if(!item.tied)state.set(step,alter);
        return{note:n,step,sign:!item.tied&&alter!==before?(alter===1?"♯":alter===-1?"♭":"♮"):""};
      });
    }
    // Ligatures : croches et plus courtes d'un même temps.
    let run=[];const beams=[];
    const flush=()=>{if(run.length>1){beams.push(run);run.forEach(i=>{i.beamed=true})}run=[]};
    for(const item of items){
      const joins=!item.rest&&item.base<=.5,last=run[run.length-1];
      if(!joins||last&&Math.floor(last.at+.02)!==Math.floor(item.at+.02))flush();
      if(joins)run.push(item);
    }
    flush();
    return{items,beams};
  }

  const cache=new WeakMap();
  function staves(seg,piano,beatsPerBar){
    let done=cache.get(seg);if(done)return done;
    const options={start:seg.start,length:seg.length,beatsPerBar},read=list=>list.map(n=>({rel:n.rel,dur:n.dur,midi:piano?n.sound:n.written,source:n}));
    done=piano?[engrave(read(seg.notes.filter(n=>n.hand==="R")),options),engrave(read(seg.notes.filter(n=>n.hand==="L")),options)]:[engrave(read(seg.notes),options)];
    cache.set(seg,done);return done;
  }

  const INK="#171a17",FONT="Inter,'Segoe UI',sans-serif",MUSIC="'Bravura Text','Segoe UI Symbol','Apple Symbols','Noto Music','Times New Roman',serif";
  // Les clés varient selon la police : on les cale sur leur taille réelle.
  function clef(c,glyph,x,top,height){
    c.font=`100px ${MUSIC}`;c.textAlign="left";c.textBaseline="alphabetic";const m=c.measureText(glyph),real=m.actualBoundingBoxAscent+m.actualBoundingBoxDescent||100,size=100*height/real;
    c.font=`${size}px ${MUSIC}`;c.fillText(glyph,x,top+m.actualBoundingBoxAscent*size/100);
  }

  // Avec `o.page` ({from,to,cursor} en temps depuis le début du segment), la partition ne défile
  // plus : les mesures demandées remplissent la largeur et c'est la ligne de jeu qui avance.
  function paint(c,o){
    const {W,H,view,now,piano,beatsPerBar,page}=o,gap=piano?Math.max(5.5,Math.min(13,H/21)):Math.max(7,Math.min(14,H/16));
    // bottomStep : degré de la ligne du bas (Mi4 en clé de sol, Sol2 en clé de fa).
    const TREBLE=stepOf(64),BASS=stepOf(43);
    const lines=piano?[{top:H/2-gap*6.6,bottomStep:TREBLE,clef:"𝄞"},{top:H/2+gap*3,bottomStep:BASS,clef:"𝄢"}]:[{top:H/2-gap*3.6,bottomStep:TREBLE,clef:"𝄞"}];
    const headX=gap*4.6,origin=page?headX+gap*1.9:o.playX,beatW=page?(W-2-gap*.9-origin)/(page.to-page.from):0,pps=page?beatW/view[0].spb:o.pps,at=page?view[0].t0+page.from*view[0].spb:now,playX=page?origin+((page.cursor??page.from)-page.from)*beatW:o.playX,score=lines[0].top,foot=lines[lines.length-1].top+gap*4;
    c.clearRect(0,0,W,H);
    c.fillStyle="rgba(255,253,246,.75)";c.fillRect(0,score-gap*3,W,foot-score+gap*6);
    for(const l of view)if(l.kind==="listen"){const a=Math.max(0,origin+(l.t0+l.first*l.spb-at)*pps),b=Math.min(W,origin+(l.t0+l.seg.period*l.spb-at)*pps);if(b>a){c.fillStyle="rgba(120,180,200,.16)";c.fillRect(a,score-gap*3,b-a,foot-score+gap*6)}}
    c.fillStyle=INK;for(const s of lines)for(let k=0;k<5;k++)c.fillRect(0,Math.round(s.top+k*gap),W,1);

    // Ligne de jeu, sous les notes pour ne rien cacher.
    if(!o.still&&(!page||page.cursor!==null)){c.fillStyle="rgba(232,165,38,.95)";c.fillRect(playX-1.5,score-gap*3,3,foot-score+gap*6);}

    for(const l of view){
      const xAt=rel=>origin+(l.t0+rel*l.spb-at)*pps,unit=l.spb*pps;
      if(xAt(l.seg.period)<0||xAt(l.first)>W)continue;
      c.fillStyle=INK;
      for(let b=Math.ceil(page?page.from+.01:l.first),end=page?Math.min(page.to,l.seg.length):l.seg.length;b<=end;b++)if(o.isDownbeat(l.seg.start+b)){const signed=page&&staves(l.seg,piano,beatsPerBar).some(s=>s.items.some(i=>!i.rest&&Math.abs(i.rel-b)<.06&&i.heads.some(h=>h.sign))),x=page&&b>=page.to-.01?W-2:xAt(b)-gap*(signed?1.4:page?.95:1.25);if(x>0&&x<W)c.fillRect(Math.round(x),score,b===l.seg.length&&!l.focus?3:1.3,foot-score)}
      staves(l.seg,piano,beatsPerBar).forEach(({items,beams},index)=>{
        const staff=lines[index],bottom=staff.top+gap*4,middle=staff.bottomStep+4;
        const drawn=new Map(),tags=[],yOf=step=>bottom-(step-staff.bottomStep)*gap/2;
        // Très hautes ou très basses : écrites une octave plus près, avec 8va / 8vb.
        const fit=step=>{let shown=step,octave=0;while(shown>staff.bottomStep+14){shown-=7;octave++}while(shown<staff.bottomStep-7){shown+=7;octave--}return{shown,octave}};
        for(const item of items){
          const x=xAt(item.rel);if(x<-120||x>W+120||page&&(item.rel<page.from-.06||item.rel>=page.to-.06))continue;
          c.globalAlpha=l.focus&&(item.rel<l.focus[0]||item.rel>=l.focus[1])?.38:1;
          if(item.rest){c.fillStyle=c.strokeStyle=INK;rest(c,item,x,staff.top,gap);continue}
          const sounding=item.notes.some(n=>n.rel*l.spb+l.t0<=now+.005&&now<l.t0+(n.rel+Math.max(n.dur,.08))*l.spb);
          const color=sounding?"#b87605":INK;c.fillStyle=c.strokeStyle=color;
          const heads=item.heads.map(h=>({...h,...fit(h.step)})).sort((a,b)=>a.shown-b.shown),low=heads[0].shown,high=heads[heads.length-1].shown;
          const up=low+high<middle*2,stemX=up?x+gap*.58:x-gap*.58;let shifted=false,signs=0;
          heads.forEach((h,k)=>{
            const y=yOf(h.shown);shifted=k>0&&h.shown-heads[k-1].shown===1&&!shifted; // secondes côte à côte
            const hx=x+(shifted?gap*1.12:0);
            c.lineWidth=1.2;c.strokeStyle=INK;
            for(let s=staff.bottomStep-2;s>=h.shown;s-=2)line(c,hx-gap,yOf(s),hx+gap,yOf(s));
            for(let s=staff.bottomStep+10;s<=h.shown;s+=2)line(c,hx-gap,yOf(s),hx+gap,yOf(s));
            c.strokeStyle=color;head(c,hx,y,gap,item.base);
            for(let d=0;d<item.dots;d++){c.beginPath();c.arc(hx+gap*1.15+d*gap*.5,h.shown%2===staff.bottomStep%2?y-gap/2:y,gap*.17,0,7);c.fill()}
            if(h.sign){c.font=`${gap*2.1}px ${MUSIC}`;c.textAlign="right";c.textBaseline="middle";c.fillText(h.sign,x-gap*((page?.72:.85)+(signs++%2)*.85),y)}
            if(item.ties){const to=xAt(item.rel+item.base*(item.dots?1.5:1)),side=up?1:-1;c.lineWidth=1.4;c.beginPath();c.moveTo(hx+gap*.5,y+side*gap*.6);c.quadraticCurveTo((hx+to)/2,y+side*gap*1.5,to-gap*.5,y+side*gap*.6);c.stroke()}
          });
          const octave=heads.find(h=>h.octave)?.octave;
          if(octave){c.font=`italic 600 ${gap*1.05}px ${FONT}`;c.textAlign="center";c.textBaseline="middle";c.fillText(octave>0?(octave>1?"15ma":"8va"):(octave<-1?"15mb":"8vb"),x,octave>0?yOf(high)-gap*(up?4.6:1.6):yOf(low)+gap*(up?1.6:4.6))}
          drawn.set(item,{x,low,high,color});
          if(piano&&!item.tied){
            // Doigts conseillés : à côté de chaque note (fiche d'accord) ou empilés au-dessus / au-dessous.
            const marks=heads.map(h=>({y:yOf(h.shown),finger:h.note.source.finger,midi:h.note.midi}));c.fillStyle=color;c.textBaseline="middle";
            if(o.names){
              let last=Infinity;c.textAlign="left";c.font=`700 15px ${FONT}`;
              for(const m of marks){const y=Math.min(m.y,last-18);last=y;c.fillText(`${o.label(m.midi)}${m.finger?`   doigt ${m.finger}`:""}`,x+gap*2.4,y)}
            }else if(marks.some(m=>m.finger)&&unit*item.base>20){
              const right=index===0,above=Math.min(staff.top,yOf(high)-gap*(up?3.6:.6))-10,edge=right?(page?Math.max(above,score-gap*3+8+12*(marks.length-1)):above):Math.max(bottom,yOf(low)+gap*(up?.6:3.6))+10;c.textAlign="center";c.font=`700 11px ${FONT}`;
              (right?marks:[...marks].reverse()).forEach((m,k)=>{if(m.finger)c.fillText(m.finger,x+9,edge+(right?-1:1)*k*12)});
            }
          }
          if(item.base<4&&!item.beamed){
            const from=yOf(up?low:high),tip=yOf(up?high:low)+(up?-1:1)*gap*3.4;c.lineWidth=1.4;line(c,stemX,from,stemX,tip);
            for(let f=item.base,k=0;f<1;f*=2,k++){const y=tip+(up?1:-1)*k*gap*.8;c.lineWidth=2;c.beginPath();c.moveTo(stemX,y);c.quadraticCurveTo(stemX+gap*.25,y+(up?1:-1)*gap*.9,stemX+gap*.95,y+(up?1:-1)*gap*1.5);c.stroke()}
          }
          if(!piano&&!item.tied){
            // Sous la portée : nom de la note et pistons, pour apprendre à lire.
            const n=item.notes[0],tight=unit*(item.base<=.25?.17:item.base*.5)<30,size=!tight?14:page?Math.max(10,Math.min(13,unit*.23)):10;
            const name=tight&&page?o.label(n.midi).replace(/\d+$/,""):o.label(n.midi),valves=o.valves(n.midi);
            c.font=`700 ${size}px ${FONT}`;tags.push({x,name,valves,size,color,sounding,alpha:c.globalAlpha,w:Math.max(c.measureText(name).width,c.measureText(valves).width)/2});
          }
        }
        // Noms et pistons : on les écarte juste assez pour qu'ils ne se touchent jamais.
        tags.forEach((t,k)=>{const p=tags[k-1];if(p)t.x=Math.max(t.x,p.x+p.w+t.w+4)});
        for(let k=tags.length-1,edge=W;k>=0&&page;k--){const t=tags[k];t.x=Math.min(t.x,edge-t.w);edge=t.x-t.w-4}
        for(const t of tags){
          c.globalAlpha=t.alpha;c.textAlign="center";c.textBaseline="middle";c.fillStyle=t.color;c.font=`700 ${t.size}px ${FONT}`;c.fillText(t.name,t.x,foot+gap*4.6);
          c.font=`600 ${t.size}px ${FONT}`;c.fillStyle=t.sounding?t.color:"#63665d";c.fillText(t.valves,t.x,foot+gap*4.6+t.size*1.45);
        }
        for(const beam of beams){
          const spots=beam.map(i=>drawn.get(i));if(spots.some(s=>!s))continue;
          c.globalAlpha=l.focus&&(beam[0].rel<l.focus[0]||beam[0].rel>=l.focus[1])?.38:1;
          const low=Math.min(...spots.map(s=>s.low)),high=Math.max(...spots.map(s=>s.high)),up=low+high<middle*2,sign=up?-1:1,dx=up?gap*.58:-gap*.58;
          const y=yOf(up?high:low)+sign*gap*3.2,thick=gap*.48;
          spots.forEach(s=>{c.strokeStyle=s.color;c.lineWidth=1.4;line(c,s.x+dx,yOf(up?s.low:s.high),s.x+dx,y)});
          c.fillStyle=INK;
          for(let level=.5,k=0;level>=.125;level/=2,k++){
            const top=y-sign*k*gap*.78-(up?0:thick);
            for(let a=0;a<beam.length;a++){
              if(beam[a].base>level)continue;let b=a;while(b+1<beam.length&&beam[b+1].base<=level)b++;
              // Une figure courte isolée porte une demi-barre vers sa voisine.
              const x0=spots[a].x+dx,x1=b>a?spots[b].x+dx:x0+(a>0?-1:1)*gap;c.fillRect(Math.min(x0,x1)-.7,top,Math.abs(x1-x0)+1.4,thick);a=b;
            }
          }
          if(beam.every(i=>i.tuplet)&&beam.length%3===0){c.font=`italic 700 ${gap*1.05}px ${FONT}`;c.textAlign="center";c.textBaseline="middle";c.fillText(String(beam.length),(spots[0].x+spots[spots.length-1].x)/2+dx,y+sign*gap*1.1)}
        }
        c.globalAlpha=1;
      });
    }

    // Clés fixes à gauche.
    const fade=c.createLinearGradient(headX,0,headX+gap*1.5,0);fade.addColorStop(0,"#fbf8ef");fade.addColorStop(1,"rgba(251,248,239,0)");
    c.fillStyle="#fbf8ef";c.fillRect(0,score-gap*3,headX,foot-score+gap*6);if(!page){c.fillStyle=fade;c.fillRect(headX,score-gap*3,gap*1.5,foot-score+gap*6)}
    c.fillStyle=INK;for(const s of lines){for(let k=0;k<5;k++)c.fillRect(0,Math.round(s.top+k*gap),page?headX:headX+gap*1.5,1);if(s.clef==="𝄞")clef(c,s.clef,gap*.9,s.top-gap*1.4,gap*7);else clef(c,s.clef,gap*.9,s.top,gap*3.3)}
    if(piano)c.fillRect(0,score,2,foot-score);
    if(page?.tint){c.fillStyle=page.tint;c.fillRect(0,score-gap*3-4,W,4)}
    if(page?.label){c.fillStyle=page.tint||"#63665d";c.font=`700 12px ${FONT}`;c.textAlign="left";c.textBaseline="middle";c.fillText(page.label,4,score-gap*2.3)}
    return{left:origin,beatW};
  }

  function line(c,x0,y0,x1,y1){c.beginPath();c.moveTo(x0,y0);c.lineTo(x1,y1);c.stroke()}
  function head(c,x,y,gap,base){
    c.beginPath();c.ellipse(x,y,gap*(base===4?.78:.64),gap*.44,base===4?0:-.35,0,Math.PI*2);
    if(base>=2){c.lineWidth=gap*.2;c.stroke()}else c.fill();
  }
  function rest(c,item,x,top,gap){
    if(item.base===4)c.fillRect(x-gap*.7,top+gap,gap*1.4,gap*.5);
    else if(item.base===2)c.fillRect(x-gap*.7,top+gap*1.5,gap*1.4,gap*.5);
    else if(item.base===1){c.lineWidth=gap*.28;c.lineJoin="round";c.beginPath();c.moveTo(x-gap*.25,top+gap*.6);c.lineTo(x+gap*.35,top+gap*1.4);c.lineTo(x-gap*.2,top+gap*2);c.lineTo(x+gap*.35,top+gap*2.75);c.quadraticCurveTo(x-gap*.6,top+gap*2.5,x+gap*.05,top+gap*3.4);c.stroke()}
    else{
      const count=Math.round(Math.log2(1/item.base)),foot=top+gap*(2.2+count*.8);c.lineWidth=1.6;line(c,x+gap*.45,top+gap*1.2,x-gap*.1,foot);
      for(let k=0;k<count;k++){const y=top+gap*(1.45+k*.9),bx=x-gap*.35-k*gap*.18;c.beginPath();c.arc(bx,y,gap*.24,0,7);c.fill();c.beginPath();c.moveTo(bx,y+gap*.15);c.quadraticCurveTo(x,y+gap*.4,x+gap*(.4-k*.2),y-gap*.2);c.stroke()}
    }
    for(let d=0;d<item.dots;d++){c.beginPath();c.arc(x+gap*(.95+d*.5),top+gap*1.5,gap*.17,0,7);c.fill()}
  }

  const api={engrave,paint,stepOf};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.PracticeScore=api;
})(typeof globalThis!=="undefined"?globalThis:window);
