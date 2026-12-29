export async function read(url,limit) {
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

export async function inspect(url) {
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
