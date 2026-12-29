import {combine} from "./xb-dash.mjs";

const router = (op,fields) => chrome.runtime.sendMessage({xbTarget:"router",op,...fields});
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
const jobs = new Map(), manifests = new Map();
let lastUse = Date.now(), busy = 0;
const running = job => !!job?.controller;
setInterval(() => {
    if (!busy && ![...jobs.values()].some(running) && Date.now()-lastUse>120000) window.close();
},30000);

async function read(url,limit) {
    const response = await fetch(url,{signal:AbortSignal.timeout(16000),referrerPolicy:"no-referrer"});
    if (!response.ok) throw Error("HTTP "+response.status);
    const reader = response.body.getReader(), chunks = [];
    let size = 0;
    while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size>limit) { await reader.cancel(); throw Error("Dữ liệu quá lớn"); }
        chunks.push(value);
    }
    return new Blob(chunks);
}

async function inspect(url) {
    const base = new URL(url);
    if (!/^https?:$/.test(base.protocol)) throw Error("Địa chỉ không hợp lệ");
    const text = await (await read(url,4194304)).text();
    const doc = new DOMParser().parseFromString(text,"application/xml");
    if (doc.documentElement.localName!=="MPD") throw Error("Danh sách video không hợp lệ");
    if (doc.getElementsByTagNameNS("*","ContentProtection").length) throw Error("Video được bảo vệ");
    if (doc.documentElement.getAttribute("type")==="dynamic") throw Error("Chưa hỗ trợ phát trực tiếp");
    const mpd = mpdParser.parse(text,{manifestUri:url});
    function usable(track) {
        const parts = track.segments, init = parts?.[0]?.map;
        return !!init?.resolvedUri && !init.byterange && !track.contentProtection &&
            new URL(init.resolvedUri).origin===base.origin &&
            parts.every(s=>s.map?.resolvedUri===init.resolvedUri && !s.key && !s.byterange &&
                new URL(s.resolvedUri).origin===base.origin);
    }
    const videos = mpd.playlists.filter(usable).sort((a,b)=>
        (b.attributes.RESOLUTION?.height||0)-(a.attributes.RESOLUTION?.height||0) ||
        b.attributes.BANDWIDTH-a.attributes.BANDWIDTH);
    const groups = Object.values(mpd.mediaGroups?.AUDIO?.audio||{});
    const audio = groups.sort((a,b)=>Number(!!b.default)-Number(!!a.default))
        .flatMap(g=>g.playlists||[]).find(usable);
    if (!videos.length || !audio) throw Error("Cần hai luồng MP4 hình và tiếng");
    const qualities = videos.map(({attributes:a},index)=>({
        index,height:a.RESOLUTION?.height||0,width:a.RESOLUTION?.width||0,
        kbps:Math.round(a.BANDWIDTH/1000)||0
    }));
    const duration = mpd.duration || videos[0].segments.reduce((s,p)=>s+p.duration,0);
    return {videos,audio,duration,qualities};
}

function manifest(url) {
    let entry = manifests.get(url);
    if (!entry || (!running(jobs.get(url)) && Date.now()-entry.time>90000)) {
        entry = {time:Date.now(),result:inspect(url)};
        manifests.set(url,entry);
        entry.result.catch(()=>{if(manifests.get(url)===entry) manifests.delete(url);});
        if (manifests.size>10) manifests.delete([...manifests.keys()].find(key=>!running(jobs.get(key))));
    }
    return entry.result;
}

async function thumbnail(track) {
    const s = track.segments[0];
    const blobs = await Promise.all([s.map,s].map(p=>read(p.resolvedUri,8388608)));
    const video = document.createElement("video");
    video.muted=true;
    const src = URL.createObjectURL(new Blob(blobs,{type:"video/mp4"}));
    let timeout;
    try {
        await new Promise((resolve,reject)=>{
            timeout=setTimeout(reject,6500);
            video.onerror=reject;
            video.onloadeddata=()=>{
                const start=video.buffered.length?video.buffered.start(0):0;
                const end=video.buffered.length?video.buffered.end(0):video.duration;
                if (end-start>0.15) {
                    video.onseeked=resolve;
                    video.currentTime=start+Math.min(1,(end-start)/2);
                } else resolve();
            };
            video.src=src;
        });
        const canvas=document.createElement("canvas");
        canvas.width=320;
        canvas.height=Math.max(1,Math.min(480,Math.round(320*video.videoHeight/video.videoWidth)));
        canvas.getContext("2d").drawImage(video,0,0,canvas.width,canvas.height);
        return canvas.toDataURL("image/jpeg",0.82);
    } finally {
        clearTimeout(timeout);
        video.removeAttribute("src");
        video.load();
        URL.revokeObjectURL(src);
    }
}

