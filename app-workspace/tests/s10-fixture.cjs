const {chromium}=require("playwright"),fs=require("node:fs"),assert=require("node:assert/strict");
(async()=>{
const b=await chromium.launch({channel:"chrome"});
const p=await b.newPage({viewport:{width:768,height:950}});
p.setDefaultTimeout(16000);
const t=Date.now(),steps=[];
let last=t;
const mark=name=>{const now=Date.now();steps.push({name,ms:now-last});last=now};
const click=name=>p.getByRole("button",{name}).click();
try{
await p.goto("http://127.0.0.1:3467");
await p.locator(".hero-actions .button-primary").click();
await click(/Start fixture/);
await click(/Validation sample/);
await p.locator("#errors-title").waitFor();
await click(/Northlight fixture/);
await click(/Review 3/);await p.locator(".confirm-check input").check();mark("open, validate and review");
await click(/Activate fixture/);
const g=p.locator(".judge-guide");
await g.getByText(/Open Jin/).waitFor();mark("illustrative activation");
for(const name of ["Jin","Ada"]){
await g.getByText(new RegExp("Open "+name)).click();
await click(/Continue as/);
await p.locator(".claim-confirm input").check();
await click(/Confirm allocation/);
await p.getByText("Illustrative claim recorded",{exact:true}).first().waitFor();
await p.getByRole("link",{name:/Back to campaign ledger/}).click();
await g.waitFor();
assert.equal(await g.getByText(/Simulate duplicate/).count(),0);
mark(name+" fixture");
}
await p.reload();await g.getByText(/Walkthrough complete/).waitFor();
const record=await g.innerText();assert.match(record,/70 XLM paid.*100 XLM held/);mark("fixture reconcile");
const report={mode:"fixture",width:768,start:new Date(t),steps,totalMs:last-t,record,slowest:steps.slice().sort((a,b)=>b.ms-a.ms)[0]};
fs.writeFileSync(require("node:path").resolve(__dirname,"../../docs/evidence/s10/fixture.json"),JSON.stringify(report,null,2));console.log(report);
}catch(e){console.log(e.message,(await p.locator("body").innerText()).slice(-600));process.exitCode=1}
finally{await b.close()}
})();
