// Build a self-contained loopback-only recipient client, with no database or server credentials.
import { build } from "esbuild";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
const app = "apps/web/src/app/";
const bundle = await build({
  stdin: {
    contents: `
 import {createRoot} from "react-dom/client";
 import {ClaimCode,WalletPayout} from "./wallet-payout";
 const code=new URLSearchParams(location.search).get("payout");
 createRoot(document.getElementById("app")).render(<main className="rc">
 <header><a className="brand" href="/">Recall</a><a href="/">Find a claim</a></header>
 {code?<WalletPayout code={code}/>:<section className="workspace"><h1>Find your <em>claim</em></h1><ClaimCode/></section>}
 </main>)`,
    resolveDir: app,
    loader: "tsx",
  },
  bundle: true,
  jsx: "automatic",
  platform: "browser",
  minify: true,
  write: false,
  define: { "process.env.NODE_ENV": '"production"' },
});
const fonts = ["host", "instrument"]
  .map(
    (name, i) =>
      "@font-face{font-family:" +
      (i ? "Instrument;font-style:italic" : "Host;font-weight:300 800") +
      ";src:url(data:font/ttf;base64," +
      readFileSync("apps/web/public/" + name + ".ttf").toString("base64") +
      ")}",
  )
  .join("");
const style =
  fonts +
  "*{box-sizing:border-box;margin:0;padding:0}button,a,input{background:none;border:none;color:inherit;text-decoration:none;font:inherit}" +
  readFileSync(app + "refunds.css", "utf8");
const assets = {
  "/": [
    "text/html; charset=utf-8",
    '<!doctype html><html lang="en"><meta charset="utf-8"><title>Recall · Testnet claim</title><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><link rel="icon" href="data:,"><div id="app"></div><script src="/app.js"></script></html>',
  ],
  "/style.css": ["text/css", style],
  "/app.js": ["text/javascript", bundle.outputFiles[0].text],
};
mkdirSync("dist", { recursive: true });
writeFileSync(
  "dist/recall-recipient.cjs",
  `// Run with node recall-recipient.cjs, then open the organizer's link.
const assets=${JSON.stringify(assets)};
const port=Number(process.argv[2]||3474);
require('node:http').createServer((req,res)=>{
 const path=req.url.split('?')[0];
 if(req.headers.host!=='127.0.0.1:'+port||req.method!=='GET'||!Object.hasOwn(assets,path)){res.writeHead(404);res.end();return}
 const [mime,data]=assets[path];
 res.writeHead(200,{'Content-Type':mime,'Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; font-src data:; img-src data:; connect-src https://soroban-testnet.stellar.org; base-uri 'none'; frame-ancestors 'none'"});
 res.end(data);
}).listen(port,'127.0.0.1',()=>console.log('Recall · Find a claim at http://127.0.0.1:'+port+'/'));
`,
);
