"use strict";

// Pistes séparées (voix, batterie, basse…). Ce fichier est chargé deux fois :
// - dans le fil audio : un mélangeur qui lit toutes les pistes au même échantillon près,
//   et change la vitesse sans changer la hauteur (mêmes points de coupe pour toutes les pistes) ;
// - dans la page : un lecteur qui se pilote comme un élément <audio>.
(function(root){
  const FADE=640,SEARCH=480,SEGMENT=2048,NEAR=4;

  // Cœur du mélangeur, sans dépendance au navigateur (testé à part).
  class Mixer{
    constructor(){this.stems=[];this.length=0;this.gains=[];this.targets=[];this.rate=1;this.pitch=1;this.playing=false;this.ideal=0;this.read=0;this.old=0;this.fade=0;this.until=0;this.peaks=[]}
    load(stems){this.stems=stems;this.length=stems.reduce((m,s)=>Math.max(m,s[0].length),0);this.targets=stems.map((_,k)=>this.targets[k]??1);this.gains=[...this.targets];this.peaks=stems.map(()=>0)}
    seek(at){this.ideal=at;this.read=this.old=Math.round(at);this.fade=0;this.until=SEGMENT}
    mono(at){let v=0;for(let k=0;k<this.stems.length;k++){const [l,r]=this.stems[k];if(at>=0&&at<l.length)v+=(l[at]+r[at])*this.targets[k]}return v}
    // Rejoint la position voulue en sautant là où l'onde ressemble le plus à la suite naturelle.
    splice(){
      const start=Math.floor(this.read),part=this.read-start,goal=Math.round(this.ideal),gap=goal-start;
      if(this.rate===this.pitch&&Math.abs(gap)<=SEARCH||gap===0)return;
      const count=FADE/NEAR,wanted=new Float32Array(count),span=new Float32Array(2*SEARCH+FADE+1);
      for(let k=0;k<count;k++)wanted[k]=this.mono(start+k*NEAR);
      for(let k=0;k<span.length;k++)span[k]=this.mono(goal-SEARCH+k);
      const match=d=>{let dot=0,power=1;for(let k=0;k<count;k++){const v=span[d+k*NEAR];dot+=v*wanted[k];power+=v*v}return dot/Math.sqrt(power)};
      let best=SEARCH,score=match(SEARCH);
      for(let d=0;d<=2*SEARCH;d+=NEAR){const v=match(d);if(v>score){score=v;best=d}}
      for(let d=Math.max(0,best-NEAR+1),end=Math.min(2*SEARCH,best+NEAR-1);d<=end;d++){const v=match(d);if(v>score){score=v;best=d}}
      this.old=this.read;this.read=goal-SEARCH+best+part;this.fade=FADE;
    }
    // Changer la hauteur, c'est lire plus ou moins vite ; les raccords gardent la vitesse voulue.
    bend(left,right){
      const count=left.length,stems=this.stems,step=this.pitch;
      const at=(x,i,t)=>{if(i<1||i+2>=x.length)return 0;const a=x[i-1],b=x[i],c=x[i+1],d=x[i+2],e=.5*(c-a),f=a-2.5*b+2*c-.5*d,g=.5*(d-a)+1.5*(b-c);return((g*t+f)*t+e)*t+b};
      for(let i=0;i<count;i++){
        if(this.until--<=0){this.splice();this.until=SEGMENT}
        const a=Math.floor(this.read),s=this.read-a,b=Math.floor(this.old),t=this.old-b,mix=this.fade>0?this.fade/FADE:0;let l=0,r=0;
        for(let k=0;k<stems.length;k++){
          const g=this.gains[k]+=(this.targets[k]-this.gains[k])*.002;if(g<.0005)continue;const [x,y]=stems[k];let u=at(x,a,s),v=at(y,a,s);
          if(mix){u=u*(1-mix)+at(x,b,t)*mix;v=v*(1-mix)+at(y,b,t)*mix}
          l+=u*g;r+=v*g;if((i&15)===0)this.peaks[k]=Math.max(this.peaks[k]*.985,Math.abs(u+v)*g/65536);
        }
        left[i]=l/32768;right[i]=r/32768;this.read+=step;if(this.fade>0){this.old+=step;this.fade--}this.ideal+=this.rate;
      }
      if(this.ideal>=this.length)this.playing=false;
    }
    render(left,right){
      if(this.playing&&this.pitch!==1)return this.bend(left,right);
      if(this.read%1||this.old%1){this.read=Math.round(this.read);this.old=Math.round(this.old)}
      if(!this.playing)return;const count=left.length,stems=this.stems;
      for(let i=0;i<count;i++){
        if(this.until--<=0){this.splice();this.until=SEGMENT}
        const a=this.read,b=this.old,mix=this.fade>0?this.fade/FADE:0;let l=0,r=0;
        for(let k=0;k<stems.length;k++){
          const g=this.gains[k]+=(this.targets[k]-this.gains[k])*.002;if(g<.0005)continue;const [x,y]=stems[k];
          let u=a>=0&&a<x.length?x[a]:0,v=a>=0&&a<x.length?y[a]:0;
          if(mix){u=u*(1-mix)+(b>=0&&b<x.length?x[b]:0)*mix;v=v*(1-mix)+(b>=0&&b<x.length?y[b]:0)*mix}
          l+=u*g;r+=v*g;if((i&15)===0)this.peaks[k]=Math.max(this.peaks[k]*.985,Math.abs(u+v)*g/65536);
        }
        left[i]=l/32768;right[i]=r/32768;this.read++;if(this.fade>0){this.old++;this.fade--}this.ideal+=this.rate;
      }
      if(this.ideal>=this.length)this.playing=false;
    }
  }

  if(typeof registerProcessor==="function"){
    registerProcessor("stem-mixer",class extends AudioWorkletProcessor{
      constructor(){
        super();const m=this.mixer=new Mixer();this.epoch=0;this.count=0;this.alive=true;
        this.port.onmessage=({data})=>{
          if(data.stems)m.load(data.stems);if(data.gains)m.targets=data.gains;if(data.rate)m.rate=data.rate;if(data.pitch)m.pitch=data.pitch;
          if(data.at!==undefined)m.seek(data.at);if(data.playing!==undefined)m.playing=data.playing;if(data.epoch)this.epoch=data.epoch;if(data.close)this.alive=false;
        };
      }
      process(_,outputs){
        const [l,r]=outputs[0],m=this.mixer,was=m.playing,at=m.ideal;if(r)m.render(l,r);
        if(was&&(this.count++%8===0||!m.playing))this.port.postMessage({frame:currentFrame,at,epoch:this.epoch,ended:!m.playing,peaks:m.peaks});
        return this.alive;
      }
    });
    return;
  }

  // ---------- Page ----------
  const NAMES=[["voix",/voi[xc]|vocal|chant|sing/i],["batterie",/batterie|drum|perc/i],["basse",/bass/i],["piano",/piano|keys|clavier/i],["guitare",/guitar/i],["autres",/autre|other|instru|synth|reste/i]];
  const LABELS={voix:"Voix",batterie:"Batterie",basse:"Basse",piano:"Piano",guitare:"Guitare",autres:"Autres sons"};

  // Un .zip de pistes : {music, stems:[{key,label,blob}]}
  async function unzip(file){
    const b=new Uint8Array(await file.arrayBuffer()),v=new DataView(b.buffer);let end=b.length-22;
    while(end>=0&&v.getUint32(end,true)!==0x06054b50)end--;if(end<0)throw new Error("Ce fichier .zip est illisible.");
    let at=v.getUint32(end+16,true);const out={music:null,stems:[]},type={mp3:"audio/mpeg",m4a:"audio/mp4",wav:"audio/wav",flac:"audio/flac",ogg:"audio/ogg"};
    for(let n=v.getUint16(end+10,true);n>0&&v.getUint32(at,true)===0x02014b50;n--){
      const method=v.getUint16(at+10,true),size=v.getUint32(at+20,true),long=v.getUint16(at+28,true),local=v.getUint32(at+42,true),name=new TextDecoder().decode(b.subarray(at+46,at+46+long)).split("/").pop();
      at+=46+long+v.getUint16(at+30,true)+v.getUint16(at+32,true);const ext=name.split(".").pop().toLowerCase();if(!type[ext]||name.startsWith("."))continue;
      const from=local+30+v.getUint16(local+26,true)+v.getUint16(local+28,true);let blob=new Blob([b.subarray(from,from+size)],{type:type[ext]});
      if(method===8)blob=new Blob([await new Response(blob.stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()],{type:type[ext]});
      if(/^musique\./i.test(name)){out.music=new File([blob],name,{type:type[ext]});continue}
      const key=NAMES.find(x=>x[1].test(name))?.[0];if(key&&!out.stems.some(s=>s.key===key))out.stems.push({key,label:LABELS[key],blob});
    }
    if(out.stems.length<2)throw new Error("Je ne trouve pas de pistes dans ce .zip.");
    const order=k=>NAMES.findIndex(x=>x[0]===k);out.stems.sort((x,y)=>order(x.key)-order(y.key));return out;
  }

  // Un .zip, ou plusieurs fichiers audio reconnus par leur nom ; celui qui n'est pas une piste est la chanson.
  async function collect(files){
    const pack=files.find(f=>/\.zip$/i.test(f.name));if(pack)return unzip(pack);const out={music:null,stems:[]};
    for(const f of files){const last=f.name.replace(/\.[^.]+$/,"").split(/\s+-\s+|[_()[\]]/).filter(x=>x.trim()).pop()||f.name,key=files.length>1&&NAMES.find(x=>x[1].test(last))?.[0];if(key&&!out.stems.some(s=>s.key===key))out.stems.push({key,label:LABELS[key],blob:f});else out.music||=f}
    if(!out.stems.length)throw new Error("Je ne reconnais pas ces pistes. Nomme-les voix, batterie, basse, piano, guitare ou autres.");
    const order=k=>NAMES.findIndex(x=>x[0]===k);out.stems.sort((x,y)=>order(x.key)-order(y.key));return out;
  }

  const ready=new WeakMap();
  // Même interface qu'un <audio> : currentTime, playbackRate, play(), pause()…
  async function create(context,stems,onProgress){
    if(!context.audioWorklet)throw new Error("Ce navigateur ne sait pas lire les pistes séparées.");
    if(!ready.has(context))ready.set(context,context.audioWorklet.addModule("practice-stems.js?v=2"));await ready.get(context);
    const data=[];
    for(const stem of stems){ // une par une : la mémoire reste raisonnable sur téléphone
      onProgress?.(data.length,stems.length);const audio=await context.decodeAudioData(await stem.blob.arrayBuffer()),side=k=>{const from=audio.getChannelData(Math.min(k,audio.numberOfChannels-1)),to=new Int16Array(from.length);for(let i=0;i<to.length;i++){const x=from[i]*32767;to[i]=x>32767?32767:x<-32768?-32768:x}return to};
      data.push([side(0),side(1)]);
    }
    const rate=context.sampleRate,length=Math.max(...data.map(d=>d[0].length)),node=new AudioWorkletNode(context,"stem-mixer",{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2]});
    node.port.postMessage({stems:data},data.flat().map(x=>x.buffer));
    let epoch=0,seen=0,at=0,since=0,speed=1,running=false;
    const place=()=>running?Math.min(length/rate,at+Math.max(0,context.currentTime-since)*speed):at;
    const player={node,peaks:[],duration:length/rate,readyState:4,ended:false,
      get paused(){return!running},get seeking(){return running&&seen!==epoch},
      get currentTime(){return place()},set currentTime(value){at=Math.max(0,value);since=context.currentTime;player.ended=false;node.port.postMessage({at:at*rate,epoch:++epoch})},
      get playbackRate(){return speed},set playbackRate(value){at=place();since=context.currentTime;speed=value;node.port.postMessage({rate:value})},
      play(){since=context.currentTime;running=true;node.port.postMessage({playing:true,epoch:++epoch});return Promise.resolve()},
      pause(){at=place();running=false;node.port.postMessage({playing:false})},
      setPitch(semitones){node.port.postMessage({pitch:2**(semitones/12)})},
      setGains(gains){node.port.postMessage({gains})},
      close(){running=false;node.port.postMessage({close:true,playing:false,stems:[]});node.disconnect()},
    };
    node.port.onmessage=({data:d})=>{player.peaks=d.peaks;if(!running||d.epoch!==epoch)return;seen=epoch;at=d.at/rate;since=d.frame/rate;if(d.ended){running=false;player.ended=true}};
    return player;
  }

  const api={Mixer,unzip,collect,create,LABELS};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.PracticeStems=api;
})(typeof globalThis!=="undefined"?globalThis:this);
