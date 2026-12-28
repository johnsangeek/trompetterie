"use strict";

// Musique et pochettes de l'Entraînement.
// - tags : titre, artiste et pochette contenus dans un MP3 (ID3v2)
// - align : trouve où commence la partition dans l'enregistrement, et son vrai tempo
// - Media : garde le tout dans ce navigateur (IndexedDB). Aucun fichier n'est envoyé ailleurs.
// - Lyrics : cherche les paroles minutées (seuls le titre, l'artiste et la durée partent, vers LRCLIB)
// - Covers : cherche une pochette d'après le nom du morceau (seul le nom part, vers le catalogue Apple Music)
(function(root){
  // ---------- Étiquettes ----------
  function tags(buffer){
    const b=new Uint8Array(buffer),out={title:"",artist:"",cover:null};
    if(b.length<10||b[0]!==0x49||b[1]!==0x44||b[2]!==0x33)return out;
    const version=b[3],safe=i=>b[i]<<21|b[i+1]<<14|b[i+2]<<7|b[i+3],plain=i=>(b[i]*16777216)+(b[i+1]<<16|b[i+2]<<8|b[i+3]);
    const end=Math.min(b.length,10+safe(6)),short=version===2,head=short?6:10;
    const text=(from,to,encoding)=>{
      const kind=encoding===3?"utf-8":encoding===1?(b[from]===0xfe&&b[from+1]===0xff?"utf-16be":"utf-16le"):encoding===2?"utf-16be":"windows-1252";
      return new TextDecoder(kind).decode(b.subarray(from,to)).replace(/^\ufeff/,"").split("\0")[0].trim();
    };
    let i=10;if(b[5]&0x40)i+=version===4?safe(10):plain(10)+4;
    while(i+head<end&&b[i]){
      const id=String.fromCharCode(...b.subarray(i,i+(short?3:4))),size=short?b[i+3]<<16|b[i+4]<<8|b[i+5]:version===4?safe(i+4):plain(i+4),at=i+head,stop=at+size;
      if(size<1||stop>end)break;
      if(id==="TIT2"||id==="TT2")out.title=text(at+1,stop,b[at]);
      else if(id==="TPE1"||id==="TP1")out.artist=text(at+1,stop,b[at]);
      else if((id==="APIC"||id==="PIC")&&!out.cover){
        const encoding=b[at];let p=at+1,type="image/jpeg";
        if(short)p+=3;else{const from=p;while(p<stop&&b[p])p++;type=text(from,p,0)||type;p++}
        p++; // type d'image
        if(encoding===1||encoding===2){while(p+1<stop&&(b[p]||b[p+1]))p+=2;p+=2}else{while(p<stop&&b[p])p++;p++}
        if(stop-p>100)out.cover={type:/^image\//.test(type)?type:"image/jpeg",bytes:b.slice(p,stop)};
      }
      i=stop;
    }
    return out;
  }

  // ---------- Calage ----------
  const RATE=11025;
  function fft(re,im){
    const n=re.length;
    for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t}}
    for(let len=2;len<=n;len<<=1){
      const a=-2*Math.PI/len,half=len>>1,step=n/len;if(!fft.cos||fft.size!==n){fft.size=n;fft.cos=new Float64Array(n/2);fft.sin=new Float64Array(n/2);for(let k=0;k<n/2;k++){fft.cos[k]=Math.cos(-2*Math.PI*k/n);fft.sin[k]=Math.sin(-2*Math.PI*k/n)}}
      for(let i=0;i<n;i+=len)for(let k=0;k<half;k++){
        const c=fft.cos[k*step],s=fft.sin[k*step],p=i+k,q=p+half,xr=re[q]*c-im[q]*s,xi=re[q]*s+im[q]*c;re[q]=re[p]-xr;im[q]=im[p]-xi;re[p]+=xr;im[p]+=xi;
      }
    }
  }
  function frames(pcm,size,hop,each){
    const re=new Float64Array(size),im=new Float64Array(size),window=Float64Array.from({length:size},(_,k)=>.5-.5*Math.cos(2*Math.PI*k/size)),count=Math.max(0,Math.floor(pcm.length/hop));
    for(let f=0;f<count;f++){const from=f*hop-size/2;for(let k=0;k<size;k++){re[k]=(pcm[from+k]||0)*window[k];im[k]=0}fft(re,im);each(f,re,im)}
    return count;
  }
  const unit=(v,at)=>{let mean=0,power=0;for(let k=0;k<12;k++)mean+=v[at+k]/12;for(let k=0;k<12;k++){v[at+k]-=mean;power+=v[at+k]**2}power=Math.sqrt(power)||1;for(let k=0;k<12;k++)v[at+k]/=power};

  // pcm : mono à 11025 Hz. notes : [{beat,dur,midi}] du morceau entier.
  // Rend {offset, bpm, sure} : le temps 0 de la partition est à `offset` secondes.
  function align(pcm,notes,bpm){
    const HOP=1024,SIZE=4096,sec=HOP/RATE,total=Math.floor(pcm.length/HOP),heard=new Float32Array(total*12);
    const bins=[];for(let k=1;k<SIZE/2;k++){const hz=k*RATE/SIZE;if(hz>=60&&hz<=2200)bins.push([k,((Math.round(69+12*Math.log2(hz/440))%12)+12)%12])}
    frames(pcm,SIZE,HOP,(f,re,im)=>{if(f>=total)return;for(const [k,p] of bins)heard[f*12+p]+=Math.log1p(Math.hypot(re[k],im[k]));unit(heard,f*12)});

    // 1. Harmonie : compare les notes de la partition à celles entendues, pour chaque départ possible.
    let best={score:-1};const scores=[];
    const lastBeat=notes.reduce((m,n)=>Math.max(m,n.beat+n.dur),0);
    for(const ratio of [1,.99,.995,1.005,1.01]){
      const spb=60/(bpm*ratio),length=Math.ceil(lastBeat*spb/sec),written=new Float32Array(length*12),used=[];
      for(const n of notes){const a=Math.round(n.beat*spb/sec),z=Math.max(a+1,Math.round((n.beat+n.dur)*spb/sec));for(let f=a;f<z&&f<length;f++)written[f*12+n.midi%12]+=1}
      for(let f=0;f<length;f++){let any=false;for(let k=0;k<12;k++)if(written[f*12+k]){any=true;break}if(any){unit(written,f*12);used.push(f)}}
      const early=Math.round(Math.min(length*.4,30/sec)),late=Math.max(Math.round(45/sec),total-length+Math.round(10/sec));
      for(let shift=-early;shift<late;shift++){
        let sum=0,count=0;for(const f of used){const g=f+shift;if(g<0||g>=total)continue;count++;for(let k=0;k<12;k++)sum+=written[f*12+k]*heard[g*12+k]}
        if(count<used.length*.55)continue;const score=sum/used.length;if(ratio===1)scores.push([shift,score]);
        if(score>best.score)best={score,offset:shift*sec,bpm:bpm*ratio};
      }
    }
    if(best.score<0)return{offset:0,bpm,sure:false,score:0};
    const mean=scores.reduce((s,x)=>s+x[1],0)/scores.length,spread=Math.sqrt(scores.reduce((s,x)=>s+(x[1]-mean)**2,0)/scores.length)||1;

    // 2. Attaques : ajuste à quelques millisecondes près le départ et le tempo.
    const FINE=64,SMALL=512,flux=new Float32Array(Math.floor(pcm.length/FINE)),before=new Float32Array(SMALL/2);
    frames(pcm,SMALL,FINE,(f,re,im)=>{let rise=0;for(let k=2;k<SMALL/2;k++){const now=Math.log1p(20*Math.hypot(re[k],im[k]));rise+=Math.max(0,now-before[k]);before[k]=now}if(f<flux.length)flux[f]=rise});
    const beats=[...new Set(notes.map(n=>Math.round(n.beat*96)/96))],middle=lastBeat/2;let fine={score:-1};
    for(let r=-.006;r<=.006001;r+=.0002){
      const tempo=best.bpm*(1+r),spb=60/tempo,base=best.offset+middle*(60/best.bpm-spb); // pivote au milieu du morceau
      for(let d=-.16;d<=.16;d+=.005){
        let sum=0;for(const b of beats){const f=Math.round((base+d+b*spb)*RATE/FINE);sum+=(flux[f]||0)+.5*((flux[f-1]||0)+(flux[f+1]||0))}
        if(sum>fine.score)fine={score:sum,offset:base+d,bpm:tempo};
      }
    }
    const strength=(best.score-mean)/spread;
    return{offset:fine.offset,bpm:fine.bpm,sure:best.score>.2&&strength>2.5,score:best.score,strength};
  }

  // ---------- Stockage ----------
  let opening=null;
  const open=()=>opening||=new Promise((ok,no)=>{
    const request=indexedDB.open("trompetterie-media",1);
    request.onupgradeneeded=()=>request.result.createObjectStore("songs");
    request.onsuccess=()=>ok(request.result);request.onerror=()=>{opening=null;no(request.error)};
  });
  const run=async(mode,work)=>{const db=await open();return new Promise((ok,no)=>{const t=db.transaction("songs",mode),request=work(t.objectStore("songs"));t.oncomplete=()=>ok(request.result);t.onerror=t.onabort=()=>no(t.error||request.error)})};
  // Une entrée : {audio, cover, title, artist, offset, bpm, sure, stems:[{key,label,blob}]}
  const Media={
    get:id=>run("readonly",s=>s.get(id)),
    put:(id,value)=>run("readwrite",s=>s.put(value,id)),
    remove:id=>run("readwrite",s=>s.delete(id)),
    // La même musique sert à plusieurs versions (trompette, piano) : elles reçoivent aussi les pistes.
    async share(id,media){
      const [ids,values]=await Promise.all([run("readonly",s=>s.getAllKeys()),run("readonly",s=>s.getAll())]),done=[];
      for(let k=0;k<ids.length;k++)if(ids[k]!==id&&values[k].audio?.size===media.audio.size){const next={...values[k],stems:media.stems};delete next.remote;await this.put(ids[k],next);done.push(ids[k])}
      return done;
    },
    async all(){const [ids,values]=await Promise.all([run("readonly",s=>s.getAllKeys()),run("readonly",s=>s.getAll())]);return ids.map((id,k)=>[id,values[k]])},
    async covers(){ // sans charger les musiques en mémoire : les Blob restent sur le disque
      const [ids,values]=await Promise.all([run("readonly",s=>s.getAllKeys()),run("readonly",s=>s.getAll())]);
      return new Map(ids.map((id,k)=>[id,{cover:values[k].cover||null,title:values[k].title||"",artist:values[k].artist||"",music:Boolean(values[k].audio||values[k].remote?.audio),stems:Boolean(values[k].stems||values[k].remote?.stems)}]));
    },
  };

  // ---------- Recherche de pochette ----------
  const words=t=>t.normalize("NFD").replace(/[\u0300-\u036f'’`´]/g,"").toLowerCase().replace(/&/g," and ").split(/[^\p{L}\p{N}]+/u).filter(w=>w&&w!=="and"&&w!=="the");
  const NOISE=/^(chant|voix|vocals?|voice|trompette|trumpet|piano|pistes|stems|midi|score|partition|partie|accords|chords|melodie|melody|lead|sheet|easy|solo|version|for|pour|la|le|a|bb|sib|music|musique|full|final|[0-9a-f]{16,}|\d{1,2})$/;
  // « Artiste - Titre - chant trompette.mid » devient {artist,title}.
  function guess(name){
    const clean=name.replace(/\.(midi?|mp3|m4a|wav|flac|ogg|zip)$/i,"").replace(/_/g," ").replace(/[([][^)\]]*(official|video|audio|lyrics?|hq|hd|midi|karaoke|instrumental|feat|ft\.|remaster|\d{4}|\d+)[^)\]]*[)\]]/gi," ");
    const pieces=clean.split(/\s+[-–—]\s+/).map(p=>p.trim()).filter(p=>{const w=words(p);return w.length&&!w.every(x=>NOISE.test(x))});
    return pieces.length>1?{artist:pieces[0],title:pieces[1]}:{artist:"",title:pieces[0]||clean.trim()};
  }
  const FAKE=/karaoke|tribute|originally|made famous|in the style|cover|remix|instrumental|backing|lullaby|8.?bit|sped|slowed|piano version|ringtone|workout/i,OTHER=/\b(live|remix|mix|acoustic|demo|edit)\b|greatest|best of|hits|now that|various|anthology|collection|essential|\bversion\b|\btake \d/i;
  const share=(wanted,found)=>{const w=words(wanted),f=new Set(words(found));return w.length?w.filter(x=>f.has(x)).length/w.length:0};
  // Note une réponse du catalogue. `sure` : titre et artiste reconnus, on peut choisir la pochette sans demander.
  function rate(r,want){
    const text=`${r.trackName} ${r.collectionName} ${r.artistName}`,asked=`${want.artist} ${want.title}`,fake=FAKE.test(text)&&!FAKE.test(asked),other=OTHER.test(text)&&!OTHER.test(asked);
    const fit=(artist,title)=>({a:artist?share(artist,r.artistName):0,t:share(title,r.trackName)}),one=fit(want.artist,want.title),two=want.artist?fit(want.title,want.artist):one,{a,t}=two.a+two.t>one.a+one.t?two:one;
    const extra=Math.max(0,words(r.trackName.replace(/[([].*?[)\]]/g,"")).length-words(want.title).length);
    return{score:t*2+a*2-(fake?2:0)-(other?.4:0)-extra*.1,sure:t===1&&a>=.6&&!fake};
  }
  async function findCovers(want){
    const wanted=typeof want==="string"?guess(want):want,term=words(`${wanted.artist} ${wanted.title}`).join(" ");if(!term)return[];
    const stop=new AbortController(),timer=setTimeout(()=>stop.abort(),10000);
    try{
      const answer=await fetch(`https://itunes.apple.com/search?${new URLSearchParams({term,media:"music",entity:"song",limit:"25",country:"FR"})}`,{signal:stop.signal,credentials:"omit",referrerPolicy:"no-referrer"});
      if(!answer.ok)throw new Error("Le catalogue de pochettes ne répond pas. Réessaie dans une minute.");
      const seen=new Set(),list=(await answer.json()).results.filter(r=>r.artworkUrl100&&r.trackName&&r.artistName).map((r,k)=>({title:r.trackName,artist:r.artistName,album:r.collectionName||"",thumb:r.artworkUrl100.replace(/\/\d+x\d+bb/,"/200x200bb"),url:r.artworkUrl100.replace(/\/\d+x\d+bb/,"/600x600bb"),k,...rate({collectionName:"",...r},wanted)}));
      return list.sort((x,y)=>y.score-x.score||x.k-y.k).filter(r=>!seen.has(r.url)&&seen.add(r.url));
    }finally{clearTimeout(timer)}
  }
  // Paroles minutées : « [mm:ss.cc] texte » par ligne.
  function parseLyrics(text){
    const list=[];for(const row of String(text||"").split(/\r?\n/)){const words=row.replace(/\[[^\]]*\]|<\d[^>]*>/g,"").trim();for(const m of row.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g))list.push({t:m[1]*60+Number(m[2].replace(":",".")),text:words})}
    return list.sort((a,b)=>a.t-b.t);
  }
  // Même titre, même artiste et même durée (2 s près) : sinon c'est une autre version, et tout serait décalé.
  async function findLyrics({title,artist,seconds}){
    if(!title||!artist)return null;const stop=new AbortController(),timer=setTimeout(()=>stop.abort(),12000);
    const ask=async(path,query)=>{const answer=await fetch(`https://lrclib.net/api/${path}?${new URLSearchParams(query)}`,{signal:stop.signal,credentials:"omit",referrerPolicy:"no-referrer"});if(answer.status===404)return null;if(!answer.ok)throw new Error("Le service des paroles ne répond pas.");return answer.json()};
    const good=r=>r?.syncedLyrics&&Math.abs(r.duration-seconds)<=2&&rate({collectionName:"",trackName:r.trackName||"",artistName:r.artistName||""},{title,artist}).sure;
    try{
      let hit=await ask("get",{track_name:title,artist_name:artist,duration:String(Math.round(seconds))});
      if(!good(hit))hit=(await ask("search",{track_name:title,artist_name:artist})||[]).filter(good).sort((a,b)=>Math.abs(a.duration-seconds)-Math.abs(b.duration-seconds))[0];
      const list=hit?parseLyrics(hit.syncedLyrics):[];return list.length?list:null;
    }finally{clearTimeout(timer)}
  }
  async function loadCover(found){const answer=await fetch(found.url,{credentials:"omit",referrerPolicy:"no-referrer"});if(!answer.ok)throw new Error("Image introuvable.");return smallCover(await answer.blob())}

  // Image ramenée à 600 px : une pochette reste nette et légère.
  async function smallCover(blob){
    const image=await createImageBitmap(blob),side=Math.min(image.width,image.height),size=Math.min(600,side),canvas=document.createElement("canvas");canvas.width=canvas.height=size;
    canvas.getContext("2d").drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,size,size);image.close?.();
    return new Promise((ok,no)=>canvas.toBlob(b=>b?ok(b):no(new Error("Image illisible.")),"image/jpeg",.86));
  }
  // Décode en mono 11025 Hz pour le calage.
  async function decode(blob){
    const context=new (root.OfflineAudioContext||root.webkitOfflineAudioContext)(1,RATE,RATE),audio=await context.decodeAudioData(await blob.arrayBuffer()),pcm=new Float32Array(audio.length);
    for(let c=0;c<audio.numberOfChannels;c++){const data=audio.getChannelData(c);for(let i=0;i<pcm.length;i++)pcm[i]+=data[i]/audio.numberOfChannels}
    if(audio.sampleRate===RATE)return pcm;
    const ratio=audio.sampleRate/RATE,out=new Float32Array(Math.floor(pcm.length/ratio));for(let i=0;i<out.length;i++)out[i]=pcm[Math.floor(i*ratio)];return out;
  }

  const api={tags,align,Media,smallCover,decode,guess,rate,findCovers,loadCover,parseLyrics,findLyrics,RATE};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.PracticeMedia=api;
})(typeof globalThis!=="undefined"?globalThis:window);
