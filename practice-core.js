"use strict";

// Logique pure du mode Entraînement (aucun accès au DOM) : lecture MIDI,
// découpage en parties, parcours progressif et sauvegarde locale.
// Les positions sont en temps (noires) ; `written` = note écrite pour
// trompette Sib, `sound` = note réellement entendue (un ton plus bas).
(function(root){
  const LOW=54,HIGH=84; // Fa#3 - Do6 écrits, comme trumpet-fingering.js

  function parseMidi(buffer){
    const view=new DataView(buffer);let i=0;
    const text=n=>{let s="";while(n--)s+=String.fromCharCode(view.getUint8(i++));return s};
    const vlq=()=>{let v=0,b;do{b=view.getUint8(i++);v=(v<<7)|(b&127)}while(b&128);return v};
    if(buffer.byteLength<14||text(4)!=="MThd")throw new Error("Ce fichier n’est pas un MIDI standard.");
    const headerLength=view.getUint32(i);i+=4;
    const count=view.getUint16(i+2),division=view.getUint16(i+4);i+=headerLength;
    if(division&0x8000)throw new Error("Ce format de MIDI (SMPTE) n’est pas pris en charge.");
    let tempo=null,signature=null;const tracks=[],words=[];
    for(let t=0;t<count&&i<buffer.byteLength;t++){
      const kind=text(4),end=view.getUint32(i)+i+4;i+=4;
      if(kind!=="MTrk"){i=end;continue}
      let tick=0,running=0,name=`Piste ${t+1}`;const open=new Map(),notes=[];
      while(i<end){
        tick+=vlq();let status=view.getUint8(i);
        if(status<128)status=running;else{i++;if(status<0xf0)running=status}
        if(status===0xff){
          const type=view.getUint8(i++),len=vlq(),at=i;
          if(type===0x51&&len===3&&(!tempo||tick<tempo.tick))tempo={tick,us:(view.getUint8(at)<<16)|(view.getUint8(at+1)<<8)|view.getUint8(at+2)};
          if(type===0x58&&len>=2&&(!signature||tick<signature.tick))signature={tick,num:view.getUint8(at),den:2**view.getUint8(at+1)};
          if(type===0x05&&len)words.push(tick/division); // une syllabe chantée
          if(type===0x03)name=text(len);
          i=at+len;continue;
        }
        if(status===0xf0||status===0xf7){const len=vlq();i+=len;continue}
        const type=status&0xf0,channel=status&15,a=view.getUint8(i++),b=type===0xc0||type===0xd0?0:view.getUint8(i++),key=channel*128+a;
        if(type===0x90&&b>0){if(!open.has(key))open.set(key,[]);open.get(key).push(tick)}
        else if(type===0x80||type===0x90){const start=open.get(key)?.shift();if(start!==undefined)notes.push({beat:start/division,midi:a,dur:Math.max(.05,(tick-start)/division),channel})}
      }
      i=end;
      if(notes.length)tracks.push({name,notes:notes.sort((x,y)=>x.beat-y.beat)});
    }
    return{tracks,words:words.sort((a,b)=>a-b).filter((b,k,all)=>!k||b-all[k-1]>.03),bpm:tempo?60000000/tempo.us:120,beatsPerBar:signature?signature.num*4/signature.den:4,signature:signature?`${signature.num}/${signature.den}`:"4/4"};
  }

  // La trompette ne joue qu'une note à la fois : on garde la plus aiguë de chaque accord.
  function skyline(notes){
    const out=[];
    for(const n of [...notes].sort((a,b)=>a.beat-b.beat||b.midi-a.midi)){
      const last=out[out.length-1];
      if(last&&n.beat-last.beat<.04){if(n.midi>last.midi){last.midi=n.midi;last.dur=n.dur}continue}
      out.push({...n});
    }
    out.forEach((n,k)=>{const next=out[k+1];if(next)n.dur=Math.min(n.dur,next.beat-n.beat)});
    return out;
  }

  function pickLead(tracks){
    const usable=tracks.map(t=>({...t,notes:t.notes.filter(n=>n.channel!==9)})).filter(t=>t.notes.length>1);
    if(!usable.length)throw new Error("Aucune mélodie trouvée dans ce MIDI.");
    const score=t=>t.notes.reduce((s,n)=>s+n.midi,0)/t.notes.length+Math.min(t.notes.length,400)*.035-t.notes.filter(n=>n.dur>8).length*4;
    const lead=usable.reduce((best,t)=>score(t)>score(best)?t:best);
    return{lead,others:usable.filter(t=>t!==lead)};
  }

  function songFromMidi(buffer,meta){
    const parsed=parseMidi(buffer),{lead,others}=pickLead(parsed.tracks);
    return{...meta,bpm:parsed.bpm,beatsPerBar:parsed.beatsPerBar,signature:parsed.signature,melody:skyline(lead.notes),backing:others.flatMap(t=>t.notes)};
  }

  // Les morceaux du catalogue sont en sons réels (même tonalité que leurs accompagnements).
  function songFromCatalog(entry,meta){
    const bpm=Math.max(20,Number(entry.bpm)||120),k=bpm/60,stems=entry.stems||[];
    const lead=stems.find(s=>s.isLead&&s.notes?.length),source=lead?lead.notes:entry.notes||[];
    const down=entry.written?2:0; // déjà écrit pour trompette Si♭ : on revient au son réel
    const convert=(n,next)=>({beat:n.time*k,midi:n.midi-down,dur:Math.max(.08,(n.duration||(next?Math.min(.9,Math.max(.08,next.time-n.time)):.6))*k)});
    if(!source.length)throw new Error("Aucune piste trompette dans ce morceau.");
    return{...meta,name:entry.name||meta.name,bpm,beatsPerBar:4,signature:"4/4",melody:skyline(source.map((n,j)=>convert(n,source[j+1]))),
      backing:stems.filter(s=>s!==lead&&!s.isLead&&!/drum|batterie|percu/i.test(s.instrument||"")).flatMap(s=>(s.notes||[]).map(n=>convert(n)))};
  }

  // ---- Tonalité ----
  const lists=song=>[song.melody,song.right,song.left,song.backing,song.voice].filter(Boolean);
  // Monte ou descend tout le morceau (mélodie et accompagnement) de `by` demi-tons.
  function shiftSong(song,by){if(by)for(const n of new Set(lists(song).flat()))n.midi+=by;return song}
  // Tonalité probable, d'après la durée de chaque note (profils de Krumhansl).
  const MAJOR=[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88],MINOR=[6.33,2.68,3.52,5.38,2.6,3.53,2.54,4.75,3.98,2.69,3.34,3.17];
  function keyOf(song){
    const heard=new Array(12).fill(0);for(const n of new Set(lists(song).flat()))heard[n.midi%12]+=Math.min(n.dur,4);
    const center=v=>{const m=v.reduce((a,b)=>a+b)/12;return v.map(x=>x-m)},h=center(heard);let best={score:-Infinity,root:0,minor:false};
    for(const minor of [false,true]){const p=center(minor?MINOR:MAJOR),size=Math.hypot(...p);for(let root=0;root<12;root++){let sum=0;for(let k=0;k<12;k++)sum+=h[(k+root)%12]*p[k];if(sum/size>best.score)best={score:sum/size,root,minor}}}
    return{root:best.root,minor:best.minor};
  }
  // Réglage le plus confortable. Trompette : peu d'aigus, pas de notes hors tessiture, peu d'altérations. Piano : peu de touches noires.
  function easiestKey(song,{piano=false,alreadyWritten=false}={}){
    const black=m=>[1,3,6,8,10].includes(((m%12)+12)%12),notes=piano?[...song.right,...song.left]:song.melody;let best=null;
    for(let key=-6;key<=6;key++)for(const octave of piano?[0]:[0,-1,1]){
      let cost=0;
      for(const n of notes){
        const m=n.midi+key+octave*12+(piano||alreadyWritten?0:2);cost+=black(m)?piano?1:.12:0;if(piano)continue;
        if(m>72)cost+=((m-72)/3)**2;if(m<60)cost+=((60-m)/3)**2*.7;if(m>HIGH||m<LOW)cost+=8;
      }
      cost=cost/notes.length+Math.abs(key)*.01+Math.abs(octave)*.03;if(!best||cost<best.cost-1e-9)best={key,octave,cost};
    }
    return{key:best.key,octave:best.octave};
  }

  // Mode facile : quels passages jouer une octave plus bas. On change d'octave de préférence
  // pendant les silences, pour que chaque phrase garde sa forme. Rend un booléen par note.
  function lowerHighPhrases(list){
    const own=m=>(m>HIGH||m<LOW?60:0)+(Math.max(0,m-73)/2)**2+(Math.max(0,58-m)/2)**2;let cost=[0,3];const from=[];
    list.forEach((n,i)=>{
      const p=list[i-1],gap=p?n.beat-p.beat-p.dur:9,change=!p?0:gap>=4?3:gap>=1?10:gap>=.4?16:40,price=[own(n.written),n.written-12<LOW?Infinity:own(n.written-12)+.25],next=[],came=[];
      for(const s of [0,1]){const move=cost[1-s]+change<cost[s];came.push(move?1-s:s);next.push(Math.min(cost[s],cost[1-s]+change)+price[s])}
      cost=next;from.push(came);
    });
    const low=[];let s=cost[1]<cost[0]?1:0;for(let i=list.length-1;i>=0;i--){low[i]=s===1;s=from[i][s]}return low;
  }

  // Note écrite + octave choisie, ramenée dans la tessiture jouable.
  function writeForTrumpet(song,{octave=0,alreadyWritten=false,easy=false}={}){
    const shift=(alreadyWritten?0:2)+octave*12;
    const low=easy?lowerHighPhrases(song.melody.map(n=>({beat:n.beat,dur:n.dur,written:n.midi+shift}))):[];
    return song.melody.map((n,i)=>{
      let written=n.midi+shift-(low[i]?12:0);
      while(written>HIGH)written-=12;
      while(written<LOW)written+=12;
      return{beat:n.beat,dur:n.dur,written,sound:written-2,...(low[i]&&{low:true})};
    });
  }

  // Découpage aux respirations : un silence net, plus long que l'écart habituel entre
  // les notes. Les bouts trop courts rejoignent leur voisin le plus proche, les phrases
  // trop longues sont coupées à leur meilleure articulation (note tenue, début de mesure).
  const PHRASE_MIN=3,PHRASE_MAX=10;
  function splitPhrases(notes,beatsPerBar=4){
    if(!notes.length)return[];
    const step=k=>notes[k].beat-notes[k-1].beat,silence=k=>step(k)-notes[k-1].dur;
    const steps=notes.slice(1).map((_,k)=>step(k+1)).filter(v=>v>.03).sort((a,b)=>a-b),usual=steps.length?steps[Math.floor(steps.length/2)]:1;
    const rest=k=>Math.max(0,silence(k))+step(k)*.35;
    let cuts=[0];for(let k=1;k<notes.length;k++)if(silence(k)>=.4&&step(k)>=usual*1.4)cuts.push(k);cuts.push(notes.length);
    for(;;){
      let best=null;
      for(let i=0;i+1<cuts.length;i++){
        const size=cuts[i+1]-cuts[i];if(size>=PHRASE_MIN)continue;
        for(const j of [i,i+1]){ // coupure à retirer : celle d'avant ou celle d'après
          if(j===0||j===cuts.length-1||silence(cuts[j])>=beatsPerBar)continue;
          const merged=cuts[j+1]-cuts[j-1],cost=rest(cuts[j])+(merged>PHRASE_MAX?10:0);if(!best||cost<best.cost)best={j,cost};
        }
      }
      if(!best)break;cuts.splice(best.j,1);
    }
    const parts=[];
    const add=(start,end)=>{
      if(end-start<=PHRASE_MAX){parts.push({start,end});return}
      let at=0,top=-Infinity;
      for(let k=start+PHRASE_MIN;k<=end-PHRASE_MIN;k++){
        const into=((notes[k].beat%beatsPerBar)+beatsPerBar)%beatsPerBar,bar=into<.06||beatsPerBar-into<.06;
        const value=rest(k)/usual+(bar?.25:0)-Math.abs((k-start)/(end-start)-.5)*.8;if(value>top){top=value;at=k}
      }
      add(start,at);add(at,end);
    };
    for(let i=0;i+1<cuts.length;i++)add(cuts[i],cuts[i+1]);
    return parts;
  }

  // Blocs de mesures entières, toujours calés sur la grille du morceau (1-4, 5-8…).
  function splitBlocks(notes,bars,beatsPerBar){
    const size=bars*beatsPerBar,parts=[];
    notes.forEach((n,k)=>{const at=Math.floor((n.beat+.06)/size),last=parts[parts.length-1];if(last&&last.at===at)last.end=k+1;else parts.push({at,start:k,end:k+1,t0:at*size,t1:(at+1)*size,bar:at*bars+1,bars})});
    return parts;
  }
  // size : nombre de notes, "4bars" pour des blocs de 4 mesures, "bar" pour une mesure par partie, "phrase" pour les respirations.
  function splitParts(notes,size,beatsPerBar=4){
    if(size==="phrase")return splitPhrases(notes,beatsPerBar);if(size==="4bars")return splitBlocks(notes,4,beatsPerBar);
    const parts=[];let start=0;
    const push=end=>{if(end>start){parts.push({start,end});start=end}};
    for(let k=1;k<notes.length;k++){
      const silence=notes[k].beat-(notes[k-1].beat+notes[k-1].dur);
      if(silence>=4)push(k);
      else if(size==="bar"){if(Math.floor(notes[k].beat/beatsPerBar+.01)!==Math.floor(notes[k-1].beat/beatsPerBar+.01))push(k)}
      else if(k-start>=size){
        // Ne laisse pas une ou deux notes orphelines à la toute fin.
        if(notes.length-k>=Math.ceil(size/2))push(k);
      }
    }
    push(notes.length);
    return parts;
  }

  // 1, 2, 1→2, 3, 2→3, 4, 3→4, depuis le début, ... puis le morceau entier.
  function buildPath(count){
    const steps=[],seen=new Set();
    const add=(from,to,type)=>{const key=`${from}-${to}`;if(!seen.has(key)){seen.add(key);steps.push({from,to,type})}};
    for(let k=0;k<count;k++){
      add(k,k,"part");
      if(k>0)add(k-1,k,k===count-1&&k===1?"all":"link");
      if((k+1)%4===0)add(0,k,k===count-1?"all":"start");
    }
    if(count)add(0,count-1,"all");
    return steps;
  }

  function buildSegment(song,notes,parts,from,to,rest=2){
    const slice=notes.slice(parts[from].start,parts[to].end),first=slice[0],last=slice[slice.length-1];
    const start=parts[from].t0??Math.floor(first.beat+.06),end=parts[to].t1??Math.max(start+1,Math.ceil(last.beat+last.dur-.06));
    return{from,to,start,length:end-start,period:end-start+rest,
      notes:slice.map((n,k)=>({...n,rel:n.beat-start,index:k})),
      backing:song.backing.filter(n=>n.beat>=start-.01&&n.beat<end-.01).map(n=>({rel:n.beat-start,dur:Math.min(n.dur,end-n.beat),sound:n.midi}))};
  }

  // Le morceau du tout début à la toute fin, intro comprise. `seg` contient la
  // partie à jouer ; tout le reste (autre main, accompagnement) joue tout seul.
  function buildWholeSong(song,seg){
    const back=n=>({rel:n.beat,dur:n.dur,sound:n.midi}),shift=n=>({...n,rel:n.rel+seg.start});
    const backing=song.backing.map(back);
    if(song.right){const played=new Set(seg.notes.map(n=>n.hand));if(!played.has("R"))backing.push(...song.right.map(back));if(!played.has("L"))backing.push(...song.left.map(back))}
    const notes=seg.notes.map(shift),end=[...notes,...backing].reduce((m,n)=>Math.max(m,n.rel+n.dur),0),length=Math.ceil((end-.06)/song.beatsPerBar)*song.beatsPerBar;
    return{from:seg.from,to:seg.to,start:0,length,period:length,notes,backing,...(seg.groups&&{groups:seg.groups.map(g=>({rel:g.rel+seg.start,notes:g.notes.map(shift)}))})};
  }

  // Espacement typique entre deux notes (les ornements très brefs ne comptent pas).
  function typicalGap(segment){
    const gaps=segment.notes.slice(1).map((n,k)=>n.rel-segment.notes[k].rel).filter(gap=>gap>.03).sort((a,b)=>a-b);
    return gaps.length?gaps[Math.floor(gaps.length*.3)]:1;
  }

  // ---- Piano ----
  // Un morceau de piano garde tout : {right, left, backing}, en sons réels.
  const average=list=>list.reduce((s,n)=>s+n.midi,0)/(list.length||1);
  function onsetGroups(notes){
    const groups=[];
    for(const n of [...notes].sort((a,b)=>a.beat-b.beat||a.midi-b.midi)){
      const last=groups[groups.length-1];if(last&&n.beat-last[0].beat<.04)last.push(n);else groups.push([n]);
    }
    return groups;
  }
  // Une seule piste : on coupe chaque accord large à son plus grand écart, sinon autour du Do central.
  function splitHands(notes){
    const right=[],left=[];
    for(const group of onsetGroups(notes)){
      const span=group[group.length-1].midi-group[0].midi;
      if(span>12){
        let cut=1;for(let k=2;k<group.length;k++)if(group[k].midi-group[k-1].midi>group[cut].midi-group[cut-1].midi)cut=k;
        left.push(...group.slice(0,cut));right.push(...group.slice(cut));
      }else(average(group)<57?left:right).push(...group);
    }
    return{right,left};
  }
  // Karaoké : chaque syllabe tombe sur une note chantée, la plus haute de la main droite. On la sort de l'accord.
  function takeVoice(right,words){
    if(words.length<12)return[];const groups=onsetGroups(right),voice=[];let k=0;
    for(const beat of words){while(k<groups.length&&groups[k][0].beat<beat-.06)k++;const g=groups[k];if(g&&Math.abs(g[0].beat-beat)<.06){voice.push(g[g.length-1]);k++}}
    if(voice.length<words.length*.6)return[];
    // Une syllabe qui glisse : une note seule, collée à la note chantée et toute proche.
    const sung=new Set(voice);let last=null;
    for(const g of groups){const top=g[g.length-1];if(sung.has(top)){last=top;continue}if(!last||g.length>1||Math.abs(top.beat-last.beat-last.dur)>.06||top.midi===last.midi||Math.abs(top.midi-last.midi)>3)continue;voice.push(top);last=top}
    return voice.sort((a,b)=>a.beat-b.beat);
  }
  // Le chant n'est pas du piano : il ne revient dans la main droite que si on le demande.
  function placeVoice(song,wanted){
    if(!song.voice?.length)return song;const sung=new Set(song.voice),own=song.right.filter(n=>!sung.has(n));
    song.right=wanted?[...own,...song.voice].sort((a,b)=>a.beat-b.beat||a.midi-b.midi):own;return song;
  }
  const SUNG=/chant|voix|vocal|voice|\bvox\b|singer|paroles|lyrics/i;
  function pianoFromMidi(buffer,meta){
    const parsed=parseMidi(buffer),every=parsed.tracks.map(t=>({...t,notes:t.notes.filter(n=>n.channel!==9)})).filter(t=>t.notes.length),singers=every.filter(t=>SUNG.test(t.name)),apart=singers.length>0&&singers.length<every.length;
    let tracks=apart?every.filter(t=>!singers.includes(t)):every;const most=Math.max(...tracks.map(t=>t.notes.length)),small=apart?tracks.filter(t=>t.notes.length<most*.15):[];tracks=tracks.filter(t=>!small.includes(t)); // un petit effet n'est pas une main
    if(!tracks.length)throw new Error("Aucune note de piano dans ce MIDI.");
    const keys=tracks.filter(t=>/piano|keys|clavier|hand|main|\b[rl]h\b/i.test(t.name)),chosen=keys.length===1||keys.length===2?keys:tracks.length<=2?tracks:null;
    let right,left;
    if(chosen?.length===1)({right,left}=splitHands(chosen[0].notes));
    else if(chosen){const [high,low]=[...chosen].sort((a,b)=>average(b.notes)-average(a.notes));right=high.notes;left=low.notes}
    else{const {lead,others}=pickLead(tracks);right=lead.notes;left=others.reduce((a,b)=>average(b.notes)<average(a.notes)?b:a).notes}
    const voice=apart?singers.flatMap(t=>t.notes).sort((a,b)=>a.beat-b.beat):takeVoice(right,parsed.words),used=new Set([...right,...left]);
    return placeVoice({...meta,bpm:parsed.bpm,beatsPerBar:parsed.beatsPerBar,signature:parsed.signature,right,left,voice,backing:[...tracks,...small].flatMap(t=>t.notes).filter(n=>!used.has(n))},false);
  }
  function pianoFromCatalog(entry,meta){
    const base=songFromCatalog(entry,meta),k=base.bpm/60,bass=(entry.stems||[]).find(s=>!s.isLead&&/bass/i.test(s.instrument||"")&&s.notes?.length);
    const left=bass?bass.notes.map(n=>({beat:n.time*k,midi:n.midi,dur:Math.max(.08,(n.duration||.4)*k)})):[];
    const taken=new Set(left.map(n=>`${n.beat.toFixed(3)}:${n.midi}`));
    return{...base,right:base.melody,left,backing:base.backing.filter(n=>!taken.has(`${n.beat.toFixed(3)}:${n.midi}`))};
  }
  function splitBars(song,bars){
    const size=bars*song.beatsPerBar,used=new Set([...song.right,...song.left].map(n=>Math.floor((n.beat+.06)/size)));
    return [...used].sort((a,b)=>a-b).map(k=>({t0:k*size,t1:(k+1)*size,bar:k*bars+1,bars}));
  }
  // Doigtés usuels des accords de trois notes ; rien pour le reste, où ils dépendent du contexte.
  function chordFingers(group,hand){
    const span=group.length?group[group.length-1].sound-group[0].sound:0,R=hand==="R";if(span>12)return null;
    if(group.length===2){const far=span<=4?3:span<=6?4:5;return R?[1,far]:[far,1]}
    if(group.length===4)return R?[1,2,3,5]:[5,3,2,1];
    if(group.length!==3)return null;const [low,mid]=[group[1].sound-group[0].sound,group[2].sound-group[1].sound];
    if(low<3||mid<3)return null;
    return hand==="R"?(low<5&&mid>=5?[1,2,5]:[1,3,5]):(low>=5&&mid<5?[5,2,1]:[5,3,1]);
  }
  // Nom d'un accord : on essaie chaque note comme fondamentale, la basse d'abord.
  const NOTE_NAMES=["Do","Do♯","Ré","Mi♭","Mi","Fa","Fa♯","Sol","La♭","La","Si♭","Si"];
  const SHAPES={"0,4,7":"majeur","0,3,7":"mineur","0,3,6":"diminué","0,4,8":"augmenté","0,4,7,10":"7","0,4,7,11":"majeur 7","0,3,7,10":"mineur 7","0,3,6,10":"mineur 7 (♭5)","0,3,6,9":"diminué 7","0,4,10":"7","0,4,11":"majeur 7","0,3,10":"mineur 7","0,2,4,7":"add 9","0,2,3,7":"mineur add 9","0,4,7,9":"6","0,3,7,9":"mineur 6","0,5,7":"sus4","0,2,7":"sus2","0,5,7,10":"7 sus4","0,2,4,7,10":"9","0,2,4,7,11":"majeur 9","0,2,3,7,10":"mineur 9","0,7":"5 (quinte)"};
  function chordName(midis){
    const notes=[...midis].sort((a,b)=>a-b),classes=[...new Set(notes.map(m=>m%12))];
    for(const root of classes){
      const shape=SHAPES[classes.map(p=>(p-root+12)%12).sort((a,b)=>a-b).join(",")];
      if(shape)return{name:`${NOTE_NAMES[root]} ${shape}`,root,bass:notes[0]%12,inverted:root!==notes[0]%12};
    }
    return{name:classes.map(p=>NOTE_NAMES[p]).join(" "),root:null,bass:notes[0]%12,inverted:false};
  }
  // Les accords différents d'un passage, dans l'ordre où ils arrivent.
  function chordsOf(seg){
    const seen=new Map();
    for(const g of seg.groups)for(const hand of ["R","L"]){
      const own=g.notes.filter(n=>n.hand===hand),key=hand+own.map(n=>n.sound).join(",");
      if(own.length>1&&!seen.has(key))seen.set(key,{key,hand,notes:own.map(n=>({midi:n.sound,finger:n.finger||0})),...chordName(own.map(n=>n.sound))});
    }
    return[...seen.values()];
  }
  // Harmonie du morceau : l'accord qui explique le mieux chaque temps (basse et arpèges compris),
  // en évitant de changer sans raison. Un même accord garde toujours la même position de main.
  const HARMONY=[[[0,4,7],0],[[0,3,7],0],[[0,4,7,10],.13],[[0,4,7,11],.13],[[0,3,7,10],.13],[[0,3,6],.12],[[0,5,7],.16]];
  function harmony(song){
    const hidden=song.voice?.length&&!song.right.includes(song.voice[0])?song.voice:[]; // le chant aide à reconnaître les accords
    const heard=[...hidden.map(n=>[n,1]),...(song.right||[]).map(n=>[n,1]),...(song.left||[]).map(n=>[n,1]),...song.backing.map(n=>[n,.4])],end=Math.ceil(heard.reduce((m,[n])=>Math.max(m,n.beat+n.dur),0)-.06);
    if(!heard.length||end<1)return[];
    const weight=Array.from({length:end},()=>new Float64Array(12)),bass=Array.from({length:end},()=>({midi:999,pc:-1}));
    for(const [n,force] of heard)for(let b=Math.max(0,Math.floor(n.beat+.06));b<Math.min(end,n.beat+n.dur-.05);b++){
      const part=Math.min(b+1,n.beat+n.dur)-Math.max(b,n.beat);if(part<=.05)continue;weight[b][n.midi%12]+=force*Math.sqrt(part)*(n.beat<b-.06?.6:1);if(force===1&&n.midi<bass[b].midi)bass[b]={midi:n.midi,pc:n.midi%12};
    }
    const labels=[];for(let root=0;root<12;root++)for(const [shape,cost] of HARMONY)labels.push({root,shape,cost,has:new Set(shape.map(x=>(x+root)%12))});
    let score=labels.map(()=>0);const back=[];
    for(let b=0;b<end;b++){
      const sum=weight[b].reduce((x,y)=>x+y,0),top=score.reduce((m,v,k)=>v>score[m]?k:m,0),change=b%song.beatsPerBar===0?.5:b%2===0?.85:1.3,from=[];
      score=labels.map((l,k)=>{
        const stay=score[k]>=score[top]-change;from.push(stay?k:top);let v=stay?score[k]:score[top]-change;
        if(sum>0){let inside=0;for(const p of l.has)inside+=weight[b][p];v+=(2*inside-sum)/sum-l.cost+(bass[b].pc===l.root?.4:0);for(const p of l.has)if(weight[b][p]>0)v+=.1}
        return v;
      });
      back.push(from);
    }
    const names=new Array(end);let at=score.reduce((m,v,k)=>v>score[m]?k:m,0);for(let b=end-1;b>=0;b--){names[b]=at;at=back[b][at]}
    const first=weight.findIndex(w=>w.some(v=>v>0)),out=[],hands=new Map();let last=[60,64,67];
    for(let b=first;b<end;b++){
      const l=labels[names[b]],before=out[out.length-1];if(before&&before.label===names[b]){before.dur++;continue}
      if(!hands.has(names[b])){
        // Le renversement le plus proche de l'accord d'avant, autour du do central.
        const pcs=l.shape.map(x=>(x+l.root)%12).sort((x,y)=>x-y);let best=null;
        for(let k=0;k<pcs.length;k++)for(const base of [48,60]){
          const notes=pcs.map((_,j)=>pcs[(k+j)%pcs.length]).map(p=>base+p);for(let j=1;j<notes.length;j++)while(notes[j]<=notes[j-1])notes[j]+=12;
          if(notes[0]<53||notes[notes.length-1]>77)continue;const move=Math.abs(notes[0]-last[0])+Math.abs(notes[notes.length-1]-last[last.length-1]);if(!best||move<best.move)best={notes,move};
        }
        hands.set(names[b],best.notes);
      }
      last=hands.get(names[b]);out.push({label:names[b],beat:b,dur:1,root:l.root,notes:last,name:`${NOTE_NAMES[l.root]} ${SHAPES[l.shape.join(",")]||"sus4"}`});
    }
    return out;
  }
  // Le morceau réduit à ses accords, main droite : un accord par mesure, ou à chaque changement.
  function chordSong(song){
    const progression=harmony(song),right=[];
    for(const x of progression)for(let b=x.beat;b<x.beat+x.dur;){const next=Math.min(x.beat+x.dur,(Math.floor(b/song.beatsPerBar+.001)+1)*song.beatsPerBar);for(const midi of x.notes)right.push({beat:b,dur:next-b-.1,midi});b=next}
    return{...song,right,left:[],backing:[...song.backing,...(song.right||[]),...(song.left||[])],progression};
  }
  // Les accords différents, dans l'ordre où ils arrivent, avec le nombre de fois où ils reviennent.
  function chordsToLearn(progression){
    const seen=new Map();
    for(const x of progression){
      const known=seen.get(x.label);if(known){known.count++;continue}
      const own=x.notes.map(sound=>({sound}));chordFingers(own,"R")?.forEach((finger,k)=>{own[k].finger=finger});
      seen.set(x.label,{key:`H${x.notes.join(",")}`,label:x.label,hand:"R",name:x.name,root:x.root,bass:x.notes[0]%12,inverted:x.notes[0]%12!==x.root,count:1,notes:own.map(n=>({midi:n.sound,finger:n.finger||0}))});
    }
    return[...seen.values()];
  }
  function buildPianoSegment(song,parts,step,rest=0){
    const start=parts[step.from].t0,end=parts[step.to].t1,wanted={R:step.hand!=="L",L:step.hand!=="R"};
    // Une note tenue depuis la mesure d'avant est rejouée au début de la boucle.
    const clip=(list,hand)=>list.filter(n=>n.beat<end-.06&&n.beat+n.dur>start+.25&&(n.beat>=start-.06||n.beat+n.dur-start>=.5)).map(n=>{
      const from=Math.max(n.beat,start);return{rel:from-start,dur:Math.min(n.beat+n.dur,end)-from,sound:n.midi,hand}});
    const right=clip(song.right,"R"),left=clip(song.left,"L"),notes=[...(wanted.R?right:[]),...(wanted.L?left:[])].sort((a,b)=>a.rel-b.rel||a.sound-b.sound);
    const groups=[];
    for(const n of notes){const last=groups[groups.length-1];if(last&&n.rel-last.rel<.04)last.notes.push(n);else groups.push({rel:n.rel,notes:[n]});n.index=groups.length-1}
    for(const g of groups)for(const hand of ["R","L"]){const own=g.notes.filter(n=>n.hand===hand);chordFingers(own,hand)?.forEach((finger,k)=>{own[k].finger=finger})}
    const extra=[...(wanted.R?[]:right),...(wanted.L?[]:left),...clip(song.backing,"")];
    return{from:step.from,to:step.to,start,length:end-start,period:end-start+rest,notes,groups,backing:extra};
  }
  const signature=seg=>`${seg.length}|${seg.notes.map(n=>`${n.rel.toFixed(2)}:${n.dur.toFixed(2)}:${n.sound}:${n.hand}`).join(" ")}`;
  // Droite, gauche, deux mains, puis on colle à la partie d'avant. Un passage
  // déjà appris à l'identique plus tôt n'est pas reproposé.
  function buildPianoPath(song,parts){
    const steps=[],seen=new Set(),count=parts.length,both=song.right.length&&song.left.length;
    const add=(from,to,hand,type)=>{
      const step={from,to,hand,type};
      if(type==="part"||type==="link"){const seg=buildPianoSegment(song,parts,step);if(!seg.notes.length)return;const key=signature(seg);if(seen.has(key))return;seen.add(key)}
      if(!steps.some(s=>s.from===from&&s.to===to&&s.hand===hand))steps.push(step);
    };
    for(let k=0;k<count;k++){
      if(both){add(k,k,"R","part");add(k,k,"L","part")}
      add(k,k,"B","part");
      if(k>0)add(k-1,k,"B","link");
      if((k+1)%4===0&&k<count-1&&steps.some(s=>s.to>k-4&&s.type!=="start"))add(0,k,"B","start");
    }
    if(count>1)add(0,count-1,"B","all");
    return steps;
  }
  const partSignatures=(song,parts)=>parts.map((_,k)=>signature(buildPianoSegment(song,parts,{from:k,to:k,hand:"B"})));

  function nextTempo({pct,plays,every,step,target}){
    return step>0&&every>0&&plays>=every&&pct<target?{pct:Math.min(target,pct+step),plays:0}:{pct,plays};
  }

  // ---- Sauvegarde locale ----
  const LIBRARY="trompetterie:library:v1",PRACTICE="trompetterie:practice:v1";
  function read(key,fallback){try{return JSON.parse(root.localStorage.getItem(key))??fallback}catch{return fallback}}
  function write(key,value){try{root.localStorage.setItem(key,JSON.stringify(value));return true}catch{return false}}
  const Library={
    all:()=>read(LIBRARY,[]),
    get(id){return this.all().find(item=>item.id===id)||null},
    // Renvoie {id, saved} ; saved vaut false si le navigateur n'a plus de place.
    add(fileName,buffer){
      const name=fileName.replace(/\.midi?$/i,""),bytes=new Uint8Array(buffer);let binary="",hash=5381;
      for(const byte of bytes){binary+=String.fromCharCode(byte);hash=(hash*33^byte)>>>0}
      const id=`midi-${hash.toString(36)}-${bytes.length}`;
      const items=this.all().filter(item=>item.id!==id);items.unshift({id,name,data:root.btoa(binary)});
      return{id,name,saved:write(LIBRARY,items)};
    },
    keep(item){return write(LIBRARY,[...this.all().filter(x=>x.id!==item.id),item])},
    remove(id){write(LIBRARY,this.all().filter(item=>item.id!==id))},
    buffer(item){return Uint8Array.from(root.atob(item.data),c=>c.charCodeAt(0)).buffer},
  };
  const Store={load:()=>({settings:{},songs:{},last:null,...read(PRACTICE,{})}),save:value=>write(PRACTICE,value)};

  const api={LOW,HIGH,parseMidi,skyline,songFromMidi,songFromCatalog,shiftSong,lowerHighPhrases,keyOf,easiestKey,writeForTrumpet,splitParts,buildPath,buildSegment,buildWholeSong,typicalGap,nextTempo,pianoFromMidi,placeVoice,pianoFromCatalog,splitBars,buildPianoSegment,buildPianoPath,partSignatures,chordName,chordsOf,harmony,chordSong,chordsToLearn,Library,Store};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.PracticeCore=api;
})(typeof globalThis!=="undefined"?globalThis:window);
