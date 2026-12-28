"use strict";

// Mode Clip : plein écran, fond animé par la musique, doigtés en perspective.
// `paint` reçoit tout ce qu'il lui faut ; le temps vient de la partition, donc
// l'image reste figée en pause et ne se décale jamais du son.
(function(root){
  const FONT="Inter,'Segoe UI',sans-serif",TITLE="Miracle,Georgia,serif",AHEAD=4.5,DEPTH=1.1;
  const rgba=(k,a)=>`rgba(${k[0]},${k[1]},${k[2]},${a})`,mix=(a,b,t)=>a.map((v,i)=>Math.round(v+(b[i]-v)*t)),clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
  const hex=text=>[1,3,5].map(i=>parseInt(text.slice(i,i+2),16));

  // Trois couleurs vives et bien distinctes, tirées de la pochette.
  function palette(image,fallback=["#e8a526","#ff5f6d","#5b8cff"]){
    const base=fallback.map(hex);if(!image)return base;
    const size=32,k=document.createElement("canvas");k.width=k.height=size;const c=k.getContext("2d",{willReadFrequently:true});c.drawImage(image,0,0,size,size);
    const d=c.getImageData(0,0,size,size).data,groups=Array.from({length:18},()=>({w:0,r:0,g:0,b:0}));
    for(let i=0;i<d.length;i+=4){
      const [r,g,b]=[d[i],d[i+1],d[i+2]],hi=Math.max(r,g,b),lo=Math.min(r,g,b),gap=hi-lo;if(hi<50||gap<30)continue;
      const hue=(hi===r?((g-b)/gap+6)%6:hi===g?(b-r)/gap+2:(r-g)/gap+4)*3,w=(gap/255)*(hi/255),q=groups[Math.floor(hue)%18];q.w+=w;q.r+=r*w;q.g+=g*w;q.b+=b*w;
    }
    const found=[];
    groups.map((q,hue)=>({...q,hue})).filter(q=>q.w>.6).sort((a,b)=>b.w-a.w).forEach(q=>{
      if(found.length<3&&found.every(f=>Math.min(Math.abs(f.hue-q.hue),18-Math.abs(f.hue-q.hue))>=3))found.push(q);
    });
    const colors=found.map(q=>{const v=[q.r/q.w,q.g/q.w,q.b/q.w],top=Math.max(...v);return v.map(x=>Math.round(x*Math.min(2.2,245/top)))}); // éclaircies : lisibles sur fond sombre
    while(colors.length<3)colors.push(base[colors.length]);return colors;
  }

  let back=null,backCtx=null;
  function backdrop(c,s){
    const {W,H,beat,look,level}=s,w=Math.max(24,Math.round(W/12)),h=Math.max(24,Math.round(H/12));
    if(!back){back=document.createElement("canvas");backCtx=back.getContext("2d")}
    if(back.width!==w||back.height!==h){back.width=w;back.height=h}
    const b=backCtx,colors=look.colors,scene=beat/(s.beatsPerBar*8),turn=Math.floor(scene),blend=clamp((scene-turn)*8-7); // les couleurs tournent toutes les 8 mesures
    b.globalCompositeOperation="source-over";b.globalAlpha=1;b.fillStyle="#08080d";b.fillRect(0,0,w,h);
    if(look.image){
      const zoom=Math.max(w/look.image.width,h/look.image.height)*(1.15+.08*Math.sin(beat*.05)+level.low*.05),iw=look.image.width*zoom,ih=look.image.height*zoom;
      b.globalAlpha=.42;b.drawImage(look.image,(w-iw)/2+Math.sin(beat*.04)*w*.03,(h-ih)/2,iw,ih);b.globalAlpha=1;
    }
    b.globalCompositeOperation="lighter";
    for(let i=0;i<4;i++){
      const color=mix(colors[(i+turn)%3],colors[(i+turn+1)%3],blend),a=beat*(.05+i*.013)+i*1.9,x=w*(.5+.42*Math.cos(a)),y=h*(.42+.36*Math.sin(a*1.3+i)),r=Math.max(w,h)*(.34+.05*i+level.low*.12);
      const g=b.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,rgba(color,.34+level.low*.22));g.addColorStop(1,rgba(color,0));b.fillStyle=g;b.fillRect(0,0,w,h);
    }
    c.imageSmoothingEnabled=true;c.imageSmoothingQuality="high";c.drawImage(back,0,0,w,h,0,0,W,H);
    const dark=c.createLinearGradient(0,0,0,H);dark.addColorStop(0,"rgba(5,5,10,.5)");dark.addColorStop(.35,"rgba(5,5,10,.18)");dark.addColorStop(1,"rgba(5,5,10,.78)");c.fillStyle=dark;c.fillRect(0,0,W,H);
  }

  function sparks(c,s){
    const {W,H,beat,look,level}=s;c.globalCompositeOperation="lighter";
    for(let i=0;i<46;i++){
      const seed=Math.sin(i*127.1)*43758.5,x=seed-Math.floor(seed),speed=.02+(i%7)*.006,y=1-((beat*speed+x*7+i*.37)%1),size=(1+(i%4)*.7)*(1+level.high*1.6);
      c.globalAlpha=.5*Math.sin(Math.PI*y)*(.5+level.high);c.fillStyle=rgba(look.colors[i%3],1);c.beginPath();c.arc(((x*1.7+Math.sin(beat*.05+i)*.03)%1)*W,y*H,size,0,7);c.fill();
    }
    c.globalAlpha=1;c.globalCompositeOperation="source-over";
  }

  // Le trait : la vraie onde de la musique, étirée sur toute la largeur.
  function wave(c,s,y,height){
    const {W,look,samples}=s;if(!samples)return;const count=44,step=Math.floor(samples.length/count);
    c.globalCompositeOperation="lighter";c.lineJoin="round";
    for(const [side,color] of [[1,look.colors[0]],[-.7,look.colors[1]]]){
      c.beginPath();let px=0,py=y;c.moveTo(0,y);for(let i=1;i<=count;i++){let v=0;for(let k=0;k<step;k++)v+=samples[Math.min(samples.length-1,i*step+k)]/step;const x=i/count*W,edge=Math.sin(Math.PI*i/count);const ny=y+Math.tanh(v*side*2.2)*height*edge;c.quadraticCurveTo(px,py,(px+x)/2,(py+ny)/2);px=x;py=ny}c.lineTo(W,y);
      for(const [width,alpha] of [[14,.08],[6,.16],[2,.75]]){c.lineWidth=width;c.strokeStyle=rgba(color,alpha);c.stroke()}
    }
    c.globalCompositeOperation="source-over";
  }

  function titles(c,s,alpha,top,room){
    if(alpha<=0)return;const {W,look}=s,size=Math.min(room*.5,W*.5,300),x=W/2;c.save();c.globalAlpha=alpha;c.textAlign="center";c.textBaseline="alphabetic";
    let y=top;
    if(look.image){
      const side=size*(1+s.level.low*.03),left=x-side/2,up=y+(size-side)/2;c.shadowColor=rgba(look.colors[0],.7);c.shadowBlur=50;c.fillStyle="#000";c.beginPath();c.roundRect(left,up,side,side,14);c.fill();c.shadowBlur=0;
      c.save();c.beginPath();c.roundRect(left,up,side,side,14);c.clip();c.drawImage(look.image,left,up,side,side);c.restore();y+=size;
    }else y+=size*.45;
    let font=Math.min(64,W*.1);c.font=`500 ${font}px ${TITLE}`;while(c.measureText(s.title).width>W*.9&&font>22){font-=2;c.font=`500 ${font}px ${TITLE}`}
    c.fillStyle="#fffaf0";c.fillText(s.title,x,y+font*1.25);
    if(s.artist){c.font=`500 ${Math.max(13,Math.min(17,W*.036))}px ${FONT}`;c.fillStyle="rgba(255,250,240,.82)";c.fillText(s.artist,x,y+font*1.25+30,W*.9)}
    c.restore();
  }

  function trumpet(c,s){
    const {W,H,now,loop:l,look,level}=s,cx=W/2,laneW=Math.min(W*.27,H*.24,190),hitY=H*(H>W?.72:.74),topY=H*.2,vx=cx+Math.sin(s.beat*.03)*W*.05;
    const flat=s.flat,reach=flat?hitY/s.pps:AHEAD,at=(x,dt)=>{if(flat)return[x,hitY-dt*s.pps,1];const z=1+Math.max(dt,-.25)*DEPTH;return[vx+(x-vx)/z,topY+(hitY-topY)/z,1/z]};
    const quad=(x0,x1,t0,t1)=>{const [a,ay]=at(x0,t0),[b]=at(x1,t0),[d,dy]=at(x1,t1),[e]=at(x0,t1);c.beginPath();c.moveTo(a,ay);c.lineTo(b,ay);c.lineTo(d,dy);c.lineTo(e,dy);c.closePath();return[ay,dy]};
    const left=cx-laneW*1.5,edge=k=>left+k*laneW;

    // La route et ses lignes de lumière.
    const floor=c.createLinearGradient(0,topY,0,hitY);floor.addColorStop(0,"rgba(6,6,14,0)");floor.addColorStop(1,"rgba(6,6,14,.72)");quad(edge(0),edge(3),0,reach);c.fillStyle=floor;c.fill();
    c.globalCompositeOperation="lighter";
    const first=Math.ceil((now-l.t0)/l.spb);
    for(let b=first;(l.t0+b*l.spb-now)<reach;b++){
      const dt=l.t0+b*l.spb-now,[x0,y,z]=at(edge(0),dt),[x1]=at(edge(3),dt),strong=b%s.beatsPerBar===0;c.globalAlpha=(strong?.5:.18)*clamp((reach-dt)/1.5);c.fillStyle="#fff";c.fillRect(x0,y,x1-x0,Math.max(1,(strong?3:2)*z));
    }
    c.globalAlpha=1;
    for(let k=0;k<4;k++){
      const [x0,y0]=at(edge(k),0),[x1,y1]=at(edge(k),reach),g=c.createLinearGradient(x0,y0,x1,y1),color=look.colors[Math.min(2,k)];g.addColorStop(0,rgba(color,.85));g.addColorStop(1,rgba(color,0));c.strokeStyle=g;
      for(const [width,alpha] of [[9+level.low*8,.22],[2,1]]){c.globalAlpha=alpha;c.lineWidth=width;c.beginPath();c.moveTo(x0,y0);c.lineTo(x1,y1);c.stroke()}
    }
    c.globalAlpha=1;

    let active=null,next=null,last=null;const visible=[];
    for(const n of l.seg.notes){
      const a=l.t0+n.rel*l.spb-now,z=a+n.dur*l.spb;if(a>reach){next||=n;break}
      if(a<=0)last=n;else next||=n;if(z<=0)continue;if(a<=0)active=n;visible.push([n,a,z]);
    }
    const pressed=active?s.valves(active.written):[];
    for(const k of pressed){quad(edge(k-1),edge(k),0,reach);const g=c.createLinearGradient(0,hitY,0,topY);g.addColorStop(0,rgba(look.colors[k-1],.4));g.addColorStop(1,rgba(look.colors[k-1],0));c.fillStyle=g;c.fill()}
    c.globalCompositeOperation="source-over";

    // Les notes, de la plus lointaine à la plus proche.
    for(const [n,a,z] of visible.reverse()){
      const v=s.valves(n.written),near=Math.max(0,a),far=Math.max(near+.03,Math.min(reach,z-.035)),fade=clamp((reach-near)/1.1),live=a<=0;
      const block=(x0,x1,color,strong)=>{
        c.globalAlpha=fade*.35;c.fillStyle=rgba(color,1);quad(x0-laneW*.05,x1+laneW*.05,near,Math.min(reach,far+.03));c.fill();
        const [y0,y1]=quad(x0,x1,near,far),g=c.createLinearGradient(0,y0,0,y1),light=mix(color,[255,255,255],live?.65:.3);g.addColorStop(0,rgba(light,strong));g.addColorStop(1,rgba(color,strong*.8));c.globalAlpha=fade;c.fillStyle=g;c.fill();c.lineWidth=1.5;c.strokeStyle="rgba(255,255,255,.75)";c.stroke();
      };
      if(v.length)for(const k of v)block(edge(k-1)+laneW*.13,edge(k)-laneW*.13,look.colors[k-1],.95);
      else block(edge(0)+laneW*.13,edge(3)-laneW*.13,[255,244,214],.5);
      const [lx,ly,scale]=at(edge(0),near);
      if(scale>.4&&!live){c.globalAlpha=fade;c.fillStyle="#fff";c.textAlign="right";c.textBaseline="middle";c.font=`700 ${Math.round(24*scale)}px ${FONT}`;const label=s.name(n.written);c.fillText(label,Math.max(lx-14*scale,c.measureText(label).width+6),ly-10*scale)}
    }
    c.globalAlpha=1;

    // Les trois pistons : ils s'enfoncent et s'allument.
    const r=Math.min(laneW*.33,54);
    for(let k=1;k<=3;k++){
      const on=pressed.includes(k),x=edge(k-1)+laneW/2,y=hitY+r*.35+(on?5:0),color=look.colors[k-1];
      if(on){c.globalCompositeOperation="lighter";const g=c.createRadialGradient(x,y,r*.4,x,y,r*2.3);g.addColorStop(0,rgba(color,.75));g.addColorStop(1,rgba(color,0));c.fillStyle=g;c.beginPath();c.arc(x,y,r*2.3,0,7);c.fill();c.globalCompositeOperation="source-over"}
      c.beginPath();c.arc(x,y,on?r*.96:r,0,7);c.fillStyle=on?rgba(mix(color,[255,255,255],.35),1):"rgba(10,10,18,.85)";c.fill();c.lineWidth=3;c.strokeStyle=rgba(on?[255,255,255]:color,1);c.stroke();
      c.fillStyle=on?"#0a0a12":"#fff";c.textAlign="center";c.textBaseline="middle";c.font=`700 ${Math.round(r*.72)}px ${FONT}`;c.fillText(k,x,y+1);
    }
    if(last&&s.playing){ // onde de choc à l'attaque
      const age=now-(l.t0+last.rel*l.spb);
      if(age>=0&&age<.45){const v=s.valves(last.written),spots=v.length?v:[1,2,3];c.globalCompositeOperation="lighter";c.lineWidth=4*(1-age/.45);for(const k of spots){c.strokeStyle=rgba(v.length?look.colors[k-1]:[255,244,214],1-age/.45);c.beginPath();c.arc(edge(k-1)+laneW/2,hitY+r*.35,r*(1+age*2.6),0,7);c.stroke()}c.globalCompositeOperation="source-over"}
    }
    const textY=hitY+r*1.35+Math.min(44,H*.05),big=Math.min(58,H*.075);c.textBaseline="middle";c.textAlign="center";
    if(active){c.fillStyle="#fffaf0";c.font=`500 ${big}px ${TITLE}`;c.fillText(s.name(active.written),cx,textY);if(!pressed.length){c.font=`600 14px ${FONT}`;c.fillText("à vide",cx,textY+big*.72)}}
    else if(next){const wait=l.t0+next.rel*l.spb-now;if(wait<AHEAD){c.globalAlpha=.75;c.fillStyle="#fffaf0";c.font=`500 ${big*.8}px ${TITLE}`;c.fillText(s.name(next.written),cx,textY);c.globalAlpha=1}}
  }

  // Le clavier en perspective : chaque note roule vers sa touche.
  function pianoRoad(c,s){
    const {W,H,now,loop:l,look,keys,hit}=s,deep=.62,topY=H*.13,vx=W/2+Math.sin(s.beat*.03)*W*.03,colors={R:look.colors[0],L:look.colors[1]};
    const at=(x,dt)=>{const z=1+Math.max(0,dt)*deep;return[vx+(x-vx)/z,topY+(hit-topY)/z,1/z]};
    const quad=(x0,x1,t0,t1)=>{const [a,ay]=at(x0,t0),[b]=at(x1,t0),[d,dy]=at(x1,t1),[e]=at(x0,t1);c.beginPath();c.moveTo(a,ay);c.lineTo(b,ay);c.lineTo(d,dy);c.lineTo(e,dy);c.closePath();return[ay,dy]};
    const left=keys.left,right=left+keys.width,floor=c.createLinearGradient(0,topY,0,hit);floor.addColorStop(0,"rgba(6,6,14,0)");floor.addColorStop(1,"rgba(6,6,14,.72)");quad(left,right,0,AHEAD);c.fillStyle=floor;c.fill();
    c.globalCompositeOperation="lighter";
    for(let b=Math.ceil((now-l.t0)/l.spb);l.t0+b*l.spb-now<AHEAD;b++){const dt=l.t0+b*l.spb-now,[x0,y,z]=at(left,dt),[x1]=at(right,dt),strong=b%s.beatsPerBar===0;c.globalAlpha=(strong?.5:.16)*clamp((AHEAD-dt)/1.5);c.fillStyle="#fff";c.fillRect(x0,y,x1-x0,Math.max(1,(strong?3:2)*z))}
    const lines=[...keys.map].filter(([m,k])=>!k.black&&m%12===0).map(([,k])=>k.x);if(!lines.includes(left))lines.unshift(left);lines.push(right);
    lines.forEach((x,k)=>{const [x0,y0]=at(x,0),[x1,y1]=at(x,AHEAD),g=c.createLinearGradient(x0,y0,x1,y1),outer=k===0||k===lines.length-1,color=look.colors[k%3];g.addColorStop(0,rgba(color,outer?.9:.4));g.addColorStop(1,rgba(color,0));c.strokeStyle=g;for(const [width,alpha] of outer?[[9+s.level.low*8,.22],[2,1]]:[[1.500,1]]){c.globalAlpha=alpha;c.lineWidth=width;c.beginPath();c.moveTo(x0,y0);c.lineTo(x1,y1);c.stroke()}});
    c.globalAlpha=1;c.globalCompositeOperation="source-over";
    const seen=[];for(const n of l.seg.notes){const a=l.t0+n.rel*l.spb-now,z=a+n.dur*l.spb-.03;if(a>AHEAD)break;if(z>0&&keys.map.has(n.sound))seen.push([n,a,z])}
    for(const [n,a,z] of seen.reverse()){
      const k=keys.map.get(n.sound),color=colors[n.hand]||look.colors[2],live=a<=0,near=Math.max(0,a),far=Math.max(near+.05,Math.min(AHEAD,z)),fade=clamp((AHEAD-near)/1.2),x0=k.x+(k.black?0:k.w*.1),x1=k.x+k.w-(k.black?0:k.w*.1);
      if(live){c.globalCompositeOperation="lighter";const g=c.createLinearGradient(0,hit,0,topY);g.addColorStop(0,rgba(color,.5));g.addColorStop(1,rgba(color,0));quad(x0,x1,0,AHEAD);c.fillStyle=g;c.fill();const r=k.w*1.600,h=c.createRadialGradient((x0+x1)/2,hit,2,(x0+x1)/2,hit,r);h.addColorStop(0,rgba(color,.8));h.addColorStop(1,rgba(color,0));c.fillStyle=h;c.fillRect((x0+x1)/2-r,hit-r,2*r,r);c.globalCompositeOperation="source-over"}
      c.globalAlpha=fade*.35;c.fillStyle=rgba(color,1);quad(x0-4,x1+4,near,Math.min(AHEAD,far+.03));c.fill();
      const [y0,y1]=quad(x0,x1,near,far),g=c.createLinearGradient(0,y0,0,y1);g.addColorStop(0,rgba(mix(color,[255,255,255],live?.65:.35),1));g.addColorStop(1,rgba(color,.85));c.globalAlpha=fade;c.fillStyle=g;c.fill();c.lineWidth=1.300;c.strokeStyle="rgba(255,255,255,.75)";c.stroke();
      const [xm,ym,scale]=at((x0+x1)/2,near),size=(k.w>=26?14:10)*Math.max(.6,scale);
      if(y0-y1>=size+3&&(x1-x0)*scale>=13){c.fillStyle="#0a0a12";c.textAlign="center";c.textBaseline="middle";c.font=`700 ${size}px ${FONT}`;c.fillText(s.name(n.sound),xm,ym-size*.75);if(n.finger&&y0-y1>=size*2.4)c.fillText(n.finger,xm,ym-size*1.850)}
      c.globalAlpha=1;
    }
  }

  // L'accord en cours et le suivant, en grand.
  function chordTitle(c,s,y){
    if(!s.chord)return;const [now,next]=s.chord,size=Math.min(54,s.W*.085);c.textAlign="center";c.textBaseline="middle";c.shadowColor="rgba(0,0,0,.7)";c.shadowBlur=14;c.fillStyle="#fffaf0";c.font=`500 ${size}px ${TITLE}`;c.fillText(now,s.W/2,y);
    if(next){c.font=`600 ${Math.max(14,size*.32)}px ${FONT}`;c.globalAlpha*=.85;c.fillText(`puis ${next}`,s.W/2,y+size*.8)}c.shadowBlur=0;
  }

  function piano(c,s){
    const {now,loop:l,look,keys,hit,pps,handColors}=s;c.textAlign="center";c.textBaseline="middle";
    const shade=c.createLinearGradient(0,0,0,hit);shade.addColorStop(0,"rgba(6,6,14,0)");shade.addColorStop(1,"rgba(6,6,14,.55)");c.fillStyle=shade;c.fillRect(keys.left,0,keys.width,hit);
    const colors={R:look.colors[0],L:look.colors[1]};
    for(const n of l.seg.notes){
      const a=l.t0+n.rel*l.spb-now,y=hit-a*pps,h=Math.max(8,n.dur*l.spb*pps-4);if(y-h>hit)continue;if(y<0)break;
      const k=keys.map.get(n.sound);if(!k)continue;const live=y>=hit,x=k.x+(k.black?0:k.w*.12),w=k.black?k.w:k.w*.76,bottom=Math.min(y,hit),top=y-h,color=colors[n.hand]||look.colors[2],fade=clamp(y/140);
      if(live){c.globalCompositeOperation="lighter";const g=c.createLinearGradient(0,hit,0,hit-190);g.addColorStop(0,rgba(color,.55));g.addColorStop(1,rgba(color,0));c.fillStyle=g;c.fillRect(x-w*.5,hit-190,w*2,190);c.globalCompositeOperation="source-over"}
      c.globalAlpha=fade*.3;c.fillStyle=rgba(color,1);c.beginPath();c.roundRect(x-4,top-4,w+8,bottom-top+8,9);c.fill();
      c.globalAlpha=fade;const g=c.createLinearGradient(0,bottom,0,top);g.addColorStop(0,rgba(mix(color,[255,255,255],live?.65:.35),1));g.addColorStop(1,rgba(color,.85));c.fillStyle=g;c.beginPath();c.roundRect(x,top,w,bottom-top,Math.min(6,(bottom-top)/2));c.fill();c.lineWidth=1.3;c.strokeStyle="rgba(255,255,255,.75)";c.stroke();
      if(w>=15&&bottom-top>=16){c.fillStyle="#0a0a12";c.font=`700 ${w>=26?13:9}px ${FONT}`;c.fillText(s.name(n.sound),x+w/2,bottom-10);if(n.finger&&bottom-top>=34)c.fillText(n.finger,x+w/2,bottom-26)}
      c.globalAlpha=1;
    }
  }

  // Les paroles, en haut : la ligne chantée se remplit au fil des notes, la suivante attend dessous.
  function lyrics(c,s){
    const {W,H,look}=s,{text,fill,next,alpha}=s.lyrics,size=Math.round(clamp(W*.036,20,38)),small=Math.round(size*.62),room=Math.min(W*.86,900),top=H*(H>W?.105:.085);
    const shade=c.createLinearGradient(0,0,0,H*.27);shade.addColorStop(0,"rgba(5,5,10,.72)");shade.addColorStop(1,"rgba(5,5,10,0)");c.fillStyle=shade;c.fillRect(0,0,W,H*.27);
    c.save();c.textBaseline="middle";c.textAlign="left";
    const rows=(words,font)=>{c.font=font;const list=[];let row="";for(const w of words.split(/\s+/)){const t=row?`${row} ${w}`:w;if(row&&c.measureText(t).width>room){list.push(row);row=w}else row=t}if(row)list.push(row);return list.map(r=>[r,c.measureText(r).width])};
    let y=top;
    if(text){
      const list=rows(text,`700 ${size}px ${FONT}`);let left=fill*list.reduce((a,r)=>a+r[1],0);c.globalAlpha=alpha;c.shadowColor="rgba(0,0,0,.75)";c.shadowBlur=12;
      for(const [row,width] of list){
        const x=(W-width)/2;c.fillStyle="rgba(255,250,240,.62)";c.fillText(row,x,y);
        if(left>0){c.save();c.beginPath();c.rect(x-2,y-size,Math.min(left,width)+2,size*2);c.clip();c.fillStyle=rgba(mix(look.colors[0],[255,255,255],.45),1);c.fillText(row,x,y);c.restore()}
        left-=width;y+=size*1.22;
      }
    }
    if(next){c.globalAlpha=.6;c.shadowColor="rgba(0,0,0,.75)";c.shadowBlur=8;c.fillStyle="#fffaf0";for(const [row,width] of rows(next,`500 ${small}px ${FONT}`)){c.fillText(row,(W-width)/2,y);y+=small*1.25}}
    c.restore();
  }

  // Bandes noires de cinéma, seulement quand l'écran est assez large.
  function frame(c,s){if(s.W<s.H*1.4)return;const h=s.H*.045;c.fillStyle="#000";c.fillRect(0,0,s.W,h);if(!s.piano)c.fillRect(0,s.H-h,s.W,h)}

  function paint(c,s){
    const {W,H,loop:l,now}=s;c.globalAlpha=1;c.globalCompositeOperation="source-over";
    // +64 : pendant le décompte, le temps est négatif
    const scenery={...s,beat:Math.max(0,s.beat+64)};backdrop(c,scenery);sparks(c,scenery);wave(c,s,H*(s.piano?.3:.34),H*.2);
    const first=l.seg.notes.find(n=>n.rel>=s.beat-.01),wait=first?first.rel-s.beat:0,opening=!l.seg.notes.length||s.beat<l.seg.notes[0].rel;
    const alpha=opening&&(!s.playing||wait>4)?1:opening?clamp((wait-2)/2):0;
    c.globalAlpha=1-alpha*.75;if(!s.piano)trumpet(c,s);else if(s.flat)piano(c,s);else pianoRoad(c,s);const sung=s.lyrics&&(!opening||s.playing);if(!opening)chordTitle(c,s,H*(s.lyrics?.26:.12));c.globalAlpha=1;if(sung&&alpha<.5)lyrics(c,s);
    if(alpha>0){c.fillStyle=`rgba(5,5,10,${alpha*.45})`;c.fillRect(0,0,W,H)}
    const room=s.piano?s.hit:H*.86;titles(c,s,alpha,room*(H>W?.14:.09),room);
    if(s.message){c.textAlign="center";c.textBaseline="middle";c.font=`700 ${Math.min(22,W*.05)}px ${FONT}`;c.fillStyle="#fff";c.shadowColor="rgba(0,0,0,.8)";c.shadowBlur=12;c.fillText(s.message,W/2,alpha>.5?(s.piano?room*.93:H*(H>W?.84:.89)):H*(sung?.25:.13));c.shadowBlur=0}
    frame(c,s);
  }

  root.PracticeClip={paint,palette};
})(typeof globalThis!=="undefined"?globalThis:window);
