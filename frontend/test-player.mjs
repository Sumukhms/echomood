// Standalone integration smoke test. Run with node test-player.mjs in frontend.
import { build } from "vite";
import { execFile } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const dir = await mkdtemp(join(tmpdir(), "echomood-test-"));
const bundle = await build({
  configFile:false, logLevel:"error", define:{"process.env.NODE_ENV": '"production"'},
  plugins:[{name:"fixture",resolveId(id){ if(id.endsWith("fixture.jsx")) return process.cwd().replaceAll("\\","/")+"/fixture.jsx"; },
    load(id){ if(id.endsWith("/fixture.jsx")) return `
      import React from "react";
      import {createRoot} from "react-dom/client";
      import axios from "axios";
      import {saveSession, readSession, clearSession} from "./src/api";
      import Admin, {SharingControl} from "./src/components/Admin";
      import {report} from "./src/usage";
      import Player from "./src/components/GlobalPlayer";
      import ListeningRoom from "./src/components/ListeningRoom";
      import {SongCatalog} from "./src/components/MusicDiscovery";
      const queue=Array.from({length:8}, (_,i)=>({track_name:"Track "+i, artist_name:"Band",
        file_url:"https://www.youtube.com/watch?v=abcdefghij"+i}));
      axios.get=async url=>({data:url.endsWith("/weekly") ?
        {total:7,previous:5,days:[{date:"2026-01-01",plays:7}],artists:[["Band",7]],moods:[["calm",7]]}
        : {tracks:queue,albums:[],total:8}});
      window.YT={Player:class {
        constructor(id,options){setTimeout(()=>{options.events.onError(); options.events.onError()},20)}
        destroy(){}
        pauseVideo(){}
        playVideo(){}
        setVolume(){}
      }};
      const root=createRoot(document.getElementById("app"));
      let n=0, moved=null;
      const show=guest=>root.render(<Player key={String(guest)} queue={queue} currentTrackIndex={n}
          moveUpcoming={(a,b)=>{moved=[a,b]}} isGuest={guest} repeatMode={0} playNext={()=>{n++;show(false)}}/>);
      const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
      async function test(){
        // A late response from A must never mutate B's page or replay a write as B.
        for (const code of [200,401]) {
          saveSession({username:"a",token:"first"});
          let calls=0;
          const request=axios.request({url:"http://localhost:5000/api/playlists",method:"post",
            adapter:async config=>{
              calls++;
              saveSession({username:"b",token:"second"});
              if(code===401)throw {config,response:{status:401}};
              return {config,status:200,data:"account A"};
            }}).then(()=>false,err=>axios.isCancel(err));
          if(!(await request)||calls!==1||readSession()?.username!=="b")throw Error("account switch");
          clearSession();
        }
        show(true);
        await wait(1500);
        if(n!==0 || !document.body.textContent.includes("Playback stopped")) throw Error("guest advanced");
        show(false);
        // Wait for the outcome instead of a fixed time (CI machines vary), then make
        // sure skipping really stops at five.
        const stopped=()=>n===5 && document.body.textContent.includes("Playback stopped");
        for(let t=0; t<12000 && !stopped(); t+=200) await wait(200);
        await wait(1500);
        if(!stopped()) throw Error("skip count "+n);
        document.querySelector('[aria-label="Open play queue"]').click();
        await wait(250);
        document.querySelector('[aria-label="Play next: Track 7"]').click();
        if(String(moved)!=="7,6")throw Error("play next");
        root.render(<ListeningRoom isLiked={()=>false}/>);
        await wait(300);
        Array.from(document.querySelectorAll("button")).find(b=>b.textContent==="History").click();
        await wait(400);
        if(!document.body.textContent.includes("7 plays")) throw Error("stats");
        root.render(<SongCatalog renderTrack={t=><i key={t.file_url}>{t.track_name}</i>}/>);
        await wait(400);
        const input=document.querySelector("input[type=search]");
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"tra");
        input.dispatchEvent(new Event("input",{bubbles:true}));
        await wait(800);
        if(!document.querySelector("datalist option")) throw Error("autocomplete");
        const events=[];
        axios.post=async (url,event)=>events.push(event);
        sessionStorage.setItem("echomood_session",JSON.stringify({username:"demo",token:"test"}));
        localStorage.setItem("echo_usage","on");
        report("visit");report("visit");report("start",{});report("start",{});
        if(events.length!==3 || !events[1].firstMs || events[2].firstMs) throw Error("first play");
        axios.get=async()=>({data:{daily:{"2026-12-01":5},active:5,previous:4,returned:2,starts:10,
          quality:{regional:90000,target:100000,total:104000,at:new Date(),languages:[["Tulu",200,50]]},
          timings:{songs:{seconds:1.5,samples:1,fast:1}},skips:1,failed:2,firstSeconds:3,samples:2,moods:[["happy",3]],languages:[["Tamil",4]],
          errors:[["player / video",2]],ratings:{better:3},size:50000,growth:1,removed:3,searches:5,reads:90}});
        root.render(<><Admin/><SharingControl/></>);
        await wait(600);
        const text=document.body.textContent;
        if(!text.includes("Tulu") || !text.includes("First songs") || !text.includes("50%") || !text.includes("Tamil") || !text.includes("player / video")) throw Error("dashboard");
        document.querySelector("input[type=checkbox]").click();
        report("browser");
        if(events.length!==3) throw Error("opt out");
        document.title="PASS";
      }
      test().catch(e=>document.title="FAIL "+e.message);
    `; }}],
  build:{write:false,lib:{entry:"fixture.jsx",formats:["iife"],name:"testApp"}}
});
const html=join(dir,"index.html");
await writeFile(join(dir,"test.js"),bundle[0].output[0].code);
await writeFile(html,'<title>pending</title><div id="app"></div><script>window.onerror=m=>document.title=m</script><script src="test.js"></script>');
const {stdout}=await promisify(execFile)(process.env.CHROME_BIN || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  ["--headless","--no-first-run","--disable-background-networking","--user-data-dir="+join(dir,"profile"),
   "--virtual-time-budget=30000","--dump-dom",pathToFileURL(html).href],{timeout:50000,windowsHide:true});
const result=stdout.match(/<title>(.*?)<\/title>/)?.[1];
console.log(result);
if(result!=="PASS") process.exitCode=1;
