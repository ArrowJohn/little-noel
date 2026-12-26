'use strict';
const $ = id => document.getElementById(id);
const track = $('song');
const toggle = $('music');
let opened = false;
let startPending = true;
let retryMusic;
let timer;

// Positions follow the seven bulbs already painted on the invitation.
function lightCard() {
  const colors = ['#ffe386','#ff9375','#a5f7b8'];
  const dots = [[238,37],[338,58],[446,76],[548,78],[640,69],[749,53],[828,33]];
  const strand = document.querySelector('.lights');
  dots.forEach(([x,y],i) => {
    const lamp = document.createElement('i');
    lamp.style.cssText = 'left:'+x/10.24+'%;top:'+y/15.36+'%;--tint:'+colors[i%3]+';animation-delay:'+(-i*.66)+'s';
    strand.append(lamp);
  });
  const sky = document.querySelector('.sky');
  for(let i=1;i<=110;i++) {
    const star = document.createElement('i');
    if (i%7===0) star.className = 'star';
    star.style.cssText='left:'+(i*37.13%100)+'%;top:'+(i*i*6.23%100)+'%;animation-delay:-'+i%4+'s;opacity:'+(i%6+1)*.11;
    sky.append(star);
  }
}
function notify(message) {
  clearTimeout(timer);
  $('notice').textContent=message;
  timer=setTimeout(() => $('notice').textContent='',3000);
}

// Use the fragment as a key. Neither the plain address nor the key is in the public files.
async function readInvitation() {
  const hex = location.hash.slice(1).split(/[?&]/,1)[0];
  if (!/^[0-9a-f]{32}$/i.test(hex)) return null;
  try {
    const bytes = new Uint8Array(hex.match(/../g).map(pair=>parseInt(pair,16)));
    const key = await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['decrypt']);
    const sealed = Uint8Array.from(atob(track.dataset.letter),c=>c.charCodeAt(0));
    const message = await crypto.subtle.decrypt({name:'AES-GCM',iv:sealed.slice(0,12)},key,sealed.slice(12));
    const details=JSON.parse(new TextDecoder().decode(message));
    prepareMusic(details[4],key);
    return details;
  } catch { return null; }
}
// Decrypt one authenticated block at a time, so the first seconds can play
// before the whole song arrives. The download never contains the invitation key.
async function* musicBlocks(response,key) {
  const reader=response.body.getReader();
  const blockSize=32768+12+16; // ciphertext plus the nonce and authentication tag
  let rest=new Uint8Array(0), index=0;
  while(true) {
    const {value,done}=await reader.read();
    if(value) {
      const joined=new Uint8Array(rest.length+value.length);
      joined.set(rest);
      joined.set(value,rest.length);
      rest=joined;
    }
    while(rest.length>=blockSize || (done && rest.length)) {
      const block=rest.subarray(0,blockSize);
      rest=rest.subarray(block.length);
      const additionalData=new TextEncoder().encode(String(index++));
      yield await crypto.subtle.decrypt({name:'AES-GCM',iv:block.slice(0,12),additionalData},key,block.subarray(12));
    }
    if(done) return;
  }
}

// Safari offers ManagedMediaSource on recent iPhones. Older players can
// still use the decrypted recording as a normal, local audio file.
async function prepareMusic(file,key) {
  retryMusic=null;
  const type='audio/mp4; codecs="mp4a.40.2"';
  const Source=window.MediaSource || window.ManagedMediaSource;
  try {
    const download=fetch(file);
    let buffer, stream;
    if(Source?.isTypeSupported(type)) {
      stream=new Source();
      track.disableRemotePlayback=true;
      const ready=new Promise(resolve=>stream.addEventListener('sourceopen',resolve,{once:true}));
      track.src=URL.createObjectURL(stream);
      toggle.hidden=false;
      tryStart();
      await ready;
      buffer=stream.addSourceBuffer(type);
      stream.duration=209.786;
    }
    const response=await download;
    if(!response.ok) throw Error('Music unavailable');
    const chunks=[];
    for await (const bytes of musicBlocks(response,key)) {
      if(!buffer) chunks.push(bytes);
      else await new Promise((resolve,reject)=>{
        // SourceBuffer only accepts a new append after the previous update.
        buffer.onupdateend=resolve;
        buffer.onerror=reject;
        buffer.appendBuffer(bytes);
      });
    }
    if(stream) stream.endOfStream();
    else {
      track.src=URL.createObjectURL(new Blob(chunks,{type:'audio/mp4'}));
      tryStart();
    }
  } catch {
    retryMusic=()=>{ startPending=true; prepareMusic(file,key); };
    notify('音乐加载失败，点右上角重试');
  }
  toggle.hidden=false;
}
const invitation = readInvitation();
invitation.then(()=>{ $('open').disabled=false; });

function showPlace(details) {
  if(!details) {
    $('greeting').hidden = false;
    return;
  }
  const [place,unit,street,id] = details;
  $('venue').textContent=place+' · '+unit;
  $('street').textContent=street;
  $('location').href='https://maps.apple.com/place?place-id='+encodeURIComponent(id);
  $('location').hidden=false;
  $('copy').hidden=false;
}

// Report actual playback, including interruptions by the mobile browser.
function showPlayback() {
  const playing=!track.paused && !track.ended;
  toggle.setAttribute('aria-pressed',String(playing));
  toggle.title=playing?'暂停音乐':'播放音乐';
  toggle.setAttribute('aria-label', toggle.title);
}
// Only retry a blocked first play. A manual pause must survive subsequent taps.
function tryStart(event) {
  if(startPending && track.src && track.paused && !toggle.contains(event?.target || null)) playSong(true);
}
function playSong(automatic=false) {
  if(track.error) track.load();
  const result = track.play();
  if(result) result.catch(error=>{
    showPlayback();
    if(error.name==='AbortError') return;
    if(automatic && error.name==='NotAllowedError') {
      if(startPending) notify('轻点页面即可播放音乐');
    } else notify('请点右上角的音符播放音乐');
  });
}
track.addEventListener('playing',()=>{
  startPending=false;
  if($('notice').textContent==='轻点页面即可播放音乐') notify('');
});
document.addEventListener('WeixinJSBridgeReady',tryStart,{once:true});
document.addEventListener('touchend',tryStart,{passive:true});
document.addEventListener('click',tryStart);
['play','playing','pause','ended','error'].forEach(event=>track.addEventListener(event,showPlayback));
toggle.addEventListener('click',()=>{
  if(retryMusic) { retryMusic(); return; }
  if(!track.src) return;
  startPending=false;
  if(track.paused) playSong(); else track.pause();
});

// Keep play() synchronous with the tap so mobile browsers recognise the gesture.
$('open').addEventListener('click',()=>{
  if(opened) return;
  opened=true;
  tryStart();
  $('open').setAttribute('aria-expanded','true');
  document.querySelector('main').classList.add('opened');
  $('reveal').hidden=false;
  invitation.then(showPlace);
  setTimeout(()=>{document.querySelector('.envelope').hidden=true;},850);
});
$('copy').addEventListener('click',async ()=>{
  const link=location.origin+location.pathname+location.hash.split(/[?&]/,1)[0];
  const message=document.title+'\n'+link;
  try {
    await navigator.clipboard.writeText(message);
    notify('已复制标题和邀请链接');
  } catch {
    // A single-line prompt would lose the line break when clipboard access is blocked.
    $('message').value=message;
    $('manual').showModal();
    $('message').select();
  }
});
window.addEventListener('hashchange',()=>location.reload());
lightCard();
