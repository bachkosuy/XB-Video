// Route popup requests to one offscreen document, even across worker restarts.
const xbDocument = chrome.runtime.getURL("xb-jobs.html");
let xbOpening;
async function xbEnsureDocument() {
    if (xbOpening) return xbOpening;
    const pages = await self.clients.matchAll({includeUncontrolled:true});
    if (pages.some(p => p.url === xbDocument)) return;
    if (!xbOpening) {
        xbOpening = chrome.offscreen.createDocument({
            url: "xb-jobs.html", reasons: ["BLOBS"],
            justification: "Tạo ảnh xem trước và ghép MP4 khi đóng cửa sổ tiện ích."
        }).finally(() => { xbOpening = null; });
    }
    await xbOpening;
}

async function xbRoute(message, sender) {
    const {op} = message;
    if (sender.url === xbDocument) {
        if (op === "player") return xbPlayerRule(message);
        if (op === "save" && message.blob.startsWith("blob:" + chrome.runtime.getURL(""))) {
            const id = await chrome.downloads.download({
                url: message.blob, filename: message.filename, conflictAction:"uniquify", saveAs:false
            });
            return {id};
        }
        if (op === "saved") {
            const [item] = await chrome.downloads.search({id: message.id});
            return {state:item?.state || "interrupted"};
        }
        if (op === "cancelSave") {
            await chrome.downloads.cancel(message.id);
            return {};
        }
        throw Error("Invalid action");
    }
    if (sender.url?.split("?")[0] !== chrome.runtime.getURL("popup.html")) throw Error("Invalid sender");
    await xbEnsureDocument();
    return chrome.runtime.sendMessage({...message, xbTarget:"jobs"});
}
chrome.runtime.onMessage.addListener((message,sender,reply) => {
    if (message?.xbTarget !== "router" || sender.id !== chrome.runtime.id) return;
    xbRoute(message,sender).then(reply, () => reply({error:"Không thể kết nối trình tải. Thử lại."}));
    return true;
});

// Preserve the original player origin for the same Stream host only. No cookies,
// signed query strings or authorization headers are copied into the rule.
async function xbPlayerRule({url, origin, referer, ruleId}) {
    const dnr=chrome.declarativeNetRequest;
    if (ruleId) {
        await dnr.updateSessionRules({removeRuleIds:[ruleId]});
        return {};
    }
    const host=new URL(url);
    if(host.protocol!=="https:" || !host.hostname.endsWith(".cloudflarestream.com")) return {};
    const requestHeaders=[];
    for(const [header,value] of Object.entries({origin,referer})){
        if(!/^https:\/\//i.test(value||""))continue;
        const site=new URL(value).origin;
        requestHeaders.push({header,operation:"set",value:header==="referer"?site+"/":site});
    }
    if (!requestHeaders.length) return {};
    const id=1500000000+Math.floor(Math.random()*400000000);
    await dnr.updateSessionRules({addRules:[{
        id,priority:2,action:{type:"modifyHeaders",requestHeaders},
        condition:{initiatorDomains:[chrome.runtime.id],tabIds:[-1],
            urlFilter:"|"+host.origin+"/",resourceTypes:["xmlhttprequest"]}
    }]});
    return {ruleId:id};
}
