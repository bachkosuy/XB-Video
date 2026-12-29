// SAPP navigation uses the rendered course outline, never a private API.
export function readPage(command, arg) {
  if(location.origin!=="https://lms-pro.sapp.edu.vn")return null;
  const clean=e=>(e?.textContent||"").replace(/\s+/g," ").trim();
  const visible=e=>e && e.getClientRects().length && getComputedStyle(e).visibility!=="hidden";
  const list=(s,root=document)=>[...root.querySelectorAll(s)].filter(visible);
  const crumb=[...document.querySelectorAll("nav li")].map(e=>clean(e).replace(/\s*\/$/,"").trim());
  const leaves=[...document.querySelectorAll("div,span,h1,h2,h3,h4,p")].filter(e=>!e.children.length && e.textContent.trim());
  const chapters=leaves.filter(e=>/^Chapter\s+\d+\s*[:.\-]/i.test(clean(e)));
  const side=chapters.filter(visible);
  const part=list("h2").filter(e=>/^Part\s+[A-Z0-9]+\s*[:.\-]/i.test(clean(e)));
  const head=chapters.filter(e=>!visible(e)).map(clean).find(s=>side.some(e=>clean(e)===s)) ||
    clean(side.find(e=>e.classList.contains("_RLHu9")));
  const activities=[];
  let unit="";
  for(const e of leaves){
    if(!visible(e))continue;
    const text=clean(e);
    if(/^Unit\s+\d+/i.test(text))unit=text;
    if(!unit||!/^Activity\s+\d+/i.test(text))continue;
    let box=e,icon;
    for(let k=0;k<6 && box;k++,box=box.parentElement){
      icon=box.querySelector('svg[width="20"] path');
      if(icon)break;
    }
    const path=icon?.getAttribute("d")||"";
    if(!/^M9\.95349 1\.041/.test(path))continue;
    activities.push({unit,text,e});
  }
  const tab=list('[role="tab"]').filter(e=>e.closest('[role="tablist"]'));
  const panel=list('[role="tabpanel"]')[0]||document;
  const radios=[...panel.querySelectorAll('input[type=radio]')].filter(e=>visible(e.parentElement)&&/^Video\s*\d+/i.test(clean(e.parentElement.parentElement)));
  const video=list('video',panel)[0];
  const radio=radios.findIndex(e=>e.checked);
  const captions=list("p",panel).map(clean).filter(s=>/^Video\s*\d+\s*:/i.test(s));
  const caption=radios.length>1
    ? captions.find(s=>Number(s.match(/\d+/)[0])===radio+1)
    : captions[0];
  let target;
  if(command==="part")target=part.find(e=>clean(e)===arg);
  if(command==="chapter")target=side.find(e=>clean(e)===arg);
  if(command==="activity")target=activities.find(a=>a.unit===arg.unit&&a.text===arg.text)?.e;
  if(command==="tab")target=tab[arg];
  if(command==="radio")target=radios[arg];
  if(command!=="read"){
    if(!target||target.closest('[aria-disabled=true], [disabled]'))return false;
    target.click();return true;
  }
  return {path:location.pathname,chapterId:new URL(location.href).searchParams.get("chapter"),
    course:crumb.find(s=>s && !/^My Course$|^Part |^Activity /i.test(s))||"",
    parts:part.map(clean),chapter:head,chapters:[...new Set(side.map(clean))],
    units:leaves.filter(e=>visible(e)&&/^Unit\s+\d+/i.test(clean(e))).length,
    activities:activities.map(({text,unit})=>({unit,text})),part:crumb.find(s=>/^Part /i.test(s)),
    tabs:tab.map(clean),tab:tab.findIndex(t=>t.getAttribute("aria-selected")==="true"),
    radios:radios.map(e=>clean(e.parentElement.parentElement)),radio,
    video:!!video,seconds:Number.isFinite(video?.duration)?video.duration:0,
    caption:caption?.split("|")[0].trim()||""};
}

