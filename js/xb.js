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
  const seen=new Set(Array.from(existing,x=>x.tabId+"|"+x.url));
  return list.filter(item=>{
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
      }else if(isMPD(data)){fallback()}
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