function status(job) {
    return job ? {active:running(job),label:job.label,index:job.index,percent:job.percent} : {};
}

async function download(msg,job) {
    const {signal}=job.controller;
    let blob,rule;
    try {
        rule=await router("player",{url:msg.url,...msg.player});
        const {videos,audio}=await manifest(msg.url);
        const video=videos[job.index];
        const bytes=await combine(video,audio,signal,(done,total)=>{
            job.percent=Math.floor(done/total*100);
            job.label=done===total?"Đang ghép MP4…":"Đang tải "+job.percent+"%";
        });
        signal.throwIfAborted();
        job.label="Đang lưu MP4…";
        const title=msg.title.replace(/[\\/:*?"<>|\x00-\x1f]/g," ").replace(/\s+/g," ").trim()
            .replace(/^[. ]+|[. ]+$/g,"").slice(0,95) || "XB Video";
        const h=video.attributes.RESOLUTION?.height;
        const filename=title+(h?" - "+h+"p":" - XB Video")+".mp4";
        blob=URL.createObjectURL(new Blob([bytes],{type:"video/mp4"}));
        const save=await router("save",{blob,filename});
        if (!save?.id) throw Error("Không lưu được MP4");
        for (;;) {
            if(signal.aborted) await router("cancelSave",{id:save.id});
            signal.throwIfAborted();
            const result=await router("saved",{id:save.id});
            if (result.state==="complete") break;
            if (result.state!=="in_progress") throw Error("Tệp chưa được lưu");
            await sleep(700);
        }
        job.label="Đã lưu MP4";
    } catch(e) {
        job.label=signal.aborted?"Đã hủy":friendly(e);
        job.percent=0;
    } finally {
        if (rule?.ruleId) await router("player",rule).catch(()=>{});
        if(blob) URL.revokeObjectURL(blob);
        job.controller=null;
        lastUse=Date.now();
    }
}
function friendly(e) {
    if (/HTTP 40[13]/.test(e.message)) return "Truy cập bị từ chối. Mở lại bài.";
    if (/512 MB/.test(e.message)) return "Quá 512 MB. Chọn mức thấp hơn.";
    if (/^(Video |Cần |Chưa |HTTP |Tệp |Không lưu)/.test(e.message)) return e.message.slice(0,70);
    return "Không đọc được video. Thử lại.";
}
async function handle(msg) {
    const {url,op}=msg, job=jobs.get(url);
    if (op==="status") return status(job);
    if (op==="stop") {job?.controller?.abort();return status(job);}
    if (op==="start") {
        if (running(job)) return status(job);
        if ([...jobs.values()].some(running)) return {error:"Đợi video đang tải hoàn tất."};
        const next={controller:new AbortController(),index:msg.index,percent:0,label:"Đang chuẩn bị…"};
        if (jobs.size>=20) jobs.delete(jobs.keys().next().value);
        jobs.set(url,next);
        void download(msg,next);
        return status(next);
    }
    const rule=await router("player",{url,...msg.player});
    try { return await describe(msg); }
    finally { if(rule?.ruleId) await router("player",rule); }
}
async function describe({url,op}) {
    const info=await manifest(url);
    if(op==="preview") {
        info.preview ??= thumbnail(info.videos.at(-1)).catch(()=>"");
        return {image:await info.preview};
    }
    if(op==="inspect") {
        const {duration,qualities,videos,audio}=info;
        // Match only actual members of a parsed playlist, including its init chunks.
        const members=new Set();
        for(const track of [...videos,audio]){
            members.add(track.segments[0].map.resolvedUri);
            for(const s of track.segments) members.add(s.resolvedUri);
        }
        return {duration,qualities,members:[...members],...status(jobs.get(url))};
    }
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
    if (msg?.xbTarget!=="jobs" || sender.id!==chrome.runtime.id ||
        sender.url!==chrome.runtime.getURL("js/background.js")) return;
    busy++;
    handle(msg).then(reply,e=>reply({error:friendly(e)})).finally(()=>{busy--;lastUse=Date.now();});
    return true;
});