export const site="https://lms-pro.sapp.edu.vn";
export const wait=ms=>new Promise(r=>setTimeout(r,ms));
export async function page(id,cmd="read",arg=null){
  const [frame]=await chrome.scripting.executeScript({target:{tabId:id},func:readPage,args:[cmd,arg]});
  return frame?.result;
}
export async function until(id,test,signal,reason,max=22000){
  const deadline=Date.now()+max;
  while(Date.now()<deadline){
    signal.throwIfAborted();
    let p;
    try{p=await page(id);}catch{}
    if(p && test(p))return p;
    await wait(450);
  }
  throw Error(reason);
}
export async function click(id,cmd,arg){
  if(!await page(id,cmd,arg))throw Error("Không tìm thấy mục "+cmd+" trên SAPP.");
}

export async function outline(id,course,signal,note,commit,only){
  const home=site+"/courses/my-course/"+course;
  const go=async url=>{
    signal.throwIfAborted();
    await chrome.tabs.update(id,{url});
    await wait(400);
  };
  await go(home);
  const first=await until(id,p=>p.path===new URL(home).pathname&&p.parts.length,signal,"Không thấy các Part. Kiểm tra đăng nhập SAPP.");
  const errors=[];
  for(const part of first.parts){
    if(only && part!==only.part)continue;
    try{
      note("Đang quét "+part);
      if(part!==first.parts[0]){
        await go(home);
        await until(id,p=>p.parts.includes(part),signal,"Không mở được danh mục");
      }
      await click(id,"part",part);
      let current=await until(id,p=>p.path.includes("/section/") && p.chapters.length && p.chapterId && p.chapter,signal,"Không thấy danh sách chương");
      for(const chapter of current.chapters){
        if(only && chapter!==only.chapter)continue;
        signal.throwIfAborted();
        note(part+"  /  "+chapter);
        try{
          const old=await page(id);
          if(old.chapter!==chapter)await click(id,"chapter",chapter);
          const found=await until(id,p=>p.chapter===chapter && p.chapterId && (old.chapter===chapter||p.chapterId!==old.chapterId),signal,"Không chuyển được chương");
          await wait(1100);
          let fingerprint="",stable=0;
          current=await until(id,p=>{
            if(p.chapter!==chapter || p.chapterId!==found.chapterId || p.path!==found.path || !p.units)return false;
            const token=JSON.stringify(p.activities);
            if(old.chapter!==chapter && token===JSON.stringify(old.activities) && old.activities.length)return false;
            stable=token===fingerprint?stable+1:0;
            fingerprint=token;
            return stable>=(p.activities.length?2:7);
          },signal,"Chương chưa tải xong");
          const link=site+current.path+"?chapter="+encodeURIComponent(current.chapterId);
          await commit({part,chapter,link,activities:current.activities});
        }catch(e){signal.throwIfAborted();errors.push(chapter+" — "+e.message);}
      }
    }catch(e){signal.throwIfAborted();errors.push(part+" — "+e.message);}
  }
  return errors;
}

// Only observe completed MPD requests in our own temporary course tab.
export function listen(id){
  const hits=[];
  const received=d=>{
    if(d.tabId===id && d.statusCode>=200 && d.statusCode<300 && /\.mpd(?:$|[?#])/i.test(d.url))
      hits.push({url:d.url,time:d.timeStamp});
  };
  chrome.webRequest.onCompleted.addListener(received,{urls:["https://*/*"],tabId:id});
  return {hits,close:()=>chrome.webRequest.onCompleted.removeListener(received)};
}
export async function openLesson(id,item,signal){
  const url=new URL(item.link);
  if(url.origin!==site||!/^\/courses\/[\w-]+\/section\/[\w-]+$/.test(url.pathname))throw Error("Đường dẫn chương không hợp lệ");
  await chrome.tabs.update(id,{url:item.link});
  await wait(500);
  await until(id,p=>p.path===url.pathname&&p.chapterId===url.searchParams.get("chapter")&&p.chapter===item.chapter&&
    p.activities.some(a=>a.unit===item.unit&&a.text===item.text),signal,"Không tìm thấy Activity trong chương.");
  await click(id,"activity",{text:item.text,unit:item.unit});
  return until(id,p=>p.path.includes("/activity/")&&p.chapterId===url.searchParams.get("chapter")&&(p.tabs.length||p.video),signal,"Không mở được video. Kiểm tra quyền xem.");
}
