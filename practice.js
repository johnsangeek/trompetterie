"use strict";
(()=>{
  const Core=window.PracticeCore,Score=window.PracticeScore,Files=window.PracticeMedia,Clip=window.PracticeClip,Stems=window.PracticeStems,Media=Files.Media,$=id=>document.getElementById(id);
  const NAMES=["Do","Do♯","Ré","Mi♭","Mi","Fa","Fa♯","Sol","La♭","La","Si♭","Si"];
  const SHELVES=[
    ["Pour débuter",[["happy-birthday","Joyeux Anniversaire",""],["reveille","Le Réveil","Sonnerie"],["say-my-name","Say My Name",""],["mack-the-knife","Mack the Knife","Kurt Weill"],["mood-jazz-accord","Accord de fou","Mood Jazz"]]],
    ["Grands standards",[["all-blues","All Blues","Miles Davis"],["misty","Misty","Erroll Garner"],["moanin","Moanin'","Art Blakey"],["satin-doll","Satin Doll","Duke Ellington"],["stolen-moments","Stolen Moments","Oliver Nelson"],["on-green-dolphin-street","On Green Dolphin Street","Bronisław Kaper"],["new-york-new-york","New York, New York","John Kander"]]],
    ["Ça va vite",[["take-the-a-train","Take the A Train","Duke Ellington"],["it-don-t-mean-a-thing","It Don't Mean a Thing","Duke Ellington"],["four-brothers","Four Brothers","Woody Herman"],["billie-s-bounce","Billie's Bounce","Charlie Parker"],["cherokee","Cherokee","Ray Noble"]]],
    ["Danse et soleil",[["st-thomas","St. Thomas","Sonny Rollins"],["a-night-in-tunisia","A Night in Tunisia","Dizzy Gillespie"],["hey-pachuco","Hey Pachuco!","Royal Crown Revue"],["espana-cani","España Cañí","Pascual Marquina"],["soda-daoud","Soda","Daoud"],["b-y-t","B.Y.T.",""]]]];
  const COVERS={"soda-daoud":"covers/soda-daoud.jpg"};
  const store=Core.Store.load(),query=new URLSearchParams(location.search);
  const PIANO=(query.get("instrument")||store.instrument)==="piano";store.instrument=PIANO?"piano":"trumpet";
  // Au piano les boucles s'enchaînent sans pause ; à la trompette il faut respirer.
  const DEFAULTS={size:PIANO?"4":"4bars",guide:"duo",startPct:"50",climb:"10",every:"4",rest:"0",metronome:true,backing:false,auto:false,view:"fall",mode:"train",songPct:100,songMusic:true,songBacking:true,lyrics:true,songGuide:false,songClick:false,clipView:"3d"};
  const SIZES=PIANO?[["1","1 mesure"],["2","2 mesures"],["4","4 mesures"]]:[["4bars","4 mesures"],["phrase","Par phrase"],["3","3 notes"],["5","5 notes"],["8","8 notes"],["bar","1 mesure"]];
  const HANDS={R:"main droite",L:"main gauche",B:"deux mains",C:"partie d’accords"};
  const HAND_COLORS={R:["#7cc9e8","#1f7197"],L:["#f2bd4e","#99660a"]};
  // Couleurs par registre, comme dans le mode Héros.
  const COLORS={3:["#1683cc","#064d87"],4:["#69d8f7","#27a9d7"],5:["#ffe667","#e6b91c"],6:["#ffb45f","#ed653b"]};
  const LOOKAHEAD=.16,MIN_PCT=20,MAX_PCT=130;

  // L'ancien réglage de base (5 notes) devient « Par phrase », une seule fois : un choix fait ensuite est gardé.
  if(!store.phrases){if(store.settings.size==="5")delete store.settings.size;store.phrases=true}
  // Passage aux blocs de 4 mesures, une seule fois : un choix fait ensuite est gardé.
  if(!store.blocks){for(const s of [store.settings,store.pianoSettings])if(s){delete s.size;delete s.rest}store.blocks=true}
  const settings={...DEFAULTS,...(PIANO?store.pianoSettings:store.settings)};
  let song=null,notes=[],parts=[],path=[],twins=[];
  let step={from:0,to:0},segment=null,pct=50; // étape affichée
  let whole=null,pos=0,lastKind=""; // piste entière, position (en temps depuis le début du morceau)
  let audio=null,master=null,playing=false,timer=0,loops=[],voices=new Set(),current=null,gen=null;
  let samples=[],clock=0,clockAt=0,pps=0,shownNote=undefined,frame=0,wakeLock=null;

  const name=midi=>NAMES[midi%12]+(Math.floor(midi/12)-1);
  const valves=midi=>window.TrumpetFingerings.primary(midi);
  const fingersText=v=>v.length===0?"Aucun piston":v.length===1?`Piston ${v[0]}`:`Pistons ${v.slice(0,-1).join(", ")} et ${v[v.length-1]}`;
  const songMode=()=>settings.mode==="song";
  let clip=false; // plein écran façon clip vidéo
  const scoreView=()=>!clip&&settings.view==="score";
  const num=key=>Number(settings[key]);
  const songKey=id=>PIANO?`piano:${id}`:id;
  const songData=()=>store.songs[songKey(song.id)]||={octave:"0",alreadyWritten:false,done:{},step:{}};
  const doneMap=()=>songData().done[settings.size]||={};
  const spbAt=p=>60/(song.bpm*p/100);
  const save=()=>{store[PIANO?"pianoSettings":"settings"]=settings;Core.Store.save(store)};
  let toastTimer;function toast(message){clearTimeout(toastTimer);$("toast").textContent=message;$("toast").classList.add("show");toastTimer=setTimeout(()=>$("toast").classList.remove("show"),3800)}

  // ---------- Son ----------
  let meter=null,out=null; // out : volume général, après la mesure qui anime le clip
  function ensureAudio(){
    if(!audio){
      audio=new(window.AudioContext||window.webkitAudioContext)();
      const limiter=audio.createDynamicsCompressor();out=audio.createGain();out.gain.value=loudness();out.connect(audio.destination);master=audio.createGain();master.gain.value=.9;master.connect(limiter).connect(out);
      meter=audio.createAnalyser();meter.fftSize=2048;meter.smoothingTimeConstant=.75;limiter.connect(meter);
      if(!PIANO)loadSamples();
    }
    if(audio.state!=="running")audio.resume();
  }
  const loudness=()=>store.mute?0:(store.volume??1)**2;
  function applyVolume(){
    if(out)out.gain.setTargetAtTime(loudness(),audio.currentTime,.02);const shown=store.mute?0:store.volume??1;
    document.querySelectorAll(".vol").forEach(el=>{if(el!==document.activeElement||store.mute)el.value=shown*100;el.style.setProperty("--at",`${shown*100}%`)});
    const b=$("mute");b.setAttribute("aria-pressed",String(shown===0));b.setAttribute("aria-label",shown===0?"Remettre le son":"Couper le son");
  }
  document.querySelectorAll(".vol").forEach(el=>{el.oninput=()=>{store.volume=el.value/100;store.mute=false;applyVolume()};el.onchange=save});
  $("mute").onclick=()=>{if(store.volume===0)store.volume=1;else store.mute=!store.mute;applyVolume();save();if(store.mute)toast("Son coupé. Les notes continuent de défiler.")};
  applyVolume();
  async function loadSamples(){
    const files={F3:53,A3:57,C4:60,Ds4:63,F4:65,G4:67,As4:70,D5:74,F5:77,A5:81,C6:84};
    await Promise.all(Object.entries(files).map(async([file,midi])=>{
      try{
        const response=await fetch(`assets/trumpet-samples/${file}.mp3`);if(!response.ok)return;
        const buffer=await audio.decodeAudioData(await response.arrayBuffer()),data=buffer.getChannelData(0);
        let peak=0;for(let i=0;i<data.length;i+=4)peak=Math.max(peak,Math.abs(data[i]));
        let onset=0;while(onset<data.length&&Math.abs(data[onset])<peak*.08)onset++; // supprime le silence du début
        samples.push({midi,buffer,offset:Math.max(0,onset/buffer.sampleRate-.004),gain:.5/(peak||1)});
      }catch{/* le son de synthèse prend le relais */}
    }));
  }
  function track(source){voices.add(source);source.onended=()=>voices.delete(source)}
  function trumpet(midi,when,duration){
    const sample=samples.length?samples.reduce((a,b)=>Math.abs(b.midi-midi)<Math.abs(a.midi-midi)?b:a):null,gain=audio.createGain(),length=Math.max(.09,duration*.92);
    let source,peak;
    if(sample){source=audio.createBufferSource();source.buffer=sample.buffer;source.playbackRate.value=2**((midi-sample.midi)/12);peak=sample.gain}
    else{source=audio.createOscillator();source.type="triangle";source.frequency.value=440*2**((midi-69)/12);peak=.2}
    gain.gain.setValueAtTime(0,when);gain.gain.linearRampToValueAtTime(peak,when+.008);gain.gain.setValueAtTime(peak,when+Math.max(.01,length-.04));gain.gain.linearRampToValueAtTime(0,when+length+.02);
    source.connect(gain).connect(master);sample?source.start(when,sample.offset):source.start(when);source.stop(when+length+.04);track(source);
  }
  let pianoWave=null;
  function piano(midi,when,duration,level=.17){
    pianoWave||=audio.createPeriodicWave(new Float32Array(9),new Float32Array([0,1,.55,.28,.2,.1,.07,.04,.03]));
    const o=audio.createOscillator(),g=audio.createGain(),f=audio.createBiquadFilter(),hz=440*2**((midi-69)/12),end=when+Math.max(.12,duration);
    o.setPeriodicWave(pianoWave);o.frequency.value=hz;f.type="lowpass";f.frequency.setValueAtTime(Math.min(9000,hz*9),when);f.frequency.exponentialRampToValueAtTime(Math.min(5000,hz*3),when+.5);
    const fade=Math.max(.35,1.7-(midi-36)*.02);g.gain.setValueAtTime(0,when);g.gain.linearRampToValueAtTime(level,when+.004);g.gain.setTargetAtTime(0,when+.004,fade);g.gain.setTargetAtTime(0,end,.05);
    o.connect(f).connect(g).connect(master);o.start(when);o.stop(end+.35);track(o);
  }
  const sing=PIANO?piano:trumpet;
  function click(when,accent){
    const o=audio.createOscillator(),g=audio.createGain();o.type="square";o.frequency.value=accent?1500:1000;
    g.gain.setValueAtTime(accent?.075:.045,when);g.gain.exponentialRampToValueAtTime(.0001,when+.04);o.connect(g).connect(master);o.start(when);o.stop(when+.05);track(o);
  }
  function silence(){voices.forEach(v=>{try{v.stop()}catch{}});voices.clear()}

  // ---------- Boucles ----------
  // Une boucle = {seg, step, t0, spb, from, first, kind, pct, nth}. Elle joue à partir
  // de `from`, après un décompte qui commence à `first`. t0 est l'heure audio
  // du temps 0 ; les boucles sont créées d'avance, donc l'enchaînement est continu
  // même quand le tempo monte.
  const loopEnd=l=>l.t0+l.seg.period*l.spb;
  const isDownbeat=beat=>{const m=((beat%song.beatsPerBar)+song.beatsPerBar)%song.beatsPerBar;return m<.01||song.beatsPerBar-m<.01};
  function makeLoop(seg,target,at,lead,from=0){
    const l={seg,step:target,from,first:from-lead,spb:spbAt(gen.pct),pct:gen.pct,cursor:0};
    l.kind=songMode()?"play":settings.guide==="duo"?(gen.count%2===0?"listen":"play"):settings.guide==="always"?"with":"play";
    gen.count++;if(l.kind!=="listen"&&!judging()&&!from)gen.plays++; // une reprise en cours de route ne compte pas
    l.nth=gen.plays;l.hits=new Set();l.extra=0;l.judged=l.kind==="listen"||from>0||seg.notes.length===0;l.t0=at-l.first*l.spb;l.events=[];
    for(let b=l.first;b<seg.period;b++)l.events.push({rel:b,click:true,accent:isDownbeat(seg.start+b),forced:b<from});
    seg.notes.forEach(n=>{if(n.rel>=from-.05)l.events.push({rel:n.rel,note:n})});
    seg.backing.forEach(n=>{if(n.rel>=from-.05)l.events.push({rel:n.rel,back:n})});
    l.events.sort((a,b)=>a.rel-b.rel);
    return l;
  }
  function pushNextLoop(){
    const last=loops[loops.length-1],at=loopEnd(last),target=100;
    if(settings.auto&&gen.pct>=target&&gen.plays>=num("every")&&last.kind!=="listen"){
      const next=stepAfter(last.step);
      if(next){gen={count:0,plays:0,pct:startPct()};loops.push(makeLoop(segmentFor(next),next,at,leadBeats()));return}
    }
    if(last.kind!=="listen")Object.assign(gen,Core.nextTempo({pct:gen.pct,plays:gen.plays,every:num("every"),step:num("climb"),target}));
    loops.push(makeLoop(last.seg,last.step,at,0));
  }

  // ---------- Clavier branché ----------
  let midiAccess=null,midiInputs=0,accuracy=null;const down=new Map();
  const judging=()=>PIANO&&midiInputs>0;
  const heardTime=()=>audio.currentTime-(audio.outputLatency||0);
  function keyDown(midi){
    if($("chordDialog").open){chordDown(midi,true);return}
    let verdict="";
    if(playing&&audio){
      const now=heardTime();let best=null;
      for(const l of loops){
        if(l.kind==="listen"||l.judged)continue;
        l.seg.notes.forEach((n,k)=>{if(n.sound!==midi||l.hits.has(k))return;const gap=Math.abs(l.t0+n.rel*l.spb-now);if(gap<=Math.min(.28,l.spb*.45)&&(!best||gap<best.gap))best={l,k,gap}});
      }
      if(best){best.l.hits.add(best.k);verdict="ok"}
      else{const l=loops.find(x=>now<loopEnd(x));if(l&&l.kind!=="listen"&&now>l.t0-.3){l.extra++;verdict="no"}}
    }
    down.set(midi,verdict);requestDraw();
  }
  function keyUp(midi){down.delete(midi);if($("chordDialog").open)chordUp(midi);requestDraw()}
  function judge(now){
    for(const l of loops){
      const last=l.seg.notes[l.seg.notes.length-1];
      if(l.judged||now<l.t0+last.rel*l.spb+.3)continue;
      l.judged=true;if(!judging())continue;
      accuracy=Math.round(100*l.hits.size/(l.seg.notes.length+l.extra/2));
      // Les boucles suivantes ont été préparées d'avance : on les refait avec le résultat.
      const from=loops.findIndex(x=>x!==l&&x.t0+x.first*x.spb>audio.currentTime+LOOKAHEAD&&x.t0>=l.t0);
      if(accuracy>=85)gen.plays++;
      if(from>0){gen={count:loops[from-1].kind==="listen"?1:2,plays:gen.plays,pct:loops[from-1].pct};loops.length=from}
      renderCoach();tick();
    }
  }
  async function connectKeyboard(){
    if(!navigator.requestMIDIAccess){toast("Ce navigateur ne lit pas les claviers. Essaie Chrome ou Edge, sur ordinateur.");return}
    try{midiAccess||=await navigator.requestMIDIAccess()}catch{toast("Accès au clavier refusé. Autorise le MIDI dans les réglages du navigateur.");return}
    const attach=()=>{
      const inputs=[...midiAccess.inputs.values()].filter(i=>i.state==="connected"),before=midiInputs;midiInputs=inputs.length;
      inputs.forEach(i=>{i.onmidimessage=({data:[status,key,velocity]})=>{const type=status&0xf0;if(type===0x90&&velocity>0)keyDown(key);else if(type===0x80||type===0x90)keyUp(key)}});
      $("keyboardState").textContent=inputs.length?`Branché : ${inputs.map(i=>i.name).join(", ")}`:"Aucun clavier détecté. Branche-le en USB et allume-le.";
      if(before!==midiInputs){accuracy=null;down.clear();renderCoach()}
    };
    midiAccess.onstatechange=attach;attach();
  }
  const leadBeats=()=>Math.max(3,Math.round(song.beatsPerBar));
  // Le tempo réglé à la main reste celui du morceau, partie après partie.
  const startPct=()=>songMode()?num("songPct"):songData().pct||num("startPct");
  let chordPart=null; // le morceau réduit à ses accords (main « C »)
  const segmentFor=s=>PIANO&&s.hand==="C"?Core.buildPianoSegment(chordPart,parts,{...s,hand:"R"},num("rest")):PIANO?Core.buildPianoSegment(song,parts,s,num("rest")):Core.buildSegment(song,notes,parts,s.from,s.to,num("rest"));

  function tick(){
    if(!playing)return;
    const now=audio.currentTime,horizon=now+LOOKAHEAD;
    judge(heardTime());
    if(songMode()){followTune(now);if(now>loopEnd(loops[0])+.6&&!(tuneState==="on"&&!tune.ended&&tune.duration-tune.currentTime<20)){finishSong();return}}
    else while(loopEnd(loops[loops.length-1])<now+8)pushNextLoop();
    for(const l of loops){
      while(l.cursor<l.events.length){
        const e=l.events[l.cursor],when=l.t0+e.rel*l.spb;if(when>horizon)break;l.cursor++;
        if(when<now-.05)continue;const at=Math.max(now,when);
        if(e.click){if((songMode()?settings.songClick:settings.metronome)||e.forced)click(at,e.accent)}
        else if(e.note){if(l.kind!=="play"||songMode()&&settings.songGuide)sing(e.note.sound,at,e.note.dur*l.spb)}
        else if(songMode()){if(settings.songBacking)piano(e.back.sound,at,e.back.dur*l.spb,.13)}
        else if(settings.backing)piano(e.back.sound,at,e.back.dur*l.spb,.08);
      }
    }
    while(loops.length>1&&loopEnd(loops[0])<now-1.5)loops.shift();
  }

  // Repart de la position affichée ; au début de l'étape, c'est une boucle normale.
  // quick : on vient de se déplacer dans le morceau, ça repart sans décompte.
  function start(quick=false){
    if(!segment)return;ensureAudio();silence();accuracy=null;
    const rel=pos-segment.start,from=!songMode()&&rel<=segment.notes[0].rel+.02||rel<.1||rel>=segment.length-.1?0:Math.floor(rel+.1);
    gen={count:from&&lastKind==="play"?1:0,plays:gen?.plays||0,pct};
    const entry=segment.notes.find(n=>n.rel>=from),lead=quick&&songMode()||clip&&entry&&entry.rel-from>=leadBeats()?0:leadBeats(); // en clip, l'intro sert de décompte
    loops=[makeLoop(segment,step,audio.currentTime+.12,lead,from)];
    armTune();playing=true;current=null;shownNote=undefined;clock=audio.currentTime;clockAt=performance.now();
    document.body.classList.add("playing");$("play").setAttribute("aria-label","Pause");
    clearInterval(timer);timer=setInterval(tick,25);tick();requestDraw();
    navigator.wakeLock?.request("screen").then(l=>{if(playing)wakeLock=l;else l.release()}).catch(()=>{});
  }
  function stop(){
    if(!playing)return;
    if(current){
      const rel=(clock-current.t0)/current.spb;lastKind=current.kind;
      pos=rel>=current.seg.length-.05?homeOf(current.seg):current.seg.start+Math.max(current.from,rel);
      gen={plays:judging()?gen.plays:current.kind==="listen"||current.from?current.nth:current.nth-1};
    }
    if(tuneState!=="off"){tune.pause();tuneState="off"}
    playing=false;clearInterval(timer);silence();loops=[];current=null;
    document.body.classList.remove("playing");$("play").setAttribute("aria-label","Lecture");wakeLock?.release().catch(()=>{});wakeLock=null;
    renderCoach();showNote(null);requestDraw();
  }

  // Juste avant la première note de l'étape.
  const homeOf=seg=>songMode()?0:PIANO||settings.size==="4bars"?seg.start:seg.start+Math.max(0,seg.notes[0].rel-.12);

  function finishSong(){
    const score=judging()&&accuracy!==null?` ${accuracy} % de notes justes.`:"";stop();gen=null;pos=0;requestDraw();toast(`Fin du morceau, bravo !${score}`);
  }

  // ---------- Défilement ----------
  let dragging=null,resume=false,restTimer=0,glide=0,crossed=null,lastPreview=0;
  const partAt=beat=>{
    let k=0;parts.forEach((p,j)=>{if((p.t0??Math.floor(notes[p.start].beat+.06))<=beat+.01)k=j});return k;
  };
  function seek(beat){
    if(playing){resume=true;stop()}
    pos=Math.max(whole.start,Math.min(whole.start+whole.length-.05,beat));
    const k=partAt(pos);
    if(!songMode()&&(k<step.from||k>step.to)){showStep({from:k,to:k,hand:step.hand},true);gen=null;renderCoach()}
    previewCrossed();requestDraw();clearTimeout(restTimer);restTimer=setTimeout(rest,160);
  }
  // Fin du geste : si ça jouait avant, ça repart d'ici.
  function rest(){if(dragging||glide)return;if(resume){resume=false;start(true)}}
  // Fait entendre la note qui passe sur la ligne, si le défilement est assez lent.
  function previewCrossed(){
    const rel=pos-whole.start,list=whole.notes;let lo=0,hi=list.length;while(lo<hi){const mid=lo+hi>>1;if(list[mid].rel<=rel)lo=mid+1;else hi=mid}
    const n=list[lo-1];if(n===crossed)return;crossed=n;const t=performance.now();
    if(!n||!audio||audio.state!=="running"||t-lastPreview<70)return;lastPreview=t;silence();
    list.forEach(x=>{if(Math.abs(x.rel-n.rel)<.04)sing(x.sound,audio.currentTime+.01,.35)});
  }

  // Change le tempo sans couper la boucle : on garde la position musicale.
  function setPct(value){
    pct=Math.max(MIN_PCT,Math.min(MAX_PCT,value));if(songMode())settings.songPct=pct;else songData().pct=pct;save();
    if(playing){
      const now=audio.currentTime,at=loops.findIndex(l=>now<loopEnd(l)),l=loops[Math.max(0,at)];
      const rel=(now-l.t0)/l.spb;l.spb=spbAt(pct);l.t0=now-rel*l.spb;l.pct=pct;if(tuneState!=="off")tune.playbackRate=pct/100;
      loops.length=loops.indexOf(l)+1;
      gen={count:l.kind==="listen"?1:2,plays:l.kind==="listen"||judging()?0:1,pct};l.nth=gen.plays;tick();
    }
    renderCoach();
  }

  // ---------- Étapes ----------
  const same=(a,b)=>a.from===b.from&&a.to===b.to&&a.hand===b.hand;
  const pathIndex=s=>path.findIndex(p=>same(p,s));
  function stepAfter(s){
    const i=pathIndex(s);if(i>=0)return path[i+1]||null;
    const next=Math.min(parts.length-1,s.to+1);return s.to+1<parts.length?{from:next,to:next,hand:s.hand}:null;
  }
  function stepBefore(s){const i=pathIndex(s);return i>0?path[i-1]:i===0?null:{from:Math.max(0,s.from-1),to:Math.max(0,s.from-1),hand:s.hand}}
  function showStep(next,keepPos=false){
    step={from:next.from,to:next.to,...(PIANO&&{hand:next.hand||"B"})};const full=()=>segmentFor({from:0,to:parts.length-1,hand:step.hand});
    if(songMode()){if(!whole||whole.hand!==step.hand)whole={...Core.buildWholeSong(step.hand==="C"?chordPart:song,full()),hand:step.hand};segment=whole}
    else segment=segmentFor(step);
    if(PIANO)segment.chords=Core.chordsOf(segment);$("chordsButton").hidden=!PIANO||!chordPart?.right.length;
    if(!whole||whole.hand!==step.hand)whole={...full(),hand:step.hand};
    if(!keepPos)pos=homeOf(segment);if(!songMode())songData().step[settings.size]=step;save();
    renderCards();renderParts();
  }
  function goTo(next,{keepPct=false}={}){
    if(!next)return;const was=playing;if(was)stop();
    if(!keepPct)pct=startPct();gen=null;lastKind="";resume=false;
    showStep(next);renderCoach();showNote(null);if(was)start();else requestDraw();
  }
  // Une partie validée vaut aussi pour ses répétitions exactes ailleurs dans le morceau.
  function markDone(reached){
    const done=doneMap(),suffix=PIANO&&step.hand!=="B"?step.hand:"";
    for(let k=step.from;k<=step.to;k++)parts.forEach((_,j)=>{if(j===k||PIANO&&twins[j]===twins[k])done[j+suffix]=Math.max(done[j+suffix]||0,reached)});
  }
  const doneOf=k=>{const done=doneMap();return Math.max(done[k]||0,Math.round(((done[k+"R"]||0)+(done[k+"L"]||0))/3))};
  function validate(){
    const reached=Math.min(100,pct);markDone(reached);
    const next=stepAfter(step);save();
    if(next)goTo(next);else{stop();renderParts();toast(reached>=100?"Bravo, tu tiens le morceau entier au tempo !":"Morceau entier validé. Remonte le tempo pour la suite.")}
  }

  // ---------- Affichage ----------
  const both=()=>PIANO&&song.right.length>0&&song.left.length>0;
  function renderCoach(){
    if(!segment)return;
    if(songMode()){
      const help=musicOn()?"La vraie musique joue, calée sur tes notes.":segment.backing.length?PIANO&&(both()&&step.hand!=="B"||step.hand==="C")?`Tu joues la ${HANDS[step.hand]}, le reste joue tout seul.`:PIANO?"Tu joues le piano, le reste joue tout seul.":"L’accompagnement joue tout seul, toi tu joues la mélodie.":"Ce morceau n’a pas d’accompagnement : active le métronome pour te guider.";
      $("stepCount").textContent="Sans boucle";$("stepTitle").textContent="Morceau entier";$("stepHint").textContent=help;
      $("bpmNow").textContent=Math.round(song.bpm*pct/100);$("pctNow").textContent=`${pct} %`;
      paintHands();paintDrawer();
      document.querySelectorAll("[data-mix]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.mix==="songMusic"?musicOn():settings[b.dataset.mix])));
      document.querySelectorAll("[data-mix=songMusic]").forEach(b=>b.textContent=media?.audio?"Musique":"+ Musique");return;
    }
    const i=pathIndex(step),count=step.to-step.from+1,all=count===parts.length&&count>1,l=current,plays=!l?0:judging()?gen.plays:l.kind==="listen"?l.nth:l.nth-1,every=num("every"),climb=num("climb");
    const twin=PIANO&&count===1?twins.indexOf(twins[step.from]):step.from;
    $("stepCount").textContent=i>=0?`Étape ${i+1} sur ${path.length}`:twin<step.from?`Identique à la partie ${twin+1}`:"Étape libre";
    $("stepTitle").textContent=all?"Tout le morceau":count===1?`Partie ${step.from+1}`:`Parties ${step.from+1} à ${step.to+1}`;
    if(PIANO){
      const a=parts[step.from],z=parts[step.to],first=a.bar,last=z.bar+z.bars-1;
      $("stepHint").textContent=`${first===last?`Mesure ${first}`:`Mesures ${first} à ${last}`}, ${both()||step.hand==="C"?HANDS[step.hand]:"en boucle"}.`;
      paintHands();
    }else if(parts[step.from].bar)$("stepHint").textContent=`Mesures ${parts[step.from].bar} à ${parts[step.to].bar+parts[step.to].bars-1}, en boucle.`;
    else $("stepHint").textContent=all?"Tu enchaînes tout, du début à la fin.":count===1?`${settings.size==="phrase"?"Une phrase de ":""}${segment.notes.length} note${segment.notes.length>1?"s":""} en boucle, jusqu’à ce que les doigts partent tout seuls.`:step.from===0&&count>2?"Tu reprends depuis le début.":"Tu colles les parties que tu connais déjà.";
    $("bpmNow").textContent=Math.round(song.bpm*pct/100);$("pctNow").textContent=`${pct} %`;
    const climbing=climb>0&&pct<100;
    $("dots").innerHTML=climbing?Array.from({length:every},(_,k)=>`<i class="${k<plays?"on":""}"></i>`).join(""):"";
    $("climbText").textContent=climbing?`puis ${Math.min(100,pct+climb)} %`:pct>=100?"Tempo du morceau":"Tempo fixe";
    if(judging()&&accuracy!==null)$("climbText").textContent+=` · ${accuracy} % juste`;
    $("nextStep").textContent=stepAfter(step)?"C’est bon, étape suivante":"Valider le morceau";
    $("nextStep").classList.toggle("ready",pct>=100&&plays>=2);
    paintDrawer();$("chainCount").textContent=count;$("chainLess").disabled=count<=1;$("chainMore").disabled=step.to>=parts.length-1;
  }
  const paintHands=()=>document.querySelectorAll("[data-hand]").forEach(b=>{b.setAttribute("aria-pressed",String(b.dataset.hand===step.hand));if(b.dataset.hand==="B")b.textContent=both()?"Les deux":"Tout"});
  // Une couleur par partie (en général 4 mesures) : la même sur les doigtés, le numéro et la partition.
  const LOOPS=[["#2f7fc0","#d3e6f5"],["#cc4f7b","#f8d9e3"],["#3c8f5a","#d4ebd9"],["#7657c2","#e3dbf6"],["#b9582f","#f5dccf"],["#1c878c","#cdeae9"]];
  const paintTint=(el,k)=>{const [ink,soft]=LOOPS[k%LOOPS.length];el.style.setProperty("--tint",ink);el.style.setProperty("--soft",soft)};
  function tintCards(partOf){let last=null;[...$("cards").children].forEach((el,i)=>{const k=partOf(i);if(k<0)return;paintTint(el,k);el.classList.toggle("first",last!==null&&k!==last);last=k})}
  function renderParts(){
    const box=$("parts");
    if(box.childElementCount!==parts.length){
      box.innerHTML="";
      parts.forEach((_,k)=>{const b=document.createElement("button");b.type="button";b.className="part";paintTint(b,k);b.textContent=k+1;b.onclick=()=>goTo({from:k,to:k,hand:step.hand});box.appendChild(b)});
    }
    [...box.children].forEach((b,k)=>{const on=k>=step.from&&k<=step.to;b.classList.toggle("current",on);b.setAttribute("aria-pressed",String(on));const value=doneOf(k);b.style.setProperty("--done",value);b.setAttribute("aria-label",`Partie ${k+1}${value?`, validée à ${value} %`:""}`)});
    const first=box.children[step.from];if(first)box.scrollTo({left:first.offsetLeft-box.offsetLeft-60});
  }
  function renderCards(){
    const box=$("cards");box.innerHTML="";shownCard=-1;if(songMode()){shownNote=undefined;return}
    if(PIANO){
      segment.groups.forEach(g=>{
        const b=document.createElement("button");b.type="button";b.className="card chord";
        for(const hand of ["R","L"]){const own=g.notes.filter(n=>n.hand===hand);if(own.length){const line=document.createElement("b");line.className=hand;line.textContent=own.map(n=>NAMES[n.sound%12]).join(" ");b.appendChild(line)}}
        const chord=segment.chords.find(x=>g.notes.filter(n=>n.hand===x.hand).map(n=>n.sound).join(",")===x.key.slice(1));
        b.title=chord?`Apprendre ${chord.name}`:"Écouter";b.onclick=()=>{if(chord)openChord(chord);else{ensureAudio();g.notes.forEach(n=>piano(n.sound,audio.currentTime+.02,.9))}};box.appendChild(b);
      });
      tintCards(i=>{const at=segment.start+segment.groups[i].rel+.06;return parts.findIndex(p=>at>=p.t0&&at<p.t1)});box.scrollLeft=0;shownCard=-1;return;
    }
    segment.notes.forEach(n=>{
      const v=valves(n.written),b=document.createElement("button");b.type="button";b.className="card";b.setAttribute("aria-label",`${name(n.written)}, ${fingersText(v).toLowerCase()}`);
      b.innerHTML=`<b>${name(n.written)}</b><span>${[1,2,3].map(k=>`<i class="${v.includes(k)?"on":""}"></i>`).join("")}</span>`;
      b.onclick=()=>{ensureAudio();trumpet(n.sound,audio.currentTime+.02,.6);if(!playing)showNote(n)};box.appendChild(b);
    });
    const shift=parts[step.from].start;tintCards(i=>parts.findIndex(p=>i+shift>=p.start&&i+shift<p.end));box.scrollLeft=0;shownNote=undefined;
  }
  function showNote(n){
    if(n===shownNote)return;shownNote=n;
    const v=n?valves(n.written):[];
    $("nowNote").textContent=n?name(n.written):"—";$("nowText").textContent=n?fingersText(v):playing?"":"Appuie sur lecture ou fais défiler";
    [...$("nowValves").children].forEach((el,k)=>el.classList.toggle("on",v.includes(k+1)));
    const box=$("cards");box.querySelector(".on.card")?.classList.remove("on");
    const card=n&&box.children[n.index];
    if(card){card.classList.add("on");if(box.scrollWidth>box.clientWidth)box.scrollLeft=card.offsetLeft-box.offsetLeft-box.clientWidth/2+card.offsetWidth/2}
  }
  let shownCard=-1;
  function showCard(k){
    if(k===shownCard)return;shownCard=k;const box=$("cards");box.querySelector(".card.on")?.classList.remove("on");
    const card=box.children[k];if(card){card.classList.add("on");if(box.scrollWidth>box.clientWidth)box.scrollLeft=card.offsetLeft-box.offsetLeft-box.clientWidth/2+card.offsetWidth/2}
  }
  function showPhase(kind,text){const el=$("phase");if(el.textContent!==text)el.textContent=text;if(el.dataset.kind!==kind)el.dataset.kind=kind}

  const canvas=$("highway"),c=canvas.getContext("2d");let W=0,H=0,fills={};
  function resize(){
    const r=canvas.getBoundingClientRect(),d=Math.min(devicePixelRatio||1,clip?1.5:2);W=r.width;H=r.height;
    canvas.width=Math.round(W*d);canvas.height=Math.round(H*d);c.setTransform(d,0,0,d,0,0);requestDraw();
  }
  function requestDraw(){if(!frame)frame=requestAnimationFrame(draw)}

  // L'horloge audio avance par paliers ; on la lisse pour un défilement régulier.
  function visualTime(stamp){
    const real=audio.currentTime-(audio.outputLatency||0),dt=Math.min(.1,(stamp-clockAt)/1000);clockAt=stamp;clock+=Math.max(0,dt);
    const drift=real-clock;clock=Math.abs(drift)>.12?real:clock+drift*.08;return clock;
  }

  function draw(stamp){
    frame=0;if(!segment||!W)return;
    const now=playing?visualTime(stamp):(pos-whole.start)*spbAt(pct),score=scoreView(),hit=PIANO?H-Math.min(130,H*.27):H-46,travel=hit-10;
    let view=loops;
    if(playing){
      const l=loops.find(x=>now<loopEnd(x))||loops[loops.length-1];
      if(l!==current){
        current=l;
        if(!same(l.step,step)){ // passage automatique à l'étape suivante
          markDone(100);
          showStep(l.step);l.seg.chords=segment.chords;segment=l.seg;
        }
        pct=l.pct;renderCoach();
      }
      const rel=(now-l.t0)/l.spb;
      pos=l.seg.start+Math.max(l.from,Math.min(rel,l.seg.length-.05));
      if(rel<l.from)showPhase("",String(Math.min(l.from-l.first,Math.ceil(l.from-rel))));
      else if(songMode())showPhase("",nextEntry(rel));
      else showPhase(l.kind==="listen"?"listen":"play",l.kind==="listen"?"Écoute":l.kind==="with"?"Joue avec moi":"À toi");
      showAt(rel);
    }else{
      const a=segment.start-whole.start;
      view=[{seg:whole,t0:0,spb:spbAt(pct),from:0,first:0,kind:"",focus:[a-.05,a+segment.length-.05]}];
      showPhase("",`Mesure ${Math.floor(pos/song.beatsPerBar+.01)+1}`);showAt(pos-segment.start);
    }
    if(clip){
      const l=view[0];pps=(H*.55)/2.6;if(PIANO)layoutKeys();const beat=(now-l.t0)/l.spb;
      Clip.paint(c,{W,H,now,loop:l,beat,beatsPerBar:song.beatsPerBar,playing,piano:PIANO,flat:settings.clipView==="flat",chord:chordNames(),hit,pps,keys,look,level:levels(),samples:playing?wave:null,
        lyrics:lyricsAt(whole.start+beat),title:songTitle(),artist:media?.artist||artistOf(song.id),name:PIANO?m=>NAMES[m%12]:name,valves,
        message:!playing?"":beat<l.from?String(Math.ceil(l.from-beat)):/^À toi/.test($("phase").textContent)?$("phase").textContent:""});
      if(PIANO){const {lit,soon}=litKeys(view,now);paintKeys(hit,lit,soon)}
      paintMeters();paintScroll();if(playing)requestDraw();return;
    }
    const ref=playing?current:{seg:segment,spb:spbAt(pct)};
    // Zoom : assez d'espace entre deux notes pour lire, sans dépasser 5 s d'avance.
    const wanted=Math.max(travel/5,Math.min(travel/1.1,46/(Core.typicalGap(ref.seg)*ref.spb)));
    if(score){
      paintPages(view[0]===whole||!playing?view[0]:current,now,PIANO?hit-4:H);if(PIANO){layoutKeys();const {lit,soon}=litKeys(view,now);paintKeys(hit,lit,soon)}
      paintMeters();paintScroll();if(playing)requestDraw();return;
    }
    pps=!pps||Math.abs(wanted-pps)<.5?wanted:pps+(wanted-pps)*(playing?.06:.15);
    (PIANO?paintPiano:paint)(view,now,hit);
    paintMeters();paintScroll();if(playing||pps!==wanted)requestDraw();
  }
  // Partition en pages : 4 mesures entières à l'écran, sur une ligne si elles y sont lisibles, sinon
  // sur deux. Quand il y a une suite, elle est déjà affichée sur l'autre ligne : on ne tourne jamais dans le vide.
  let pageRows=[],gapOf=null;
  function paintPages(l,now,height){
    if(gapOf?.seg!==whole)gapOf={seg:whole,gap:Core.typicalGap(whole)};
    const bar=song.beatsPerBar,line=W>=560&&(W-60)/(4*bar)*gapOf.gap>=22?4:2,span=line*bar,base=songMode()?0:Math.floor(segment.start/bar+.01)*bar,end=songMode()?whole.length:segment.start+segment.length;
    const count=Math.max(1,Math.ceil((end-base)/span-.01)),k=Math.max(0,Math.min(count-1,Math.floor((pos-base)/span+.001))),low=PIANO?150:170,two=count>1&&(line===2||height>=2*low);
    const shown=!two?[k]:count===2?[0,1]:k%2?[Math.min(count-1,k+1)===k?k-1:k+1,k]:[k,k+1<count?k+1:k-1],rowH=Math.min(height/shown.length,PIANO?273:240),top=(height-rowH*shown.length)/2;
    c.clearRect(0,0,W,height);pageRows=[];
    shown.forEach((p,row)=>{
      const from=base+p*span,y=top+row*rowH;c.save();c.beginPath();c.rect(0,y,W,rowH);c.clip();c.translate(0,y);
      const block=parts.findIndex(q=>q.t0<=from+.01&&q.t1>=from+span-.01);
      const {left,beatW}=Score.paint(c,{W,H:rowH,view:[l],now,page:{from:from-l.seg.start,to:from-l.seg.start+span,cursor:p===k?Math.max(0,pos-from)+from-l.seg.start:null,label:`Mesure ${from/bar+1}`,tint:block<0?null:LOOPS[block%LOOPS.length][0]},piano:PIANO,beatsPerBar:bar,isDownbeat,label:m=>PIANO?NAMES[m%12]:name(m),valves:m=>valves(m).join(" ")||"0"});
      if(p!==k){c.fillStyle="rgba(243,239,229,.45)";c.fillRect(0,0,W,rowH)}
      c.restore();pageRows.push({from,y,h:rowH,left,beatW,span});if(p===k)pps=beatW/l.spb;
    });
  }
  // La position touchée sur la page, en temps depuis le début du morceau.
  function pageBeat(e,locked){
    const r=canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top,row=locked||pageRows.find(p=>y>=p.y&&y<p.y+p.h);
    return row&&{row,beat:row.from+Math.max(0,Math.min(row.span-.05,(x-row.left)/row.beatW))};
  }
  // Pendant une intro ou un long silence, annonce ton entrée.
  function nextEntry(rel){
    const names=chordNames(),bar=names?`${names[0]}${names[1]?` → ${names[1]}`:""}`:`Mesure ${Math.floor(pos/song.beatsPerBar+.01)+1}`,list=segment.notes;let next=null;
    for(const n of list){if(n.rel<=rel&&rel<n.rel+n.dur)return bar;if(n.rel>rel){next=n;break}}
    if(!next)return bar;const wait=next.rel-rel;
    return wait>song.beatsPerBar?`À toi dans ${Math.ceil(wait/song.beatsPerBar)} mesures`:wait>1.5?`À toi dans ${Math.ceil(wait)}`:bar;
  }
  // L'accord en cours et le suivant, quand on joue la partie d'accords.
  function chordNames(){
    if(!PIANO||step.hand!=="C")return null;const list=chordPart.progression,k=list.findLastIndex(x=>x.beat<=pos+.05);return[list[Math.max(0,k)]?.name||"",list[k+1]?.name||""];
  }
  const clockText=beats=>{const s=Math.max(0,Math.round(beats*spbAt(pct)));return`${Math.floor(s/60)}:${String(s%60).padStart(2,"0")}`};
  function paintSeek(){
    if(!songMode())return;const el=$("seekBar"),share=pos/whole.length*1000;
    if(Math.abs(el.value-share)>=1)el.value=share;el.style.setProperty("--at",`${share/10}%`);
    const text=`${clockText(pos)} / ${clockText(whole.length)}`;if($("seekTime").textContent!==text){$("seekTime").textContent=text;el.setAttribute("aria-valuetext",text)}
  }
  function showAt(rel){
    if(PIANO){let k=-1;while(k+1<segment.groups.length&&segment.groups[k+1].rel<=rel+.02)k++;showCard(k);return}
    let active=null;for(const n of segment.notes)if(n.rel<=rel&&rel<n.rel+n.dur)active=n;showNote(active);
  }
  function paintScroll(){
    paintSeek();
    const bar=$("scroll"),share=v=>`${Math.max(0,Math.min(100,(v-whole.start)/whole.length*100))}%`;
    $("scrollThumb").style.bottom=share(pos);$("scrollStep").style.bottom=share(segment.start);$("scrollStep").style.height=`${segment.length/whole.length*100}%`;
    const value=Math.floor(pos/song.beatsPerBar+.01)+1;if(bar.getAttribute("aria-valuenow")!==String(value)){bar.setAttribute("aria-valuenow",value);bar.setAttribute("aria-valuemax",Math.ceil((whole.start+whole.length)/song.beatsPerBar));bar.setAttribute("aria-valuetext",`Mesure ${value}`)}
  }

  const faded=(l,n)=>l.focus&&(n.rel<l.focus[0]||n.rel>=l.focus[1])?.38:1;
  function paintGrid(view,now,hit,left,width){
    for(const l of view){
      const y0=hit-(l.t0+l.first*l.spb-now)*pps,y1=hit-(l.t0+l.seg.period*l.spb-now)*pps;if(y0<0||y1>H)continue;
      if(l.kind==="listen"){c.fillStyle="rgba(120,180,200,.16)";const a=Math.max(0,y1),b=Math.min(hit,y0);if(b>a)c.fillRect(left,a,width,b-a)}
      for(let b=Math.ceil(l.first*2);b<l.seg.period*2;b++){ // une ligne par demi-temps
        const y=hit-(l.t0+b/2*l.spb-now)*pps;if(y<0||y>hit)continue;
        const beat=b%2===0,bar=beat&&isDownbeat(l.seg.start+b/2);if(!beat&&pps*l.spb<60)continue;
        c.fillStyle=bar?"rgba(23,26,23,.42)":beat?"rgba(23,26,23,.17)":"rgba(23,26,23,.07)";c.fillRect(left,y-(bar?1:.5),width,bar?2:1);
      }
    }
  }

  const BLACK=new Set([1,3,6,8,10]),isBlack=m=>BLACK.has(m%12);
  let keys=null;
  // Étendue du clavier : tout ce que joue la main choisie s'il y a la place, sinon seulement l'étape.
  function layoutKeys(){
    const range=list=>{let lo=Math.min(...list),hi=Math.max(...list);lo-=lo%12;hi+=11-hi%12;if(hi-lo<23)hi=lo+23;return[lo,hi]};
    const whites=([lo,hi])=>{let n=0;for(let m=lo;m<=hi;m++)if(!isBlack(m))n++;return n};
    let span=range((step.hand==="C"?chordPart.right:[...(step.hand==="L"?[]:song.right),...(step.hand==="R"?[]:song.left)]).map(n=>n.midi));if(W/whites(span)<24)span=range(segment.notes.map(n=>n.sound));
    const [lo,hi]=span,size=Math.min(60,W/whites(span)),left=(W-size*whites(span))/2,map=new Map();let x=left;
    for(let m=lo;m<=hi;m++)if(isBlack(m))map.set(m,{x:x-size*.31,w:size*.62,black:true});else{map.set(m,{x,w:size,black:false});x+=size}
    keys={map,left,width:x-left,size,tag:`${W}|${H}|${lo}|${hi}`};
  }
  function litKeys(view,now){
    const lit=new Map(),soon=new Map();let next=Infinity;
    for(const l of view)for(const n of l.seg.notes){
      const at=l.t0+n.rel*l.spb;if(at<=now&&now<at+n.dur*l.spb-.03)lit.set(n.sound,n);
      if(at>now-.01&&at<=next+.02){if(at<next-.02){soon.clear();next=at}soon.set(n.sound,n)}
    }
    return{lit,soon};
  }
  function paintPiano(view,now,hit){
    layoutKeys();const {map,left,width,size}=keys,font="Inter,'Segoe UI',sans-serif";
    c.clearRect(0,0,W,H);c.fillStyle="rgba(255,253,246,.75)";c.fillRect(left,0,width,hit);
    for(const [m,k] of map){if(k.black){c.fillStyle="rgba(23,26,23,.045)";c.fillRect(k.x,0,k.w,hit)}else if(m%12===0){c.fillStyle="rgba(23,26,23,.16)";c.fillRect(k.x-.5,0,1,hit)}}
    paintGrid(view,now,hit,left,width);c.textBaseline="middle";c.textAlign="center";
    const lit=new Map(),soon=new Map();let next=Infinity;
    for(const l of view)for(const n of l.seg.notes){
      const k=map.get(n.sound);if(!k)continue;const at=l.t0+n.rel*l.spb,y=hit-(at-now)*pps,h=Math.max(8,n.dur*l.spb*pps-3);
      if(at>now-.01&&at<=next+.02){if(at<next-.02){soon.clear();next=at}soon.set(n.sound,n)}
      if(y-h>hit||y<0)continue;
      const active=y>=hit,[light,dark]=HAND_COLORS[n.hand],top=y-h,bottom=Math.min(y,hit),x=k.x+(k.black?0:k.w*.12),w=k.black?k.w:k.w*.76;
      if(active)lit.set(n.sound,n);
      c.globalAlpha=Math.min(1,Math.max(.15,y/60))*faded(l,n);c.beginPath();c.roundRect(x,top,w,bottom-top,Math.min(5,(bottom-top)/2));c.fillStyle=light;c.fill();c.strokeStyle=dark;c.lineWidth=active?2.5:1.5;c.stroke();
      if(bottom-top>=16&&w>=15){
        c.fillStyle="#171a17";c.font=`700 ${w>=26?12:9}px ${font}`;c.fillText(NAMES[n.sound%12],x+w/2,bottom-9);
        if(n.finger&&bottom-top>=34){c.font=`600 ${w>=26?12:10}px ${font}`;c.fillStyle=dark;c.fillText(n.finger,x+w/2,bottom-25)}
      }
      c.globalAlpha=1;
    }
    paintKeys(hit,lit,soon);
  }
  function paintKeys(hit,lit,soon){
    const {map,left,width}=keys,font="Inter,'Segoe UI',sans-serif",kh=H-hit-4;
    if(scoreView()&&!clip)c.clearRect(0,hit-7,W,H-hit+7);c.textBaseline="middle";c.textAlign="center";
    const drawKey=(m,k)=>{
      const n=lit.get(m),hint=!n&&soon.get(m),h=k.black?kh*.62:kh;
      c.beginPath();c.roundRect(k.x+.5,hit+4,k.w-1,h-1,[0,0,4,4]);c.fillStyle=n?HAND_COLORS[n.hand][0]:k.black?"#171a17":"#fffdf8";c.fill();c.strokeStyle="#171a17";c.lineWidth=1;c.stroke();
      if(hint){c.beginPath();c.roundRect(k.x+2.5,hit+6,k.w-5,h-6,3);c.strokeStyle=HAND_COLORS[hint.hand][k.black?0:1];c.lineWidth=2.5;c.stroke()}
      const label=n||hint?NAMES[m%12]:m%12===0?`Do${m/12-1}`:"";
      if(label&&k.w>=15){c.fillStyle=k.black&&!n?"#fffaf0":"#171a17";c.font=`${n||hint?700:500} ${k.w>=26?12:9}px ${font}`;c.fillText(label,k.x+k.w/2,hit+h-10)}
      if(down.has(m)){const v=down.get(m);c.beginPath();c.arc(k.x+k.w/2,hit+h-(k.black?26:30),Math.min(8,k.w*.3),0,7);c.fillStyle=v==="ok"?"#1f8a4c":v==="no"?"#c23b2e":"#7a7d74";c.fill()}
    };
    for(const [m,k] of map)if(!k.black)drawKey(m,k);
    for(const [m,k] of map)if(k.black)drawKey(m,k);
    c.fillStyle="#e8a526";c.fillRect(left,hit-1,width,4);
  }

  function paint(view,now,hit){
    const gutter=Math.min(76,W*.18),laneW=Math.min(150,(W-gutter*2)/3),left=(W-laneW*3)/2,right=left+laneW*3;
    c.clearRect(0,0,W,H);
    c.fillStyle="rgba(255,253,246,.75)";c.fillRect(left,0,laneW*3,hit);
    c.textBaseline="middle";
    paintGrid(view,now,hit,left,laneW*3);
    c.fillStyle="rgba(23,26,23,.14)";for(let k=0;k<4;k++)c.fillRect(left+k*laneW-.5,0,1,hit);

    let pressed=[];
    for(const l of view)for(const n of l.seg.notes){
      const y=hit-(l.t0+n.rel*l.spb-now)*pps,h=Math.max(9,n.dur*l.spb*pps-3);
      if(y-h>hit||y<0)continue;
      const active=y>=hit,v=valves(n.written),color=COLORS[Math.max(3,Math.min(6,Math.floor(n.written/12)-1))];
      if(active)pressed=v;
      const top=y-h,bottom=Math.min(y,hit);
      c.globalAlpha=Math.min(1,Math.max(0,y/70))*faded(l,n);
      const bar=(x,w)=>{c.beginPath();c.roundRect(x,top,w,bottom-top,Math.min(6,(bottom-top)/2));c.fillStyle=active?color[1]:color[0];c.fill();c.strokeStyle=color[1];c.lineWidth=1.5;c.stroke()};
      if(v.length)for(const k of v)bar(left+(k-1)*laneW+laneW*.2,laneW*.6);
      else{bar(left+6,laneW*3-12);if(h>=15){c.fillStyle="#171a17";c.font="600 12px Inter,'Segoe UI',sans-serif";c.textAlign="center";c.fillText("à vide",left+laneW*1.5,Math.min(y,hit)-Math.min(h,bottom-top)/2)}}
      if(y<=hit+2){
        const small=n.dur*l.spb*pps<17;
        c.fillStyle="#171a17";c.font=`700 ${small?11:16}px Inter,'Segoe UI',sans-serif`;c.textAlign="right";c.fillText(name(n.written),left-10,Math.min(y-7,hit-8));
        c.textAlign="left";c.fillStyle="#63665d";c.font=`600 ${small?10:13}px Inter,'Segoe UI',sans-serif`;c.fillText(v.length?v.join(" "):"0",right+10,Math.min(y-7,hit-8));
      }
      c.globalAlpha=1;
    }
    c.fillStyle="#e8a526";c.fillRect(left-8,hit-2,laneW*3+16,4);
    c.font="700 16px Inter,'Segoe UI',sans-serif";c.textAlign="center";
    for(let k=1;k<=3;k++){
      const on=pressed.includes(k),x=left+(k-.5)*laneW;c.beginPath();c.arc(x,hit+20,on?21:19,0,7);c.fillStyle=on?"#e8a526":"#171a17";c.fill();c.fillStyle=on?"#171a17":"#fffaf0";c.fillText(k,x,hit+21);
    }
  }

  // ---------- Morceaux ----------
  function rebuild(keepPosition){
    const data=songData(),by=(data.key||0)-(song.shift||0);Core.shiftSong(song,by);song.shift=data.key||0;
    if(PIANO){
      Core.placeVoice(song,data.sung);
      parts=Core.splitBars(song,Number(settings.size));path=Core.buildPianoPath(song,parts);twins=Core.partSignatures(song,parts);notes=[...song.right,...song.left];
      chordPart=Core.chordSong(song);document.querySelectorAll("[data-hand=L],[data-hand=R]").forEach(b=>b.hidden=!both());$("hands").hidden=!both()&&!chordPart.right.length;
    }else{
    if(data.easy)data.octave="0"; // l'octave baisse tout, le mode facile seulement l'aigu : jamais les deux
    notes=Core.writeForTrumpet(song,{octave:Number(data.octave),alreadyWritten:data.alreadyWritten,easy:data.easy});
    parts=Core.splitParts(notes,["bar","phrase","4bars"].includes(settings.size)?settings.size:Number(settings.size),song.beatsPerBar);path=Core.buildPath(parts.length);
    }
    const saved=keepPosition?step:data.step[settings.size],valid=saved&&saved.to<parts.length&&saved.from<=saved.to;
    whole=null;gen=null;$("parts").innerHTML="";if(!keepPosition)pct=startPct();
    showStep(valid?saved:path[0]);renderCoach();showNote(null);requestDraw();
  }
  async function openSong(id,keepOpen){
    try{
      let loaded;
      if(id.startsWith("midi-")){
        const item=Core.Library.get(id);if(!item)throw new Error("Ce MIDI n’est plus enregistré dans ce navigateur.");
        loaded=(PIANO?Core.pianoFromMidi:Core.songFromMidi)(Core.Library.buffer(item),{id,name:item.name});
      }else{
        const response=await fetch(`tracks/${encodeURIComponent(id)}.json`);if(!response.ok)throw new Error("Morceau introuvable.");
        loaded=(PIANO?Core.pianoFromCatalog:Core.songFromCatalog)(await response.json(),{id,name:id});
      }
      const kept=await Media.get(id).catch(()=>null);
      stop();song=loaded;song.midiBpm=song.bpm;media=kept||null;if(media?.audio){song.bpm=media.bpm;if(settings.songMusic)settings.songBacking=false}else if(settings.songMusic)settings.songBacking=true;loadTune(); // sans vraie musique, les accords accompagnent
      store[PIANO?"lastPiano":"last"]=id;pps=0;rebuild(false);
      $("songName").textContent=song.name;renderMedia();bringMusic();if(clip&&settings.lyrics)askLyrics();
      document.title=`${song.name} — Entraînement`;songData().total={...songData().total,[settings.size]:parts.length};save();if(!keepOpen)$("songDialog").close();return true;
    }catch(error){toast(error.message||"Impossible d’ouvrir ce morceau.");return false}
  }
  async function importFile(file){
    try{
      const buffer=await file.arrayBuffer();(PIANO?Core.pianoFromMidi:Core.songFromMidi)(buffer,{}); // vérifie avant d'enregistrer
      const item=Core.Library.add(file.name,buffer);space.edited(item.id);
      if(item.saved){const opened=await openSong(item.id,true);if(opened&&!PIANO&&song.backing.length){settings.backing=true;save();renderCoach()}return opened}
      toast("Plus de place dans ce navigateur : supprime un MIDI et réessaie.");
    }catch(error){toast(error.message||"Impossible de lire ce MIDI.")}
  }
  function progressOf(id){
    const values=Object.keys(store.songs[songKey(id)]?.done?.[settings.size]||{}).filter(k=>/^\d+$/.test(k));return values.length?`${values.length} partie${values.length>1?"s":""} validée${values.length>1?"s":""}`:"";
  }
  const doneRatio=id=>{
    const data=store.songs[songKey(id)],total=data?.total?.[settings.size],count=Object.keys(data?.done?.[settings.size]||{}).filter(k=>/^\d+$/.test(k)).length;return total?Math.min(1,count/total):0;
  };
  // Pochette dessinée quand il n'y a pas d'image : titre, couleur et trois pistons.
  const TINTS=[["#e8a526","#171a17"],["#1f6f8b","#fffaf0"],["#c8553d","#fffaf0"],["#2f5d50","#fffaf0"],["#f0dcb0","#171a17"],["#4a3f6b","#fffaf0"]];
  // À quoi sert ce MIDI : chanter à la trompette, jouer une mélodie, ou jouer du piano à deux mains.
  const ICONS={
    voice:'<path d="M3 10.5v3M3 12h11.5M14.5 12c2.6 0 4.500-1.300 6.500-4v8c-2-2.700-3.900-4-6.500-4M7 12v3.500a1.500 1.500 0 0 0 1.500 1.500h3a1.500 1.500 0 0 0 1.500-1.500V12M8.500 12V8.500M10.500 12V8.500M12.500 12V8.500"/>',
    piano:'<path d="M3.500 5.500h17v13h-17zM9.200 11.500v7M14.800 11.500v7M7.600 5.500v6h3.200v-6M13.200 5.500v6h3.200v-6"/>'};
  ICONS.trumpet=ICONS.voice;
  const KINDS={voice:"Chant à la trompette",trumpet:"Mélodie à la trompette",piano:"Piano à deux mains"},versions=new Map();
  function versionOf(id){
    if(versions.has(id))return versions.get(id);let out={kind:"trumpet",time:""};
    try{
      const {tracks,bpm}=Core.parseMidi(Core.Library.buffer(Core.Library.get(id))),notes=tracks.flatMap(t=>t.notes),end=notes.reduce((m,n)=>Math.max(m,n.beat+n.dur),0)*60/bpm;
      const starts=new Map();notes.forEach(n=>{const k=Math.round(n.beat*16);starts.set(k,(starts.get(k)||0)+1)});const chords=[...starts.values()].filter(v=>v>1).length/starts.size;
      out={kind:tracks.some(t=>/chant|voix|vocal|voice/i.test(t.name))?"voice":chords>.2?"piano":"trumpet",time:`${Math.floor(end/60)}:${String(Math.round(end%60)).padStart(2,"0")}`};
    }catch{/* fichier illisible : on garde l'étiquette simple */}
    versions.set(id,out);return out;
  }
  let coverUrls=[];
  function makeCover(id,title,blob){
    const box=document.createElement("span");box.className="cover";const file=COVERS[id];
    if(blob||file){const img=document.createElement("img");img.alt="";if(blob){img.src=URL.createObjectURL(blob);coverUrls.push(img.src)}else img.src=file;box.appendChild(img);return box}
    let hash=7;for(const x of title)hash=(hash*31+x.charCodeAt(0))>>>0;const place=SHELVES.flatMap(s=>s[1]).findIndex(x=>x[0]===id),[back,ink]=TINTS[(place<0?hash:place)%TINTS.length];box.style.background=back;box.style.color=ink;
    const label=document.createElement("b"),dots=document.createElement("span");label.textContent=title;dots.innerHTML=[1,2,4].map(bit=>`<i class="${(hash>>8)&bit?"on":""}"></i>`).join("");box.append(dots,label);return box;
  }
  async function renderSongs(){
    const known=await Media.covers().catch(()=>new Map());coverUrls.forEach(URL.revokeObjectURL);coverUrls=[];missing=lacksCover(known);if(!hunting)$("coversAll").hidden=!missing.length;
    const list=$("songList"),word=$("songSearch").value.trim().toLowerCase(),plain=t=>t.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();list.innerHTML="";
    const card=([id,title,artist],mine)=>{
      const extra=known.get(id),who=extra?.artist||artist||"",version=mine?versionOf(id):null,box=document.createElement("div"),open=document.createElement("button"),name=document.createElement("strong"),info=document.createElement("small");
      box.className="tile";open.type="button";open.className="tile-open";name.textContent=cleanTitle(extra?.title||"")||title;open.title=[title,who].filter(Boolean).join(" — ");
      info.textContent=version?`${KINDS[version.kind]}${version.time?` · ${version.time}`:""}`:[who,progressOf(id)].filter(Boolean).join(" · ")||(PIANO?"Piano":"Trompette");
      const cover=makeCover(id,title,extra?.cover),done=doneRatio(id);
      if(extra?.music){const tag=document.createElement("em");tag.textContent="Musique";cover.appendChild(tag)}
      if(version){const badge=document.createElement("span");badge.className=`badge ${version.kind}`;badge.innerHTML=`<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[version.kind]}</svg>`;cover.appendChild(badge)}
      if(done){const line=document.createElement("u");line.style.width=`${done*100}%`;cover.appendChild(line)}
      open.append(cover,name,info);// Chaque version s'ouvre sur son instrument ; on peut toujours en changer en haut de la page.
      open.onclick=()=>{const other=version&&(version.kind==="piano")!==PIANO;if(other){save();location.href=`practice.html?instrument=${PIANO?"trumpet":"piano"}&track=${encodeURIComponent(id)}`}else openSong(id)};box.appendChild(open);
      if(mine){const del=document.createElement("button");del.type="button";del.className="del";del.textContent="Retirer";del.setAttribute("aria-label",`Retirer ${title}`);del.onclick=()=>{if(!confirm(`Retirer « ${title} », sa musique et sa progression${space.connected()?" de tous tes appareils":""} ?`))return;Core.Library.remove(id);Media.remove(id).catch(()=>{});space.remove(id).catch(()=>toast("Retiré ici, mais ton espace ne répond pas."));delete store.songs[id];delete store.songs[`piano:${id}`];if(song?.id===id)openSong("happy-birthday",true);save();renderSongs()};box.appendChild(del)}
      return box;
    };
    const shelf=(title,items,mine)=>{
      const shown=items.filter(x=>!word||plain(`${x[1]} ${x[2]||""} ${known.get(x[0])?.artist||""}`).includes(plain(word)));if(!shown.length)return;
      const h=document.createElement("h3"),row=document.createElement("div");h.textContent=title;row.className="shelf";shown.forEach(x=>row.appendChild(card(x,mine)));list.append(h,row);
    };
    const hero=$("songHero");hero.hidden=!song||Boolean(word);
    if(song){
      const extra=known.get(song.id),old=hero.querySelector(".cover");old?.remove();hero.prepend(makeCover(song.id,song.name,extra?.cover));
      const mine=song.id.startsWith("midi-");$("heroTitle").textContent=songTitle();$("heroInfo").textContent=[mine?KINDS[versionOf(song.id).kind]:"",extra?.artist||artistOf(song.id),`${Math.round(song.bpm)} BPM`,progressOf(song.id)].filter(Boolean).join(" · ");
    }
    shelf("Mes morceaux",Core.Library.all().map(item=>[item.id,item.name,""]),true);
    SHELVES.forEach(([title,items])=>shelf(title,items,false));
    if(!list.childElementCount){const p=document.createElement("p");p.textContent="Aucun morceau trouvé.";list.appendChild(p)}
  }
  const artistOf=id=>SHELVES.flatMap(s=>s[1]).find(x=>x[0]===id)?.[2]||"";
  function openLibrary(){$("songSearch").value="";renderSongs();if(!$("songDialog").open)$("songDialog").showModal()}

  // ---------- Vraie musique ----------
  // La musique mène, la partition la suit : pas de saut ni de grésillement dans le son.
  let media=null,element=null,stems=null,stemsBusy=null,tune=null,tuneGain=null,tuneUrl="",tuneState="off";
  const musicOn=()=>songMode()&&settings.songMusic&&Boolean(media?.audio);
  const musicTime=beat=>media.offset+beat*60/media.bpm;
  function loadTune(){
    if(stems){stems.close();stems=null}stemsBusy=null;if(element){element.pause();element.removeAttribute("src");element.load()}
    if(tuneUrl)URL.revokeObjectURL(tuneUrl);tuneUrl="";tuneState="off";if(!media?.audio)return;
    tuneUrl=URL.createObjectURL(media.audio);element||=new Audio();tune=element;tune.preload="auto";tune.src=tuneUrl;tune.preservesPitch=tune.webkitPreservesPitch=true;if(songMode()&&mixed())prepareStems();
  }
  function armTune(){
    if(!musicOn()){if(tuneState!=="off"){tune.pause();tuneState="off"}return}
    wireTune();prepareStems();if(stems&&tune!==stems){element.pause();tune=stems}if(song.shift&&!stems){element.pause();tuneState="off";return} // la musique revient dès qu'elle est dans la bonne tonalité
    tuneGain.gain.cancelScheduledValues(0);tuneGain.gain.value=0;tune.playbackRate=pct/100;tuneState="wait";
    // Le téléphone n'autorise le son que pendant l'appui : on lance muet, puis on attend le bon moment.
    if(tune===element)tune.play().then(()=>{if(tuneState==="wait")element.pause()}).catch(()=>{});
  }
  let elementWired=false;
  function wireTune(){
    ensureAudio();if(!tuneGain){tuneGain=audio.createGain();tuneGain.connect(out);tuneGain.connect(meter)}
    if(!elementWired){elementWired=true;audio.createMediaElementSource(element).connect(tuneGain)}
  }

  // ---------- Pistes séparées ----------
  // Tant que tout est à fond, on garde le fichier d'origine ; les pistes ne sont décodées qu'au premier réglage.
  const levelsOf=()=>songData().stems||={},levelOf=key=>levelsOf()[key]??1,neutral=()=>!media?.stems||media.stems.every(s=>levelOf(s.key)===1);
  const applyLevels=()=>{if(stems?.kind==="pistes")stems.setGains(media.stems.map(s=>levelOf(s.key)**2))};
  // Il faut le mélangeur dès qu'une piste est réglée ou que la tonalité change.
  const mixed=()=>Boolean(song.shift)||!neutral();
  async function prepareStems(){
    // Les pistes seulement si l'une est réglée ; sinon la musique d'un bloc, pour s'y déplacer sans attente.
    const kind=media?.stems&&!neutral()?"pistes":"tout";if(!media?.audio||stems&&(stems.kind===kind||stems.kind==="pistes")||stemsBusy?.kind===kind)return;
    const job=stemsBusy={kind},target=song,sources=kind==="pistes"?media.stems:[{key:"tout",blob:media.audio}],word=kind==="pistes"?"les pistes":"la musique",quiet=!mixed();wireTune();if(!quiet)paintDrawer(`Je prépare ${word}…`);if(song.shift&&!stems)toast(`Je mets ${word} dans la nouvelle tonalité…`);
    try{
      const player=await Stems.create(audio,sources,(k,n)=>{if(stemsBusy===job&&!quiet)paintDrawer(`Je prépare ${word}…${n>1?` ${k+1} sur ${n}`:""}`)});
      if(stemsBusy!==job||song!==target){player.close();return}
      const before=stems;stemsBusy=null;player.kind=kind;stems=player;stems.setPitch(song.shift||0);stems.node.connect(tuneGain);applyLevels();
      if(!mixed()&&playing&&tune===element)return; // rien à changer à l'oreille : on basculera au prochain départ
      element.pause();tune=stems;tuneState="off";before?.close();if(playing)armTune();paintDrawer("");
    }catch(error){console.error(error);if(stemsBusy===job&&!quiet){paintDrawer(`Impossible de préparer ${word} sur cet appareil.`);if(song.shift)toast("La vraie musique ne peut pas changer de tonalité sur cet appareil. Coupe « Musique » pour garder l’accompagnement.")}}
  }
  function setLevels(change){
    Object.assign(levelsOf(),change);save();if(!settings.songMusic&&media.audio){settings.songMusic=true;settings.songBacking=false;if(playing)armTune();renderCoach()}
    if(stems?.kind==="pistes")applyLevels();else if(!neutral())prepareStems();paintDrawer();
  }
  // ---------- Tonalité ----------
  function setKey({key=songData().key||0,octave=Number(songData().octave)||0}){
    if(!song)return;const data=songData();key=Math.max(-6,Math.min(6,key));if(key===(data.key||0)&&octave===Number(data.octave))return;if(octave)data.easy=false;
    const was=playing||resume,moved=key!==(data.key||0);resume=false;stop();const at=pos;data.key=key;data.octave=String(octave);
    if(moved&&stems)stems.setPitch(key);rebuild(true);pos=at;if(moved&&!stems&&songMode()&&musicOn()&&audio)prepareStems();
    save();renderMedia();if(was)start(true);else requestDraw();
  }
  // Le chant d'un MIDI karaoké est hors de la main droite, sauf si on veut aussi le jouer.
  $("voiceButton").onclick=()=>{const data=songData(),was=playing||resume;resume=false;stop();const at=pos;data.sung=!data.sung;rebuild(true);pos=at;save();renderMedia();if(was)start(true);else requestDraw()};
  // ---------- Mode facile ----------
  // Les passages trop aigus une octave plus bas, le reste inchangé : ça sonne toujours juste avec la musique.
  const lowered=()=>{
    const list=[];notes.forEach((n,i)=>{const bar=Math.floor(n.beat/song.beatsPerBar+.01)+1;if(!n.low)return;if(notes[i-1]?.low)list[list.length-1][1]=bar;else list.push([bar,bar])});
    const text=list.map(([a,b])=>a===b?`${a}`:`${a} à ${b}`),last=text.pop();return last?`Mesure${list.length===1&&list[0][0]===list[0][1]?"":"s"} ${text.length?`${text.join(", ")} et `:""}${last}`:"";
  };
  function paintEasy(){
    const on=!PIANO&&Boolean(songData().easy);document.querySelectorAll("[data-easy]").forEach(b=>b.setAttribute("aria-pressed",String(on)));
    if(PIANO||!on){$("easyNote").textContent="Joue les passages trop aigus une octave plus bas. Le reste ne bouge pas.";return}
    const where=lowered(),top=notes.reduce((a,n)=>Math.max(a,n.written),0);$("easyNote").textContent=where?`${where} une octave plus bas. Tout le reste est inchangé. Ta note la plus haute : ${name(top)}.`:"Rien de trop aigu dans ce morceau.";
  }
  document.querySelectorAll("[data-easy]").forEach(b=>b.onclick=()=>{
    if(!song||PIANO)return;const data=songData(),was=playing||resume;resume=false;stop();const at=pos;data.easy=!data.easy;rebuild(true);pos=at;save();
    if($("drawer").hidden)toast(data.easy?lowered()?`Mode facile : ${lowered().replace("M","m")} une octave plus bas, le reste ne bouge pas.`:"Ce morceau n’a rien de trop aigu.":"Mode facile coupé.");if(was)start(true);else requestDraw();
  });
  function paintKey(){
    const data=songData(),key=data.key||0,octave=PIANO?0:Number(data.octave)||0,{root,minor}=Core.keyOf(song),seen=PIANO||data.alreadyWritten?0:2;
    $("keyNow").textContent=`${NAMES[(root+seen)%12]} ${minor?"mineur":"majeur"}`;
    $("keyShift").textContent=key?`${key>0?"+":"−"}${Math.abs(key)} demi-ton${Math.abs(key)>1?"s":""}`:"Comme l’original";$("keyLess").disabled=key<=-6;$("keyMore").disabled=key>=6;$("keyReset").hidden=!key&&!octave;
    document.querySelectorAll("[data-octave]").forEach(b=>b.setAttribute("aria-pressed",String(Number(b.dataset.octave)===octave)));
    if(PIANO){$("keyRange").textContent="";return}
    const all=notes.map(n=>n.written),low=song.melody.some(n=>n.midi+(data.alreadyWritten?0:2)+octave*12<Core.LOW),out=song.melody.filter(n=>{const m=n.midi+(data.alreadyWritten?0:2)+octave*12;return m>Core.HIGH||m<Core.LOW}).length;
    $("keyRange").textContent=`De ${name(Math.min(...all))} à ${name(Math.max(...all))}.${out?` ${out} note${out>1?"s":""} hors de la trompette, jouée${out>1?"s":""} une octave ${low?"plus haut":"plus bas"}.`:""}`;
  }
  $("keyLess").onclick=()=>setKey({key:(songData().key||0)-1});$("keyMore").onclick=()=>setKey({key:(songData().key||0)+1});$("keyReset").onclick=()=>setKey({key:0,octave:0});
  document.querySelectorAll("[data-octave]").forEach(b=>b.onclick=()=>setKey({octave:Number(b.dataset.octave)}));
  $("keyEasy").onclick=()=>{
    const data=songData(),now=data.key||0;Core.shiftSong(song,-song.shift);const best=Core.easiestKey(song,{piano:PIANO,alreadyWritten:data.alreadyWritten});Core.shiftSong(song,song.shift);
    if(best.key===now&&(PIANO||best.octave===Number(data.octave)))toast("Tu es déjà dans la tonalité la plus facile.");else setKey(PIANO?{key:best.key}:best);
  };
  let drawerNote="",faders="";
  function paintDrawer(note){
    if(note!==undefined)drawerNote=note;if(!song)return;if(notes.length)paintEasy();$("voiceButton").hidden=!song.voice?.length;$("voiceButton").setAttribute("aria-pressed",String(Boolean(songData().sung)));$("lyricsButton").setAttribute("aria-pressed",String(settings.lyrics));if(!$("drawer").hidden&&notes.length)paintKey();
    $("speed").value=pct;$("speed").style.setProperty("--at",`${(pct-30)}%`);$("speedNow").textContent=`${pct} %`;$("speedBpm").textContent=`${Math.round(song.bpm*pct/100)} BPM`;
    document.querySelectorAll("[data-clipview]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.clipview===settings.clipView)));
    const list=media?.stems||[],box=$("faders"),tag=song.id+list.map(s=>s.key);$("stemsEmpty").hidden=list.length>0;$("stemPresets").hidden=!list.length;$("stemsNote").textContent=drawerNote;
    if(faders!==tag){
      faders=tag;box.innerHTML="";
      for(const s of list){
        const row=document.createElement("div");row.className="fader";row.dataset.stem=s.key;
        row.innerHTML=`<button type="button" class="stem"></button><span class="level"><i></i><input type="range" min="0" max="100" step="1"></span><button type="button" class="solo">Seul</button>`;
        const [name,input,solo]=[row.querySelector(".stem"),row.querySelector("input"),row.querySelector(".solo")];name.textContent=s.label;input.setAttribute("aria-label",`Volume ${s.label}`);solo.setAttribute("aria-label",`${s.label} seul`);
        name.onclick=()=>setLevels({[s.key]:levelOf(s.key)>0?0:1});input.oninput=()=>setLevels({[s.key]:input.value/100});
        solo.onclick=()=>setLevels(Object.fromEntries(list.map(x=>[x.key,isSolo(s.key)?1:x.key===s.key?1:0])));box.appendChild(row);
      }
    }
    for(const row of box.children){
      const key=row.dataset.stem,v=levelOf(key),input=row.querySelector("input");if(input!==document.activeElement||Math.abs(input.value-v*100)>1)input.value=v*100;input.style.setProperty("--at",`${v*100}%`);
      row.querySelector(".stem").setAttribute("aria-pressed",String(v>0));row.querySelector(".solo").setAttribute("aria-pressed",String(isSolo(key)));
    }
    const own=PIANO&&list.some(s=>s.key==="piano")?"piano":"voix";$("presetOwn").textContent=own==="piano"?"Sans le piano":"Voix seule";
    const only=(off)=>list.length>0&&list.every(s=>levelOf(s.key)===(off(s.key)?0:1));
    $("presetAll").setAttribute("aria-pressed",String(only(()=>false)));$("presetNoVoice").setAttribute("aria-pressed",String(only(k=>k==="voix")));$("presetOwn").setAttribute("aria-pressed",String(only(k=>own==="piano"?k==="piano":k!=="voix")));
    const preset=off=>()=>setLevels(Object.fromEntries(list.map(s=>[s.key,off(s.key)?0:1])));$("presetAll").onclick=preset(()=>false);$("presetNoVoice").onclick=preset(k=>k==="voix");$("presetOwn").onclick=preset(k=>own==="piano"?k==="piano":k!=="voix");
  }
  const isSolo=key=>media.stems.length>1&&media.stems.every(s=>s.key===key?levelOf(s.key)>0:levelOf(s.key)===0);
  function paintMeters(){
    if($("drawer").hidden)return;[...$("faders").children].forEach((row,k)=>row.style.setProperty("--peak",String(playing&&stems?.kind==="pistes"&&tuneState==="on"?Math.min(1,(stems.peaks[k]||0)*1.4):0)));
  }
  function toggleDrawer(show=$("drawer").hidden){$("drawer").hidden=!show;$("drawerButton").setAttribute("aria-expanded",String(show));document.body.classList.toggle("drawer-open",show);if(show)paintDrawer();if(clip)wakeControls()}
  $("drawerButton").onclick=()=>toggleDrawer();$("drawerClose").onclick=()=>toggleDrawer(false);
  $("speed").oninput=e=>setPct(Number(e.target.value));$("speedLess").onclick=()=>setPct(pct-5);$("speedMore").onclick=()=>setPct(pct+5);
  document.querySelectorAll("[data-clipview]").forEach(b=>b.onclick=()=>{settings.clipView=b.dataset.clipview;save();paintDrawer();requestDraw()});
  $("stemsAdd").onclick=()=>$("stemsInput").click();$("stemsInput").onchange=e=>{const files=[...e.target.files];e.target.value="";if(files.length){$("musicDialog").close();attachStems(files)}};
  // Un .zip de pistes, ou les fichiers de pistes choisis un par un (« voix.mp3 », « batterie.mp3 »…).
  async function attachStems(files){
    if(!song)return;const target=song;stop();toast("J’ouvre les pistes…");
    try{
      const {music,stems:list}=await Stems.collect([files].flat());if(song!==target)return;
      if(music)await attachMusic(music,{stems:list});else if(media?.audio){await saveMedia({stems:list,remote:undefined});loadTune()}else{toast("Choisis aussi la chanson complète, avec les pistes.");return}
      if(song!==target||!media?.stems)return;setMode("song");renderCoach();
      const shared=await Media.share(song.id,media).catch(()=>[]);shared.forEach(space.edited);toast(`Pistes prêtes${shared.length?" (pour toutes les versions de cette musique)":""}. Règle-les ici.`);toggleDrawer(true);$("stemPresets").scrollIntoView({block:"start"});
    }catch(error){console.error(error);toast(error.message||"Impossible d’ouvrir ces pistes.")}
  }
  function followTune(now){
    const l=loops[0];if(!l||tuneState==="off")return;const beat=(now-l.t0)/l.spb;
    if(tuneState==="wait"){
      const at=musicTime(beat);if(beat<l.from||at<0||at>=(tune.duration||Infinity))return;
      tuneState="on";tune.currentTime=at;tune.playbackRate=l.pct/100;tune.play().catch(()=>{tuneState="off";toast("La musique n’a pas pu démarrer. Appuie encore sur lecture.")});
      tuneGain.gain.setTargetAtTime(.85,now,.03);return;
    }
    if(tune.seeking||tune.paused||tune.readyState<3)return;
    const wanted=now-(tune.currentTime-media.offset)*media.bpm/60*l.spb,gap=wanted-l.t0;l.t0+=Math.abs(gap)>.3?gap:gap*.12;
  }
  // Dans la tonalité du fichier : c'est celle de l'enregistrement.
  const allNotes=()=>(PIANO?[...new Set([...song.right,...song.left,...song.backing,...(song.voice||[])])]:[...song.melody,...song.backing]).map(n=>({...n,midi:n.midi-(song.shift||0)}));
  async function saveMedia(change){
    const id=song.id;media={title:"",artist:"",offset:0,bpm:song.midiBpm,...media,...change};
    try{await Media.put(id,media)}catch{toast("Plus de place dans ce navigateur pour garder ce fichier.")}
    if(Object.keys(change).some(k=>k!=="lyrics"))space.edited(id);
    navigator.storage?.persist?.().catch(()=>{});renderMedia();
  }
  async function attachMusic(file,extra={stems:null}){
    if(!song)return;const target=song;stop();toast("Je cale la musique sur les notes…");
    try{
      const buffer=await file.arrayBuffer(),info=Files.tags(buffer),audioFile=new Blob([buffer],{type:/^audio\//.test(file.type)?file.type:"audio/mpeg"});
      const cover=info.cover?await Files.smallCover(new Blob([info.cover.bytes],{type:info.cover.type})).catch(()=>null):null;
      const found=Files.align(await Files.decode(audioFile),allNotes(),song.midiBpm);if(song!==target)return;
      await saveMedia({audio:audioFile,remote:undefined,lyrics:undefined,...(cover&&{cover}),title:info.title,artist:info.artist,sure:found.sure,offset:found.sure?found.offset:0,bpm:found.sure?found.bpm:song.midiBpm,...extra});
      song.bpm=media.bpm;settings.songMusic=true;settings.songBacking=false;loadTune();setMode("song");renderCoach();save();requestDraw();
      toast(found.sure?"Musique calée. Appuie sur lecture.":"Musique ajoutée, mais je ne suis pas sûr du calage. Ajuste-le dans Réglages.");
    }catch(error){console.error(error);toast("Impossible de lire cette musique. Essaie un fichier MP3.")}
  }
  async function attachCover(file){try{await saveMedia({cover:await Files.smallCover(file)});toast("Pochette ajoutée.")}catch{toast("Impossible de lire cette image.")}}
  // ---------- Pochettes trouvées par le nom ----------
  const wantedFor=(title,artist,name)=>title&&artist?{title:cleanTitle(title),artist}:Files.guess(title||name);
  const songQuery=()=>wantedFor(media?.title,media?.artist||artistOf(song.id),artistOf(song.id)?song.name:media?.title||song.name);
  // Les morceaux du site ont déjà leur nom ; un MIDI importé prend celui du catalogue.
  const named=(id,old,hit)=>id.startsWith("midi-")?{title:old?.title||hit.title,artist:old?.artist||hit.artist}:{};
  // À l'import : pose la pochette seulement si le titre et l'artiste sont reconnus.
  async function autoCover(){
    if(!song||media?.cover||COVERS[song.id])return;const target=song;
    try{
      const hit=(await Files.findCovers(songQuery()))[0];if(!hit?.sure||song!==target)return;
      const cover=await Files.loadCover(hit);if(song!==target||media?.cover)return;
      await saveMedia({cover,...named(song.id,media,hit)});toast(`Pochette trouvée : ${hit.artist}, ${hit.album||hit.title}.`);
    }catch(error){console.warn(error)} // hors ligne : la pochette dessinée reste
  }
  async function showCovers(text){
    const target=song,box=$("coverResults"),note=$("coverNote");box.innerHTML="";note.textContent="Je cherche…";
    try{
      const list=(await Files.findCovers(text)).slice(0,12);if(song!==target||$("coverQuery").value!==text)return;
      note.textContent=list.length?"Touche la bonne pochette.":"Rien trouvé. Essaie avec l’artiste et le titre.";
      for(const hit of list){
        const b=document.createElement("button"),img=document.createElement("img"),name=document.createElement("strong"),info=document.createElement("small");b.type="button";img.alt="";img.src=hit.thumb;img.referrerPolicy="no-referrer";name.textContent=hit.title;info.textContent=[hit.artist,hit.album].filter(Boolean).join(" · ");b.append(img,name,info);
        b.onclick=async()=>{note.textContent="J’ajoute la pochette…";try{const cover=await Files.loadCover(hit);if(song!==target)return;await saveMedia({cover,...named(song.id,media?.audio?media:null,hit)});$("coverDialog").close();toast("Pochette ajoutée.")}catch{note.textContent="Impossible de charger cette image."}};box.appendChild(b);
      }
    }catch(error){note.textContent=error.name==="Error"?error.message:"Pas de réponse. Vérifie ta connexion et réessaie."}
  }
  $("coverFind").onclick=()=>{const q=songQuery();$("coverQuery").value=[q.artist,q.title].filter(Boolean).join(" - ");$("coverDialog").showModal();showCovers($("coverQuery").value)};
  $("coverForm").onsubmit=e=>{e.preventDefault();showCovers($("coverQuery").value)};
  // Toute la bibliothèque d'un coup.
  let missing=[],hunting=false;
  const lacksCover=known=>[...Core.Library.all().map(x=>[x.id,x.name,""]),...SHELVES.flatMap(s=>s[1]).filter(x=>x[2])].filter(([id])=>!COVERS[id]&&!known.get(id)?.cover);
  $("coversAll").onclick=async()=>{
    if(hunting)return;hunting=true;const button=$("coversAll"),list=missing;let count=0,failed="";button.disabled=true;
    for(let k=0;k<list.length;k++){
      const [id,name,artist]=list[k];button.textContent=`Je cherche… ${k+1} sur ${list.length}`;
      try{
        const old=await Media.get(id),hit=(await Files.findCovers(wantedFor(old?.title||(artist?name:""),old?.artist||artist,name)))[0];
        if(hit?.sure){const cover=await Files.loadCover(hit);if(song?.id===id)await saveMedia({cover,...named(id,media,hit)});else await Media.put(id,{title:"",artist:"",offset:0,...old,cover,...named(id,old,hit)});space.edited(id);count++}
      }catch(error){failed=error.name==="Error"?error.message:"La recherche s’est arrêtée. Vérifie ta connexion.";break}
      await new Promise(ok=>setTimeout(ok,350)); // le catalogue limite le nombre de demandes
    }
    hunting=false;button.disabled=false;button.textContent="Trouver les pochettes";await renderSongs();
    toast(failed||`${count} pochette${count>1?"s":""} trouvée${count>1?"s":""} sur ${list.length}.${count<list.length?" Pour les autres : ouvre le morceau, puis Réglages.":""}`);
  };
  let thumbUrl="";
  function renderMedia(){
    if(thumbUrl)URL.revokeObjectURL(thumbUrl);thumbUrl=media?.cover?URL.createObjectURL(media.cover):"";
    loadLook();
    const src=thumbUrl||COVERS[song.id]||"";for(const el of [$("songThumb"),$("mediaThumb")]){el.hidden=!src;if(src)el.src=src}
    $("songMeta").textContent=`${media?.artist?`${media.artist} · `:""}${Math.round(song.bpm)} BPM · ${song.signature} · ${notes.length} notes`;
    const has=Boolean(media?.audio);$("mediaName").textContent=has?[media.title,media.artist].filter(Boolean).join(", ")||"Musique ajoutée":"Pas encore de musique pour ce morceau.";
    $("musicAdd").textContent=has?"Changer la musique":"Ajouter la musique (MP3)";$("musicRemove").hidden=$("syncRow").hidden=!has;
    if(has)$("syncValue").textContent=`${media.offset>=0?"+":"−"}${Math.abs(media.offset).toFixed(2).replace(".",",")} s`;
  }
  const isMidi=f=>/\.midi?$/i.test(f.name),isZip=f=>/\.zip$/i.test(f.name),isImage=f=>/^image\//.test(f.type),isMusic=f=>!isMidi(f)&&(/^audio\//.test(f.type)||/\.(mp3|m4a|aac|wav|ogg|flac)$/i.test(f.name));
  // Un MIDI, sa musique et son image peuvent être choisis ou déposés ensemble.
  async function importFiles(files){
    const midi=files.find(isMidi),music=files.find(isMusic),image=files.find(isImage),pack=files.find(isZip);
    if(!midi&&!music&&!image&&!pack){toast("Choisis un fichier MIDI, une musique, des pistes .zip ou une image.");return}
    if(midi&&!await importFile(midi))return;if(pack)await attachStems(pack);else if(music)await attachMusic(music);if(image)await attachCover(image);else autoCover();
    $("songDialog").close();
  }

  // ---------- Clip ----------
  let look={colors:Clip.palette(null),image:null},wave=new Float32Array(1024),spectrum=new Uint8Array(1024),hideTimer=0;
  const calm=matchMedia("(prefers-reduced-motion:reduce)"),level={low:0,high:0};
  function levels(){
    if(!meter||!playing||calm.matches){level.low*=.9;level.high*=.9;return level}
    meter.getFloatTimeDomainData(wave);meter.getByteFrequencyData(spectrum);
    const band=(a,b)=>{const k=audio.sampleRate/meter.fftSize,from=Math.floor(a/k),to=Math.ceil(b/k);let sum=0;for(let i=from;i<to;i++)sum+=spectrum[i];return sum/(to-from)/255};
    const low=Math.max(0,band(40,160)-.35)*1.5,high=Math.max(0,band(3000,9000)-.1)*1.6; // montée vive, descente douce : jamais de flash
    level.low+=(low-level.low)*(low>level.low?.3:.08);level.high+=(high-level.high)*.15;return level;
  }
  const cleanTitle=t=>t.replace(/\s*[([](feat|ft|from|with)\b[^)\]]*[)\]]/gi,"").trim();
  const songTitle=()=>cleanTitle(media?.title||"")||song.name;
  async function loadLook(){
    const target=song;let image=null;
    try{if(media?.cover)image=await createImageBitmap(media.cover);else if(COVERS[song.id])image=await createImageBitmap(await (await fetch(COVERS[song.id])).blob())}catch{/* couleurs par défaut */}
    if(song!==target)return;look={image,colors:Clip.palette(image)};if(clip)requestDraw();
  }
  // ---------- Mon espace ----------
  const space=PracticeSpace.create({Library:Core.Library,Media,
    onStatus:text=>{$("spaceStatus").textContent=text},
    onChange:async ids=>{
      if(song&&ids.includes(song.id)){
        if(song.id.startsWith("midi-")&&!Core.Library.get(song.id))await openSong("happy-birthday",true);
        else{const had=media?.audio;media=await Media.get(song.id);if(media?.audio!==had&&!media?.audio){stop();song.bpm=song.midiBpm;loadTune()}renderMedia();renderCoach();bringMusic()}
      }
      if($("songDialog").open)await renderSongs();
    }});
  // La musique et les pistes d'un morceau venu de l'espace arrivent à sa première ouverture.
  let bringing=null;
  async function bringMusic(){
    if(!media?.remote||bringing===song.id||!space.connected())return;const target=song;bringing=song.id;toast("Je télécharge la musique de ce morceau…");
    try{
      await space.bring(target.id,(part,remote)=>{
        if(song!==target)return;const was=playing,at=pos;media={...media,...part,remote};
        if(part.audio){if(was)stop();const here=was?pos:at;song.bpm=media.bpm||song.midiBpm;if(settings.songMusic)settings.songBacking=false;loadTune();pos=here;renderMedia();renderCoach();requestDraw();if(was)start(true);if(clip&&settings.lyrics)askLyrics();toast(remote?"Musique prête. Les pistes arrivent…":"Musique prête.")}
        if(part.stems){paintDrawer();if(songMode()&&playing&&mixed())prepareStems();toast("Pistes prêtes.")}
      });
    }catch(error){console.warn(error);if(song===target)toast("La musique n’a pas pu être téléchargée. Rouvre le morceau pour réessayer.")}finally{if(bringing===target.id)bringing=null}
  }
  function paintSpace(){const on=space.connected();$("spaceForm").hidden=on;$("spaceActions").hidden=!on;$("spaceButton").setAttribute("aria-pressed",String(on))}
  $("spaceButton").onclick=()=>{paintSpace();$("spaceDialog").showModal()};
  $("spaceForm").onsubmit=async e=>{
    e.preventDefault();const field=$("spacePassword"),button=e.submitter;$("spaceStatus").textContent="Je me connecte…";if(button)button.disabled=true;
    try{await space.connect(field.value);field.value="";paintSpace();await space.sync()}catch(error){if(!space.connected())$("spaceStatus").textContent=error.name==="Error"?error.message:"Pas de connexion. Réessaie."}finally{if(button)button.disabled=false}
  };
  $("spaceSync").onclick=()=>{$("spaceStatus").textContent="Je vérifie…";space.sync().catch(()=>paintSpace())};
  $("spaceLeave").onclick=()=>{space.disconnect();paintSpace();$("spaceStatus").textContent="Déconnecté. Tes morceaux restent sur cet appareil et dans ton espace."};
  paintSpace();let checked=0;const checkSpace=()=>{if(Date.now()-checked<60000)return;checked=Date.now();space.sync().catch(()=>paintSpace())};
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)checkSpace()});setTimeout(checkSpace,800);
  // ---------- Paroles ----------
  let sung=null,asking=null;
  // Chaque ligne reçoit les notes chantées à ce moment-là : elles font avancer le remplissage.
  function lyricLines(){
    if(sung&&sung.from===media.lyrics&&sung.song===song&&sung.offset===media.offset&&sung.bpm===media.bpm)return sung.list;
    const times=PIANO?[]:song.melody.map(n=>[musicTime(n.beat),musicTime(n.beat+n.dur)]),rows=media.lyrics;
    const list=rows.map((r,i)=>{const end=rows[i+1]?.t??Infinity,marks=times.filter(([a])=>a>=r.t-.4&&a<end-.4);return{...r,end,marks,stop:Math.min(end,marks.length?Math.max(r.t+1.5,marks[marks.length-1][1]+1.2):r.t+7)}});
    sung={from:media.lyrics,song,offset:media.offset,bpm:media.bpm,list};return list;
  }
  function lyricsAt(beat){
    if(!settings.lyrics||!media?.audio||!media.lyrics?.length)return null;
    const t=musicTime(beat),list=lyricLines();let k=-1;while(k+1<list.length&&list[k+1].t-.3<=t)k++;
    const line=list[k]?.text&&t<list[k].stop?list[k]:null,after=list[k+1],next=after?.text&&after.t-t<6?after.text:"";if(!line&&!next)return null;
    let fill=line?1:0;if(line?.marks.length){const m=line.marks,i=m.findIndex(([,b])=>t<b);if(i>=0)fill=(i+Math.max(0,Math.min(1,(t-m[i][0])/(m[i][1]-m[i][0]))))/m.length}
    return{text:line?.text||"",next,fill,alpha:line?Math.max(0,Math.min(1,(t-line.t+.3)/.25,(line.stop-t)/.4)):0};
  }
  async function askLyrics(loud=false){
    if(!media?.audio){if(loud)toast("Ajoute d’abord la musique : les paroles se calent dessus.");return}
    if(media.lyrics?.length||media.lyrics===null&&!loud||asking===song)return;const target=song,kept=media;asking=song;if(loud)toast("Je cherche les paroles…");
    try{
      if(!(element.duration>0))await new Promise((ok,no)=>{element.addEventListener("loadedmetadata",ok,{once:true});setTimeout(()=>no(new Error("durée inconnue")),8000)});
      const lyrics=await Files.findLyrics({...songQuery(),seconds:element.duration});
      if(song===target){await saveMedia({lyrics});requestDraw()}else await Media.put(target.id,{...kept,lyrics});
      if(loud&&!lyrics)toast("Pas de paroles calées pour cette version.");
    }catch(error){console.warn(error);if(loud)toast("Impossible de chercher les paroles. Vérifie ta connexion.")}finally{if(asking===target)asking=null}
  }
  $("lyricsButton").onclick=()=>{settings.lyrics=!settings.lyrics;save();paintDrawer();requestDraw();if(settings.lyrics)askLyrics(true)};
  function wakeControls(){
    document.body.classList.remove("quiet");clearTimeout(hideTimer);if(clip)hideTimer=setTimeout(()=>{if(clip&&playing&&$("drawer").hidden)document.body.classList.add("quiet")},2600);
  }
  function enterClip(){
    if(clip||!song)return;setMode("song");clip=true;document.body.classList.add("clip");resize();wakeControls();if(settings.lyrics)askLyrics();
    document.documentElement.requestFullscreen?.({navigationUI:"hide"}).catch(()=>{});if(!playing)start();
  }
  function leaveClip(){
    if(!clip)return;clip=false;stop();pps=0;document.body.classList.remove("clip","quiet");clearTimeout(hideTimer);if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});resize();renderCoach();
  }
  $("clipButton").onclick=enterClip;$("clipExit").onclick=leaveClip;
  document.addEventListener("fullscreenchange",()=>{if(!document.fullscreenElement)leaveClip()});
  for(const type of ["pointermove","pointerdown","keydown"])document.addEventListener(type,()=>{if(clip)wakeControls()});

  // ---------- Fiche d'accord ----------
  // On apprend l'accord touche par touche (écran ou piano USB), puis on passe au suivant.
  let journey=false,sequence=[],chordList=[],chordAt=0,found=new Set(),chordTimer=0,chain=0,blind=false;
  const chordNow=()=>chordList[chordAt];
  const learned=()=>songData().chords||={};
  // Le parcours : tous les accords du morceau. On regarde, on joue, on rejoue de mémoire, et il est appris.
  function openJourney(){
    const list=Core.chordsToLearn(chordPart.progression);if(!list.length)return;sequence=chordPart.progression.map(x=>list.findIndex(y=>y.label===x.label));
    openChord(list.find(x=>!learned()[x.key])||list[0],list);
  }
  $("chordSong").onclick=()=>{$("chordDialog").close();setMode("song");goTo({...step,hand:"C"});if(!playing)start()};
  function openChord(chord,list){
    journey=Boolean(list);resume=false;stop();ensureAudio();chordList=list||segment.chords;chordAt=Math.max(0,chordList.indexOf(chord));blind=false;
    $("chordDialog").showModal();showChord(0,true);
  }
  function showChord(move,play){
    clearTimeout(chordTimer);chordAt=(chordAt+move+chordList.length)%chordList.length;found.clear();const chord=chordNow();
    $("chordTitle").textContent=chord.name;
    $("chordHint").textContent=`${chord.hand==="R"?"Main droite":"Main gauche"}${chord.inverted?`, avec ${NAMES[chord.bass]} en bas`:""}. Joue-le sur ton piano ou touche les notes ici.`;
    const done=chordList.filter(x=>learned()[x.key]).length;$("chordProgress").hidden=$("chordSong").hidden=!journey;
    if(journey){
      $("chordProgress").textContent=done===chordList.length?"Tous les accords du morceau sont appris.":`${done} appris sur ${chordList.length} accords dans ce morceau`;$("chordSong").classList.toggle("ready",done===chordList.length);
      $("chordHint").textContent=blind?"De mémoire : retrouve les notes sans aide.":`${chord.count>1?`Revient ${chord.count} fois. `:""}Pose les doigts comme sur l’image, puis joue les notes sur ton piano ou ici.`;
    }
    const list=$("chordList");list.innerHTML="";list.hidden=chordList.length<2;
    chordList.forEach((x,k)=>{const b=document.createElement("button");b.type="button";b.textContent=(journey&&learned()[x.key]?"✓ ":"")+x.name;b.setAttribute("aria-pressed",String(k===chordAt));b.onclick=()=>{stopChain();if(journey)blind=false;chordAt=k;showChord(0,true)};list.appendChild(b)});
    const on=list.children[chordAt];if(on)list.scrollLeft=on.offsetLeft-list.offsetLeft-list.clientWidth/2+on.offsetWidth/2;
    $("chordChain").hidden=$("chordNext").hidden=chordList.length<2;$("chordBlind").setAttribute("aria-pressed",String(blind));
    renderChordKeys();paintChord();if(play)playChord();
  }
  function playChord(broken){
    ensureAudio();silence();const list=chordNow().notes,t=audio.currentTime+.03;
    if(broken){list.forEach((n,k)=>piano(n.midi,t+k*.55,.5));list.forEach(n=>piano(n.midi,t+list.length*.55,1.4))}
    else list.forEach(n=>piano(n.midi,t,1.4));
  }
  function renderChordKeys(){
    const box=$("chordKeys"),chord=chordNow(),wanted=new Map(chord.notes.map(n=>[n.midi,n])),midis=[...wanted.keys()];
    let lo=Math.min(...midis),hi=Math.max(...midis);lo-=lo%12;hi+=11-hi%12;if(hi-lo<23){if(chord.hand==="L")lo=hi-23;else hi=lo+23}
    let whites=0;for(let m=lo;m<=hi;m++)if(!isBlack(m))whites++;box.innerHTML="";let x=0;const size=100/whites;
    for(let m=lo;m<=hi;m++){
      const black=isBlack(m),b=document.createElement("button"),n=wanted.get(m);b.type="button";b.dataset.midi=m;b.className=black?"black":"white";b.setAttribute("aria-label",name(m));
      b.style.left=`${black?x-size*.32:x}%`;b.style.width=`${black?size*.64:size}%`;if(!black)x+=size;
      if(n&&!blind){b.classList.add("want",chord.hand);b.innerHTML=`<i>${n.finger||""}</i><span>${NAMES[m%12]}</span>`}
      else if(m%12===0)b.innerHTML=`<span>Do${m/12-1}</span>`;
      b.onpointerdown=e=>{e.preventDefault();chordDown(m,false)};b.onclick=e=>{if(e.detail===0)chordDown(m,false)};box.appendChild(b);
    }
  }
  function paintChord(){
    const el=$("chordScore");el.hidden=blind;const ctx=el.getContext("2d"),w=el.clientWidth,h=el.clientHeight,d=Math.min(devicePixelRatio||1,2),chord=chordNow();el.width=w*d;el.height=h*d;ctx.setTransform(d,0,0,d,0,0);if(blind||!w)return;
    const seg={start:0,length:4,period:4,notes:chord.notes.map(n=>({rel:0,dur:4,sound:n.midi,hand:chord.hand,finger:n.finger}))};
    Score.paint(ctx,{W:w,H:h,view:[{seg,t0:0,spb:1,first:0,kind:""}],now:-.1,pps:w,playX:w*.32,piano:true,beatsPerBar:4,isDownbeat:()=>false,label:m=>NAMES[m%12],names:true,still:true});
  }
  const chordKey=m=>$("chordKeys").querySelector(`[data-midi="${m}"]`);
  function chordDown(midi,real){
    if(!real){ensureAudio();piano(midi,audio.currentTime+.01,.9)} // un vrai piano fait déjà son propre son
    const chord=chordNow(),key=chordKey(midi);
    if(!chord.notes.some(n=>n.midi===midi)){if(key){key.classList.add("wrong");setTimeout(()=>key.classList.remove("wrong"),450)}return}
    found.add(midi);if(key){key.classList.add("good");if(!key.querySelector("i"))key.innerHTML=`<span>${NAMES[midi%12]}</span>`}
    if(found.size<chord.notes.length)return;
    $("chordHint").textContent="C’est ça !";clearTimeout(chordTimer);stopChain();
    if(journey){
      if(!blind){$("chordHint").textContent="C’est ça ! Maintenant, de mémoire.";chordTimer=setTimeout(()=>{if($("chordDialog").open){blind=true;showChord(0,false)}},1300);return}
      learned()[chord.key]=1;save();const next=[...chordList.keys()].map(k=>(chordAt+1+k)%chordList.length).find(k=>!learned()[chordList[k].key]);
      $("chordHint").textContent=next===undefined?"Bravo, tu connais tous les accords ! Joue-les sur la musique.":`${chord.name} : appris !`;
      chordTimer=setTimeout(()=>{if(!$("chordDialog").open)return;blind=false;if(next!==undefined)chordAt=next;showChord(0,next!==undefined)},1500);return;
    }
    chordTimer=setTimeout(()=>{if($("chordDialog").open)showChord(chordList.length>1?1:0,false)},1100);
  }
  // Au vrai piano, l'accord compte quand toutes ses notes sont tenues ensemble.
  function chordUp(midi){if(found.size<chordNow().notes.length&&found.delete(midi))chordKey(midi)?.classList.remove("good")}
  function stopChain(){clearInterval(chain);chain=0;$("chordChain").textContent="Enchaîner";$("chordChain").setAttribute("aria-pressed","false")}
  $("chordPlay").onclick=()=>playChord(false);$("chordSplit").onclick=()=>playChord(true);
  $("chordNext").onclick=()=>{stopChain();if(journey)blind=false;showChord(1,true)};
  $("chordBlind").onclick=()=>{blind=!blind;showChord(0,false)};
  // Change d'accord toutes les 4 pulsations, au tempo de travail (jamais trop vite pour lire).
  $("chordChain").onclick=()=>{
    if(chain){stopChain();return}
    // Dans le parcours, les accords s'enchaînent dans l'ordre du morceau.
    let at=0;const order=journey&&sequence.length?sequence:[...chordList.keys()];if(journey)blind=false;if(journey)chordAt=order[0];else at=chordAt;
    showChord(0,true);chain=setInterval(()=>{at=(at+1)%order.length;chordAt=order[at];showChord(0,true)},Math.max(1800,4000*spbAt(pct)));$("chordChain").textContent="Arrêter";$("chordChain").setAttribute("aria-pressed","true");
  };
  $("chordDialog").addEventListener("close",()=>{stopChain();clearTimeout(chordTimer);silence()});
  $("chordsButton").onclick=openJourney;$("drawerChords").onclick=()=>{toggleDrawer(false);openJourney()};

  // ---------- Commandes ----------
  function setMode(value){
    if(value===settings.mode||!song)return;stop();resume=false;
    settings.mode=value;whole=null;gen=null;lastKind="";accuracy=null;pps=0;pct=startPct();
    paintMode();showStep(step);
    renderCoach();showNote(null);save();requestDraw();
  }
  function paintMode(){
    document.body.classList.toggle("whole",songMode());
    document.querySelectorAll("[data-mode]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.mode===settings.mode)));
  }
  document.querySelectorAll("[data-mode]").forEach(b=>b.onclick=()=>setMode(b.dataset.mode));paintMode();
  // Pris en compte tout de suite, sans couper la musique.
  document.querySelectorAll("[data-mix]").forEach(b=>b.onclick=()=>{
    const key=b.dataset.mix;if(key==="songMusic"&&!media?.audio){$("musicDialog").showModal();return}
    settings[key]=!settings[key];
    if(key==="songMusic"){settings.songBacking=!settings.songMusic;if(playing){if(settings.songMusic)armTune();else if(tuneState!=="off"){tune.pause();tuneState="off"}}} // l'un remplace l'autre
    save();renderCoach();
  });
  $("seekBar").oninput=e=>{if(!song)return;dragging={id:-1,speed:0,at:0};seek(e.target.value/1000*whole.length)};
  $("seekBar").onchange=()=>endDrag();

  function setView(value){
    settings.view=value;pps=0;document.body.classList.toggle("score-on",value==="score");$("viewButton").setAttribute("aria-pressed",String(scoreView()));
    canvas.setAttribute("aria-label",scoreView()?"Partition, quatre mesures à la fois":"Notes qui descendent vers la ligne de jeu");
  }
  $("viewButton").onclick=()=>{setView(scoreView()?"fall":"score");save();requestDraw()};setView(settings.view);
  const toggle=()=>playing?stop():start();
  $("play").onclick=toggle;$("nextStep").onclick=validate;
  $("slower").onclick=()=>setPct(pct-5);$("faster").onclick=()=>setPct(pct+5);
  $("chainMore").onclick=()=>goTo({hand:step.hand,from:step.from,to:Math.min(parts.length-1,step.to+1)},{keepPct:true});
  $("chainLess").onclick=()=>goTo({hand:step.hand,from:step.from,to:Math.max(step.from,step.to-1)},{keepPct:true});
  $("songButton").onclick=openLibrary;$("songSearch").oninput=renderSongs;
  $("heroTrain").onclick=()=>{setMode("train");$("songDialog").close()};$("heroPlay").onclick=()=>{setMode("song");$("songDialog").close()};$("heroClip").onclick=()=>{$("songDialog").close();enterClip()};
  $("musicAdd").onclick=()=>{$("settingsDialog").close();$("musicDialog").showModal()};for(const id of ["pickSong","pickStems"])$(id).onclick=()=>$(id==="pickSong"?"musicInput":"stemsInput").click();
  $("imageAdd").onclick=()=>$("imageInput").click();
  for(const id of ["musicInput","imageInput"])$(id).onchange=e=>{const file=e.target.files[0];e.target.value="";if(file){$("settingsDialog").close();$("musicDialog").close();(id==="musicInput"?attachMusic:attachCover)(file)}};
  $("musicRemove").onclick=async()=>{stop();await saveMedia({audio:null,stems:null,remote:undefined});song.bpm=song.midiBpm;loadTune();renderMedia();renderCoach();requestDraw()};
  document.querySelectorAll("[data-nudge]").forEach(b=>b.onclick=()=>saveMedia({offset:media.offset+Number(b.dataset.nudge)}));
  $("importButton").onclick=()=>$("midiInput").click();
  $("midiInput").onchange=e=>{const files=[...e.target.files];e.target.value="";if(files.length)importFiles(files)};
  document.querySelectorAll("dialog").forEach(d=>d.addEventListener("click",e=>{if(e.target===d||e.target.closest("[data-close]"))d.close()}));
  const form=$("settings");
  $("settingsButton").onclick=()=>{
    if(!song)return;const data=songData();
    for(const el of form.elements){if(!el.name)continue;const source=el.name in DEFAULTS?settings:data;if(el.type==="checkbox")el.checked=Boolean(source[el.name]);else el.value=source[el.name]}
    $("writtenRow").hidden=PIANO||!song.id.startsWith("midi-");$("settingsDialog").showModal();
  };
  form.elements.size.innerHTML=SIZES.map(([value,label])=>`<option value="${value}">${label}</option>`).join("");
  document.body.classList.toggle("piano",PIANO);if(PIANO)document.querySelectorAll("[data-mix=songBacking]").forEach(b=>b.textContent="Le reste");
  document.querySelectorAll("[data-instrument]").forEach(b=>{const on=(b.dataset.instrument==="piano")===PIANO;b.setAttribute("aria-pressed",String(on));b.onclick=()=>{if(!on&&song){save();location.href=`practice.html?instrument=${b.dataset.instrument}&track=${encodeURIComponent(song.id)}`}}});
  document.querySelectorAll("[data-hand]").forEach(b=>b.onclick=()=>{const at=pos;goTo({...step,hand:b.dataset.hand});if(songMode()&&!playing){pos=at;requestDraw()}});
  $("keyboardButton").onclick=connectKeyboard;
  // La partition avance vers la gauche, les notes tombent vers le bas : même calcul, autre axe.
  const dragAt=e=>scoreView()?-e.clientX:e.clientY;
  const endDrag=()=>{
    if(!dragging)return;const {speed,at}=dragging;dragging=null;
    let v=performance.now()-at<60?speed:0,last=performance.now(); // élan après un geste rapide
    const slide=t=>{const dt=Math.min(40,Math.max(1,t-last));last=t;v*=Math.exp(-dt/280);if(Math.abs(v)<.03||!song){glide=0;rest();return}const before=pos;seek(pos+v*dt/(pps*spbAt(pct)));glide=pos===before?0:requestAnimationFrame(slide);if(!glide)rest()};
    clearTimeout(restTimer);
    if(Math.abs(v)>.15)glide=requestAnimationFrame(slide);else rest();
  };
  canvas.addEventListener("pointermove",e=>{
    if(!dragging||e.pointerId!==dragging.id)return;if(dragging.row){seek(pageBeat(e,dragging.row).beat);return}const at=dragAt(e),dy=at-dragging.y,t=performance.now();
    if(!dragging.moved&&Math.abs(dy)<6)return;
    if(!dragging.moved){dragging.moved=true;dragging.y=at;return}
    dragging.speed=.6*dy/Math.max(1,t-dragging.at)+.4*dragging.speed;dragging.at=t;dragging.y=at;seek(pos+dy/(pps*spbAt(pct)));
  });
  canvas.addEventListener("pointerup",endDrag);canvas.addEventListener("pointercancel",endDrag);
  // Comme une page : vers le haut on découvre la suite, vers le bas on revient en arrière.
  $("stage").addEventListener("wheel",e=>{
    if(!song||e.ctrlKey)return;e.preventDefault();cancelAnimationFrame(glide);glide=0;
    const turn=scoreView()?-(Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY):e.deltaY,px=turn*(e.deltaMode===1?32:e.deltaMode===2?H:1);seek(pos-px*.6/(pps*spbAt(pct)));
  },{passive:false});
  const bar=$("scroll"),toBar=e=>{const r=bar.getBoundingClientRect();seek(whole.start+(r.bottom-e.clientY)/r.height*whole.length)};
  bar.addEventListener("pointerdown",e=>{if(!song)return;bar.setPointerCapture(e.pointerId);dragging={id:-1,speed:0,at:0};toBar(e)});
  bar.addEventListener("pointermove",e=>{if(bar.hasPointerCapture(e.pointerId))toBar(e)});
  for(const type of ["pointerup","pointercancel"])bar.addEventListener(type,endDrag);
  bar.addEventListener("keydown",e=>{const move={ArrowUp:1,ArrowRight:1,ArrowDown:-1,ArrowLeft:-1,PageUp:song?.beatsPerBar,PageDown:-song?.beatsPerBar}[e.key];if(move){e.preventDefault();e.stopPropagation();seek(pos+move)}});
  $("rewind").onclick=()=>{const was=playing;stop();gen=null;lastKind="";resume=false;pos=homeOf(segment);if(was)start();else requestDraw()};
  canvas.addEventListener("pointerdown",e=>{
    if(!song)return;cancelAnimationFrame(glide);glide=0;clearTimeout(restTimer);
    const zone=PIANO?H-Math.min(130,H*.27):H;
    if(e.clientY-canvas.getBoundingClientRect().top<zone){if(scoreView()){const spot=pageBeat(e);if(!spot)return;dragging={id:e.pointerId,row:spot.row,at:0,speed:0};canvas.setPointerCapture(e.pointerId);seek(spot.beat);return}dragging={id:e.pointerId,y:dragAt(e),at:performance.now(),speed:0,moved:false};canvas.setPointerCapture(e.pointerId);return}
    if(!PIANO||!keys)return;const r=canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top,top=H-Math.min(130,H*.27);if(y<top)return;
    const at=[...keys.map].filter(([,k])=>x>=k.x&&x<k.x+k.w&&(!k.black||y<top+(H-top)*.62)).sort((a,b)=>b[1].black-a[1].black)[0];if(at){ensureAudio();piano(at[0],audio.currentTime+.01,.8)}
  });
  form.onsubmit=e=>e.preventDefault();
  form.onchange=e=>{
    const el=e.target,value=el.type==="checkbox"?el.checked:el.value;
    if(el.name in DEFAULTS)settings[el.name]=value;else songData()[el.name]=value;if(el.name==="octave"&&value!=="0")songData().easy=false;
    if(el.name==="startPct"&&!songMode()){delete songData().pct;pct=startPct()}
    if(["metronome","backing","auto"].includes(el.name)){save();return} // pris en compte sans couper
    const was=playing;stop();
    if(["size","octave","alreadyWritten"].includes(el.name))rebuild(el.name!=="size");else{showStep(step,true);renderCoach()}
    save();if(was)start();else requestDraw();
  };
  document.addEventListener("keydown",e=>{
    if(document.querySelector("dialog[open]")||e.target.type==="range"&&e.key!==" "||e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.key==="Escape"&&!$("drawer").hidden){toggleDrawer(false);return}
    if(e.key==="Escape"&&clip){leaveClip();return}
    const bar=song?.beatsPerBar,actions={" ":toggle,ArrowRight:()=>songMode()?seek(pos+bar):validate(),ArrowLeft:()=>songMode()?seek(pos-bar):goTo(stepBefore(step)),ArrowUp:()=>setPct(pct+5),ArrowDown:()=>setPct(pct-5),PageUp:()=>seek(pos+song.beatsPerBar),PageDown:()=>seek(pos-song.beatsPerBar),Home:()=>$("rewind").click()};
    if(actions[e.key]&&song){e.preventDefault();if(!e.repeat||/^(Arrow(Up|Down)|Page)/.test(e.key))actions[e.key]()}
  });
  // Un bouton garde le focus après un clic : Espace doit quand même lancer/arrêter, pas recliquer.
  document.addEventListener("keyup",e=>{if(e.key===" "&&!document.querySelector("dialog[open]"))e.preventDefault()});
  addEventListener("dragover",e=>e.preventDefault());
  addEventListener("drop",e=>{e.preventDefault();importFiles([...e.dataTransfer.files])});
  document.addEventListener("visibilitychange",()=>{if(document.hidden){stop();stopChain()}});
  new ResizeObserver(resize).observe(canvas);

  (async()=>{
    const wanted=query.get("track")||(PIANO?store.lastPiano:store.last)||"happy-birthday";
    if(!await openSong(wanted)&&wanted!=="happy-birthday")await openSong("happy-birthday");
    if(query.has("library"))openLibrary();
  })();
})();
