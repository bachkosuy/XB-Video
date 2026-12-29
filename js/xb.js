// Only coalesce Meta byte ranges. Preserve the exact encoding of signed parameters.
function xbFull(url) {
  try {
    const u=new URL(url);
    if(!/(^|\.)(fbcdn\.net|cdninstagram\.com)$/i.test(u.hostname))return url;
    const parts=u.search.slice(1).split("&");
    const keep=parts.filter(x=>!/^byte(start|end)=\d+$/i.test(x));
    if(keep.length===parts.length)return url;
    return url.split("?")[0]+(keep.length?"?"+keep.join("&"):"")+u.hash;
  }catch{return url}
}
function xbUnique(list,existing=[]){
  const old=Array.from(existing);
  const seen=new Set(old.map(x=>x.tabId+"|"+x.url));
  return list.filter(item=>{
    if(old.some(x=>x.tabId===item.tabId && x.xbParts?.has(item.url)))return false;
    if(isMPD(item)){
      const key=item.tabId+"|"+item.url;
      if(seen.has(key))return false;
      seen.add(key);
      return true;
    }
    const full=xbFull(item.url);
    if(full===item.url && !/^https?:\/\/[^/]+\.(fbcdn\.net|cdninstagram\.com)\//i.test(full))return true;
    const key=item.tabId+"|"+full;
    if(seen.has(key))return false;
    seen.add(key);
    if(full!==item.url){item.xbPart=item.url;item.url=full;item.size=0;}
    return true;
  });
}
// One migration for existing installations. Existing content scripts listen for this setting.
chrome.storage.local.get("xbFloatOff1").then(async r=>{
  if(!r.xbFloatOff1){
    await chrome.storage.sync.set({videoFloat:false});
    await chrome.storage.local.set({xbFloatOff1:true});
  }
});
const xbPages=new Map();
async function xbPoster(data){
  if(!Number.isInteger(data.tabId)||data.tabId<0)return;
  if(!xbPages.has(data.tabId))xbPages.set(data.tabId,chrome.scripting.executeScript({
    target:{tabId:data.tabId},func:()=>Array.from(document.querySelectorAll("video[poster]"),v=>[v.currentSrc||v.src,v.poster])
  }).then(r=>r[0]?.result||[]).catch(()=>[]));
  return (await xbPages.get(data.tabId)).find(([src,p])=>xbFull(src)===data.url && /^https?:/i.test(p))?.[1];
}
function xbCard(data) {
  const row=data.panelHeading[0], stream=isM3U8(data)||isMPD(data);
  row.classList.add("xb");
  const el=(tag,cls,label,parent=row)=>{
    const n=document.createElement(tag);
    n.className=cls;n.textContent=label;parent.append(n);return n;
  };
  const action=(cls,label,title,fn)=>{
    const btn=el("button",cls,label);
    btn.title=title;btn.setAttribute("aria-label",title);
    btn.onclick=e=>{e.stopPropagation();fn()};
    return btn;
  };
  const format=(isMPD(data)?"MPD":isM3U8(data)?"HLS":String(data.ext||"Media").slice(0,8)).toUpperCase();
  const name=row.querySelector(".name");
  name.title=data.name;
  const poster=el("div","xb-cover",""),mark=el("span","xb-mark",format,poster);
  el("span","xb-time","",poster);
  const info=el("span","xb-info",format);
  info.title="Định dạng nguồn";
  const quality=el("b","xb-res","",info);
  const actions=el("div","xb-tools","");
  for(const icon of row.querySelectorAll(".icon")) actions.append(icon);
  const close=action("xb-close","×","Ẩn mục này đến khi mở lại",()=>{
    data.checked=false;data.html.hide();mergeDownButton();
  });
  if(isMPD(data))return xbDashCard(data,{row,el,poster,mark,name,info});
  if(stream){
    const dl=row.querySelector(".download");
    dl.textContent="⇩ Chọn luồng";dl.title="Mở trình phân tích để chọn chất lượng";
    dl.addEventListener("click",e=>{e.stopImmediatePropagation();row.querySelector("#parsing").click()},true);
  }else{
    action("xb-edit","✎","Đổi tên tệp tải xuống",()=>{
      const v=prompt("Tên tệp tải xuống",data.downFileName);
      if(!v?.trim())return;
      const clean=filterFileName(v.trim());
      if(!clean)return;
      data.xbName=clean;name.textContent=clean;name.title=clean;
    });
  }
  if((stream||/^(mp4|webm|mov|m4v|ogv)$/i.test(format)||/^video\//i.test(data.type)) && /^https?:/i.test(data.url)){
    mark.textContent="Đang tải ảnh…";
    poster.title="Di chuột để xem thử • Bấm để mở chi tiết";
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(e=>e.isIntersecting))return;
      observer.disconnect();
      const v=el("video","xb-frame","",poster);
      v.muted=true;v.preload="auto";v.playsInline=true;
      v.onloadedmetadata=()=>{
        if(v.videoHeight) quality.textContent=v.videoHeight+"p";
        if(Number.isFinite(v.duration)){
          const t=Math.floor(v.duration);
          poster.querySelector(".xb-time").textContent=[Math.floor(t/60),t%60].map(n=>String(n).padStart(2,"0")).join(":");
          if(t>0 && !stream)v.currentTime=Math.min(2,v.duration*.23);
        }
      };
      let hls,done=false;
      const fallback=async()=>{
        if(done)return;
        done=true;clearTimeout(timer);hls?.destroy();v.remove();
        mark.hidden=false;mark.textContent="Chưa có ảnh";
        const src=await xbPoster(data);
        if(src){
          const img=el("img","xb-frame","",poster);
          img.onload=()=>mark.hidden=true;img.onerror=()=>img.remove();img.src=src;
        }
      };
      const timer=setTimeout(fallback,10000);
      v.onloadeddata=()=>{
        if(!v.videoWidth){mark.textContent="Âm thanh";v.remove();clearTimeout(timer);return}
        clearTimeout(timer);mark.hidden=true;
        if(hls)hls.stopLoad();
      };
      poster.onmouseenter=()=>{if(v.isConnected){hls?.startLoad();v.play().catch(()=>{})}};
      poster.onmouseleave=()=>{v.pause();hls?.stopLoad()};
      v.onerror=fallback;
      if(isM3U8(data)&&window.Hls?.isSupported()){
        hls=new Hls({maxBufferLength:3,maxMaxBufferLength:6,startLevel:0});
        hls.on(Hls.Events.ERROR,(_,e)=>{if(e.fatal)fallback()});
        hls.loadSource(data.url);hls.attachMedia(v);
      }
      else v.src=data.url;
    });
    observer.observe(row);
  }
}
const xbBar=document.querySelector("#down");
const xbToggle=document.createElement("button");
xbToggle.textContent="•••";
xbToggle.title="Công cụ bổ sung";
xbToggle.setAttribute("aria-expanded","false");
xbToggle.onclick=()=>{
  xbToggle.setAttribute("aria-expanded",String(xbBar.classList.toggle("xb-expanded")));
  updateDownHeight();
};
xbBar.append(xbToggle);
// One card per static DASH presentation. The offscreen document owns the job.
function xbDashCard(data,{row,el,poster,mark,name,info}) {
  const url=data.url, button=row.querySelector(".download");
  const title=(data._title||"").trim();
  const {origin,referer}=data.requestHeaders||{};
  const player={origin,referer};
  let label=title && !/^(null|activity|video|undefined)$/i.test(title)?title:
    (/\.sapp\.edu\.vn(\/|$)/i.test(data.webUrl||"")?"SAPP Academy • Bài giảng":new URL(url).hostname);
  name.textContent=label;
  name.title=label;
  if(label.startsWith("SAPP Academy") && data.tabId>=0){
    chrome.scripting.executeScript({target:{tabId:data.tabId},func:()=>{
      const heading=[...document.querySelectorAll("h1,h2,h3,h4")].find(h=>h.offsetWidth && h.textContent.trim());
      return heading?.textContent.trim().slice(0,140);
    }}).then(([page])=>{
      if(page?.result)name.title=name.textContent=label="SAPP • "+page.result;
    }).catch(()=>{});
  }
  row.classList.add("xb-dash");
  row.querySelector(".size").hidden=true;
  info.textContent="MP4";
  const select=el("select","xb-quality","",info);
  select.setAttribute("aria-label","Chất lượng video");
  select.disabled=true;
  info.title="Chọn chất lượng MP4";
  info.onclick=e=>e.stopPropagation();
  const state=el("span","xb-state","Đang đọc video…");
  state.setAttribute("role","status");
  const time=poster.querySelector(".xb-time");
  const bar=el("progress","xb-progress","");
  bar.max=100;bar.hidden=true;
  button.textContent="Tải xuống";button.disabled=true;
  mark.textContent="Đang tải ảnh…";
  poster.title="Ảnh xem trước";
  let active=false, ready=false, timer, loading=false, defaultText="";
  const send=async(op,params={})=>{
    try{
      const result=await chrome.runtime.sendMessage({xbTarget:"router",op,url,player,...params});
      if(result && typeof result==="object") return result;
    }catch{}
    return {error:"Không kết nối được. Thử lại."};
  };
  const setState=text=>{state.textContent=text;state.title=text};
  function update(job){
    clearTimeout(timer);
    active=!!job.active;
    if(active && job.index!=null)select.value=String(job.index);
    select.disabled=!ready||active;
    button.disabled=false;
    button.textContent=active?"Hủy tải":ready?"↓ Tải xuống":"Thử lại";
    button.title=active?"Dừng tải video":"Lưu MP4 có tiếng vào thư mục tải xuống";
    bar.hidden=!active;
    bar.value=job.percent||0;
    setState(job.error||job.label||defaultText);
    if(active)timer=setTimeout(async()=>{
      if(row.isConnected)update(await send("status"));
    },650);
  }
  async function preview(){
    const {image}=await send("preview");
    const src=image||await xbPoster(data);
    if(!src){mark.textContent="MP4";return;}
    const img=el("img","xb-frame","",poster);
    img.alt="";
    img.onload=()=>mark.hidden=true;
    img.onerror=()=>{img.remove();mark.textContent="MP4";};
    img.src=src;
  }
  async function load(){
    if(loading)return;
    loading=true;button.disabled=true;
    setState("Đang đọc video…");
    const meta=await send("inspect");
    loading=false;
    if(!meta.qualities){
      mark.textContent="DASH";
      update(meta);
      if(meta.error==="Video được bảo vệ")button.disabled=true;
      return;
    }
    ready=true;
    data.xbParts=new Set(meta.members);
    if(!xbRemoveParts(data,meta.active))return;
    const t=Math.ceil(meta.duration);
    if(t>0 && Number.isFinite(t)){
      const parts=[Math.floor(t/60)%60,t%60];
      if(t>=3600)parts.unshift(Math.floor(t/3600));
      time.textContent=parts.map(n=>String(n).padStart(2,"0")).join(":");
    }
    for(const q of meta.qualities){
      const same=meta.qualities.filter(a=>a.height===q.height).length>1;
      const opt=new Option(q.height?q.height+"p"+(same?" · "+q.kbps+"k":""):q.kbps+" kbps",q.index);
      opt.title=q.width+" × "+q.height+" • "+q.kbps+" kbps";
      select.add(opt);
    }
    select.value=String(meta.index??meta.qualities.find(q=>q.height===1080)?.index??0);
    const quality=()=>{
      const q=meta.qualities[Number(select.value)];
      defaultText=(q.width?q.width+" × "+q.height+"  ·  ":"")+"Có âm thanh";
      setState(defaultText);
    };
    select.onchange=quality;
    quality();update(meta);
    void preview();
  }
  data.xbDownload=async()=>{
    if(loading||button.disabled)return;
    if(!ready)return load();
    if(active)return;
    button.disabled=true;
    clearTimeout(timer);
    update(await send("start",{index:Number(select.value),title:label}));
  };
  button.addEventListener("click",async e=>{
    e.stopImmediatePropagation();
    if(!active)return data.xbDownload();
    clearTimeout(timer);
    button.disabled=true;
    update(await send("stop"));
  },true);
  void load();
}

