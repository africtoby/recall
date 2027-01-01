const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const base = "http://127.0.0.1:3467";
const dir = path.resolve(__dirname, "../../docs/evidence/s10");
fs.mkdirSync(dir, {recursive:true});
async function run(browser, n, width) {
 if (!Number.isSafeInteger(n) || n < 1 || fs.existsSync(path.join(dir,n+".json"))) throw Error("Use a new numeric evidence ID");
 const resume=process.env.S10_RESUME;
 const context=await browser.newContext({storageState:resume?path.resolve(__dirname,"../../secrets/resume-s10.json"):undefined,viewport:{width,height:900}});
 const page=await context.newPage();
 page.setDefaultTimeout(45000);
 const steps=[], start=Date.now();
 let last=start;
 const mark=name=>{const now=Date.now();steps.push({name,ms:now-last});last=now;console.log(n,name,now-start)};
 const click=name=>page.getByRole("button",{name}).click();
 const guide=page.locator(".judge-guide");
 const link=name=>page.getByRole("link",{name}).click();
 const shot=name=>page.screenshot({path:path.join(dir,n+"-"+name+".png"),fullPage:true});
 let campaign;
 const check=async(paid,held)=>{
  const r=await context.request.get(base+"/api/campaigns/"+campaign);
  assert.ok(r.ok());const a=await r.json();
  assert.equal(a.mode,"testnet");assert.equal(a.fundedStroops,"1700000000");
  assert.equal(a.paidStroops,String(paid*1e7));assert.equal(a.heldStroops,String(held*1e7));
  return a.operations.map(o=>{assert.equal(o.state,"confirmed");assert.match(o.transactionHash,/^[a-f0-9]{64}$/);return {hash:o.transactionHash,ledger:o.ledger}});
 };
 page.on("response",async r=>{if(r.url().includes("/api/")&&!r.ok())console.log(r.status(),await r.text().catch(()=>""))});
 try{
 if(resume){
   campaign=resume;
   await page.goto(base+'/campaigns/'+campaign);
 } else {
 await page.goto(base);
 await page.locator(".hero-actions .button-primary").click();
 await click(/Start Testnet/);
 await click(/Review 3/);
 await page.locator(".confirm-check input").check();
 mark("open and review");
 await click(/Activate Testnet/);
 await guide.getByText(/Open Jin/).waitFor();
 campaign=page.url().split("/").at(-1);
 }
 assert.equal((await check(0,170)).length,1);
 mark(resume?"resume funded campaign":"fund and verify");
 async function pay(who){
 await guide.getByText(new RegExp("Open "+who)).click();
 await page.locator(".claim-confirm input").check();
 await click(/Confirm allocation/);
 await page.locator(".claim-state-paid").waitFor();
 await page.locator('.claim-receipt a').waitFor();
 mark(who+" receipt");
 if(n===1)await shot(who);
 await link(/Back to campaign ledger/);
 }
 await pay("Jin");
 await click(/Simulate duplicate/);
 const proof=guide.getByRole("status");
 await proof.waitFor();
 const simulation=await proof.innerText();
 assert.match(simulation,/#10/);
 assert.equal((await check(50,120)).length,2);
 mark("replay and verify");
 if(n===1)await shot("replay");
 await pay("Ada");
 await guide.getByText(/Walkthrough complete/).waitFor();
 await page.reload();
 await guide.getByText(/Walkthrough complete/).waitFor();
 const operations=await check(70,100);
 assert.equal(operations.length,3);
 mark("reopen and reconcile");
 await shot("final");
 const report={resumed:!!resume,start:new Date(start),width,campaign,simulation,operations,steps,totalMs:last-start,slowest:steps.slice().sort((a,b)=>b.ms-a.ms)[0]};
 fs.writeFileSync(path.join(dir,n+".json"),JSON.stringify(report,null,2));
 }catch(e){
 console.log(page.url(),(await page.locator("body").innerText()).slice(-1100));
 await shot("failure");
 await context.storageState({path:path.resolve(__dirname,"../../secrets/resume-s10.json")});
 throw e;
 }finally{await context.close()}
}
(async()=>{const b=await chromium.launch({channel:"chrome"});try{
 for(const n of process.argv.slice(2).map(Number))await run(b,n,[0,1440,390,1280][n] ?? 1440);
}finally{await b.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
