import {Input,BlobSource,MP4} from "../lib/mediabunny.min.mjs";
export const clean=(s,n=48)=>String(s).normalize("NFC").replace(/[\\/:*?"<>|\x00-\x1f]/g," - ").replace(/\s+/g," ").trim().slice(0,n).replace(/[ .]+$/g,"")||"_";
const numbered=(s,n)=>clean(s.replace(/^(Unit|Chapter)\s+(\d+)/i,(_,t,i)=>t+" "+i.padStart(2,"0")),n);
export function pathFor(item,index,title){
  const num=(item.text.match(/^Activity\s+(\d+)/i)?.[1]||"0").padStart(2,"0");
  const seq=String(index+1).padStart(2,"0");
  const name=clean(title.replace(/^(Activity|Video)\s*\d+\s*:\s*/i,""),55);
  const fields=[clean(item.part,48),numbered(item.chapter,56),numbered(item.unit,45),name];
  const limit=181-fields.slice(0,3).join("").length;
  fields[3]=clean(name,limit);
  return [...fields.slice(0,3),num+"."+seq+" - "+fields[3]+".mp4"];
}
export async function fileAt(dir,path,create=false){
  for(const name of path.slice(0,-1))dir=await dir.getDirectoryHandle(name,{create});
  return dir.getFileHandle(path.at(-1),{create});
}
export async function existing(dir,path){
  try{return await (await fileAt(dir,path)).getFile();}
  catch(e){if(e.name==="NotFoundError")return null;throw e;}
}
export async function write(dir,path,body){
  const handle=await fileAt(dir,path,true);
  const writer=await handle.createWritable();
  try{await writer.write(body);await writer.close();}
  catch(e){await writer.abort().catch(()=>{});throw e;}
  return handle.getFile();
}
export async function verify(blob,expected){
  if(!blob?.size)throw Error("Tệp trống");
  const input=new Input({source:new BlobSource(blob),formats:[MP4]});
  try{
    const [v,a]=await Promise.all([input.getPrimaryVideoTrack(),input.getPrimaryAudioTrack()]);
    if(!v?.codec||!a?.codec)throw Error("Thiếu hình hoặc tiếng");
    const [duration,sound]=await Promise.all([v.computeDuration(),a.computeDuration()]);
    if(!duration||!sound||Math.abs(duration-sound)>Math.max(3,duration*.015) ||
       expected && Math.abs(duration-expected)>Math.max(3,expected*.015))throw Error("Thời lượng không khớp");
    return {seconds:Math.round(duration),size:blob.size,height:v.displayHeight};
  }finally{input.dispose?.();}
}
const esc=s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
export function library(state){
  let last=[],body="",count=0;
  for(const item of state.items){
    const keys=[item.part,item.chapter,item.unit];
    let changed=false;
    keys.forEach((k,i)=>{
      changed ||= last[i]!==k;
      if(changed)body+="<h"+(i+2)+">"+esc(k)+"</h"+(i+2)+">";
    });
    last=keys;
    body+="<div><b>"+esc(item.text)+"</b>";
    for(const clip of item.clips){
      if(!clip.size)continue;
      count++;
      const path=clip.path.map(encodeURIComponent).join("/");
      body+='<a href="'+esc(path)+'">'+esc(clip.path.at(-1))+" · "+clip.height+"p · "+Math.floor(clip.seconds/60)+":"+String(clip.seconds%60).padStart(2,"0")+"</a>";
    }
    body+="<small>"+esc(item.error||(!item.complete?"Chưa hoàn tất":""))+"</small></div>";
  }
  return '<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(state.name)+'</title><style>body{font:16px/1.5 system-ui;background:#f4f7fa;color:#163345;margin:3rem auto;padding:0 20px;max-width:940px}h2{background:#123240;color:white;border-radius:10px;padding:15px}h3{color:#056f69}div{background:white;border:1px solid #d6e0e5;padding:14px;border-radius:10px;margin:6px 0}a{display:block;color:#0264a3;margin-top:6px}small{display:block;color:#8d4721}</style><h1>'+esc(state.name)+'</h1><p>'+count+' video • Mục lục ngoại tuyến</p>'+body+'</html>';
}
export async function exportFiles(dir,state){
  const json={format:"XB-SAPP-1",course:state.id,name:state.name,updated:new Date().toISOString(),
    items:state.items.map(({link,...item})=>item),scanErrors:state.errors};
  await write(dir,["Tien-do-tai.json"],JSON.stringify(json,null,2));
  await write(dir,["Muc-luc.html"],library(state));
}

export async function prepareFolders(dir,state){
  const known=new Map();
  for(const item of state.items){
    let parent=dir, prefix="";
    for(const field of pathFor(item,0,item.text).slice(0,3)){
      prefix+="/"+field;
      if(!known.has(prefix))known.set(prefix,await parent.getDirectoryHandle(field,{create:true}));
      parent=known.get(prefix);
    }
  }
}