function xbRemoveParts(parent,active){
  for(const [current,list] of allData){
    for(const [id,item] of list){
      if(item.tabId!==parent.tabId || item===parent)continue;
      const same=item.xbParts && item.xbParts.size===parent.xbParts.size &&
        [...item.xbParts].every(url=>parent.xbParts.has(url));
      if(!same && !parent.xbParts.has(item.url))continue;
      // Retain the card that owns a live download when the manifest URL refreshes.
      if(same && !active){
        parent.html.remove();list.delete(parent.requestId);
        if(current)currentCount--;else allCount--;
        UItoggle();
        return false;
      }
      item.html.remove();list.delete(id);
      if(current)currentCount--;else allCount--;
    }
  }
  UItoggle();
  return true;
}

(async()=>{
  const current=await chrome.tabs.query({active:true,currentWindow:true});
  const source=current.find(t=>t.id===Number(new URLSearchParams(location.search).get("tabId")))||current[0];
  if(!source?.url?.startsWith("https://lms-pro.sapp.edu.vn/courses/"))return;
  const link=document.createElement("button");
  link.textContent="SAPP   •   Quét và tải khóa học  →";
  link.style.cssText="display:block;width:95%;margin:10px auto 0;padding:9px;background:#183d42;color:#80f4dc;border:1px solid #326b6d;border-radius:6px;cursor:pointer;font-weight:600";
  link.onclick=async()=>{
    const dest=chrome.runtime.getURL("sapp.html");
    const existing=(await chrome.tabs.query({})).find(t=>t.url===dest);
    if(existing){await chrome.tabs.update(existing.id,{active:true});await chrome.windows.update(existing.windowId,{focused:true});}
    else await chrome.tabs.create({url:dest});
  };
  document.querySelector(".Tabs").after(link);
})();
