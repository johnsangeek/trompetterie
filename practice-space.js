"use strict";

// Mon espace : les morceaux importés, rangés sur le serveur derrière un mot de passe,
// pour les retrouver sur chaque appareil.
//   /perso/songs/<id>.json : une fiche par morceau (MIDI, titre, calage, liste des fichiers)
//   /perso/files/<sha256>  : pochettes, musiques et pistes ; un même fichier n'est rangé qu'une fois
// La fiche part en dernier : si elle existe, tous ses fichiers sont déjà là.
(function(root){
  const KEY="trompetterie:space:v1",BASE="/perso/",USER="moi",IDS=/^[a-z0-9]+(-[a-z0-9]+)*$/;
  // Un MIDI importé voyage avec ses notes ; un morceau du site, seulement avec la musique qu'on lui a ajoutée.
  const imported=id=>id.startsWith("midi-");

  function create({Library,Media,store=root.localStorage,fetcher=(...a)=>root.fetch(...a),onStatus=()=>{},onChange=()=>{}}){
    const load=()=>{try{return JSON.parse(store.getItem(KEY))||{}}catch{return{}}};
    let state={songs:{},...load()},timer=0,busy=null,again=false;
    const keep=()=>{try{store.setItem(KEY,JSON.stringify(state))}catch{/* plus de place : on refera la synchro */}};
    const connected=()=>Boolean(state.key);

    async function ask(path,options={},key=state.key){
      const answer=await fetcher(BASE+path,{cache:"no-store",credentials:"omit",...options,headers:{Authorization:`Basic ${key}`,...options.headers}});
      if(answer.status===401)throw Object.assign(new Error("Mot de passe refusé."),{refused:true});
      return answer;
    }
    const must=async(path,options)=>{const answer=await ask(path,options);if(!answer.ok)throw new Error(answer.status===413||answer.status===507?"Fichier trop gros pour ton espace.":"Ton espace ne répond pas.");return answer};

    async function connect(password){
      const bytes=new TextEncoder().encode(`${USER}:${password}`),key=root.btoa(String.fromCharCode(...bytes)),answer=await ask("songs/",{},key);
      if(!answer.ok||!/json/.test(answer.headers.get("content-type")||""))throw new Error("Pas d’espace ici. Ouvre trompetterie.lol pour t’y connecter.");
      state={key,songs:{}};keep();
    }
    function disconnect(){state={songs:{}};store.removeItem(KEY);clearTimeout(timer);onStatus("")}

    // ---------- Fichiers ----------
    async function send(blob){
      const data=await blob.arrayBuffer(),hash=[...new Uint8Array(await root.crypto.subtle.digest("SHA-256",data))].map(b=>b.toString(16).padStart(2,"0")).join("");
      const there=await ask(`files/${hash}`,{method:"HEAD"});if(!there.ok||Number(there.headers.get("content-length"))!==blob.size)await must(`files/${hash}`,{method:"PUT",body:data});
      return{hash,size:blob.size,type:blob.type};
    }
    async function receive(ref){
      const data=await(await must(`files/${ref.hash}`)).arrayBuffer();if(data.byteLength!==ref.size)throw new Error("Téléchargement incomplet.");return new Blob([data],{type:ref.type});
    }

    // ---------- Un morceau ----------
    async function push(id){
      const item=imported(id)?Library.get(id):{name:id,data:null};if(!item)return;const rev=state.songs[id]?.edited||Date.now(),m=await Media.get(id)||{},later=m.remote||{};
      const sheet={v:1,id,name:item.name,data:item.data,rev,title:m.title||"",artist:m.artist||"",offset:m.offset||0,bpm:m.bpm||null,sure:Boolean(m.sure)};
      sheet.cover=m.cover?await send(m.cover):null;sheet.audio=m.audio?await send(m.audio):later.audio||null;
      if(m.stems){sheet.stems=[];for(const s of m.stems)sheet.stems.push({key:s.key,label:s.label,...await send(s.blob)})}else sheet.stems=later.stems||null;
      await must(`songs/${id}.json`,{method:"PUT",body:JSON.stringify(sheet)});
      const now=state.songs[id]||{};state.songs[id]={rev,...(now.edited&&now.edited!==rev&&{edited:now.edited})};keep(); // modifié pendant l'envoi : il repartira
    }
    // Reçoit une fiche. Les fichiers lourds déjà ici sont gardés, les autres viendront à l'ouverture du morceau.
    async function take(sheet){
      const old=await Media.get(sheet.id)||{},audio=sheet.audio&&old.audio?.size===sheet.audio.size?old.audio:null;
      const stems=sheet.stems&&old.stems?.length===sheet.stems.length&&sheet.stems.every((s,k)=>old.stems[k].key===s.key&&old.stems[k].blob.size===s.size)?old.stems:null,remote={};
      if(sheet.audio&&!audio)remote.audio=sheet.audio;if(sheet.stems&&!stems)remote.stems=sheet.stems;
      const cover=!sheet.cover?null:old.cover?.size===sheet.cover.size?old.cover:await receive(sheet.cover);
      await Media.put(sheet.id,{title:sheet.title,artist:sheet.artist,offset:sheet.offset,...(sheet.bpm&&{bpm:sheet.bpm}),sure:sheet.sure,cover,audio,stems,...(audio&&old.lyrics!==undefined&&{lyrics:old.lyrics}),...(Object.keys(remote).length&&{remote})});
      if(imported(sheet.id)&&!Library.keep({id:sheet.id,name:sheet.name,data:sheet.data}))throw new Error("Plus de place dans ce navigateur.");
      state.songs[sheet.id]={rev:sheet.rev};keep();
    }

    // ---------- Synchronisation ----------
    const sheets=async()=>{
      const names=(await(await must("songs/")).json()).map(f=>f.name.replace(/\.json$/,"")).filter(n=>IDS.test(n));
      return Promise.all(names.map(async n=>(await must(`songs/${n}.json`)).json())).then(list=>list.filter(s=>IDS.test(s.id)));
    };
    async function round(){
      const list=await sheets(),there=new Map(list.map(s=>[s.id,s])),changed=[],send=[],local=new Map((await Media.all()).filter(([id])=>!imported(id)&&IDS.test(id))),count=new Set();
      for(const s of list){
        const here=imported(s.id)?Library.get(s.id):local.get(s.id),mine=state.songs[s.id];
        if(s.deleted){if(!imported(s.id))continue;if(here&&mine&&!mine.edited&&mine.rev<s.rev){Library.remove(s.id);await Media.remove(s.id);delete state.songs[s.id];keep();changed.push(s.id)}else if(here&&(!mine||mine.edited))send.push(s.id);continue}
        count.add(s.id);if(here&&mine?.edited&&(imported(s.id)||mine.rev||here.audio)){send.push(s.id);continue}
        if(here&&!mine&&!s.audio&&(await Media.get(s.id))?.audio){send.push(s.id);continue} // cet appareil en sait plus
        if(!here||!mine||s.rev>mine.rev){onStatus("Je récupère tes morceaux…");await take(s);changed.push(s.id)}
      }
      for(const id of [...Library.all().map(x=>x.id),...[...local].filter(([,m])=>m.audio).map(([id])=>id)]){count.add(id);if(!there.has(id))send.push(id)}
      for(let k=0;k<send.length;k++){onStatus(`J’envoie tes morceaux… ${k+1} sur ${send.length}`);await push(send[k])}
      if(changed.length)await onChange(changed);
      onStatus(`${count.size} morceau${count.size>1?"x":""} dans ton espace, tout est à jour.`);
    }
    function sync(){
      if(!connected())return Promise.resolve();if(busy){again=true;return busy}
      return busy=(async()=>{try{do{again=false;await round()}while(again)}catch(error){if(error.refused){disconnect();onStatus("Ton mot de passe a changé. Connecte-toi à nouveau.")}else onStatus(`${error.name==="Error"?error.message:"Pas de connexion."} Je réessaierai.`);throw error}finally{busy=null}})();
    }
    const soon=()=>{clearTimeout(timer);timer=setTimeout(()=>sync().catch(()=>{}),1500)};
    function edited(id){if(!connected()||!IDS.test(id))return;state.songs[id]={...state.songs[id],edited:Date.now()};keep();soon()}

    // Retiré ici, donc retiré partout ; les fichiers qui ne servent plus à rien sont effacés du serveur.
    async function remove(id){
      if(!connected()||!IDS.test(id))return;delete state.songs[id];keep();
      const list=await sheets(),gone=list.find(s=>s.id===id);if(!gone)return;await must(`songs/${id}.json`,{method:"PUT",body:JSON.stringify({v:1,id,deleted:true,rev:Date.now()})});
      const refs=s=>[s.cover,s.audio,...(s.stems||[])].filter(Boolean).map(r=>r.hash),used=new Set(list.filter(s=>s.id!==id&&!s.deleted).flatMap(refs));
      for(const hash of new Set(refs(gone)))if(!used.has(hash))await ask(`files/${hash}`,{method:"DELETE"});
    }

    // À l'ouverture : la musique d'abord, puis les pistes. `got` est appelé à chaque arrivée.
    async function bring(id,got){
      const wanted=(await Media.get(id))?.remote;if(!wanted||!connected())return;
      const same=(await Media.all()).filter(([other])=>other!==id).map(([,m])=>m),save=async part=>{
        const m=await Media.get(id);if(!m)return;const remote={...m.remote};for(const k of Object.keys(part))delete remote[k];const next={...m,...part};if(Object.keys(remote).length)next.remote=remote;else delete next.remote;await Media.put(id,next);got(part,next.remote);
      };
      if(wanted.audio)await save({audio:same.find(m=>m.audio?.size===wanted.audio.size)?.audio||await receive(wanted.audio)});
      if(wanted.stems){
        const mine=(await Media.get(id))?.audio,twin=same.find(m=>mine&&m.audio?.size===mine.size&&m.stems?.length===wanted.stems.length&&wanted.stems.every((s,k)=>m.stems[k].key===s.key&&m.stems[k].blob.size===s.size)),stems=twin?.stems||[];
        if(!twin)for(const s of wanted.stems)stems.push({key:s.key,label:s.label,blob:await receive(s)});
        await save({stems});
      }
    }
    return{connected,connect,disconnect,sync,edited,remove,bring};
  }

  if(typeof module!=="undefined"&&module.exports)module.exports={create};else root.PracticeSpace={create};
})(typeof globalThis!=="undefined"?globalThis:window);
