import { build } from "esbuild";
import { existsSync, readFileSync, writeFileSync, copyFileSync, mkdirSync } from "node:fs";
const app = "apps/web/src/app/";
const out = "../build/recall-browser/";
mkdirSync(out, { recursive: true });
const read = (file) => readFileSync(file, "utf8");
const source = read(app + "refunds.tsx")
  .replace('import dynamic from "next/dynamic";', "")
  .replace(
    /const WalletPayout = dynamic\([\s\S]*?import Link from "next\/link";/,
    'import {WalletPayout,ClaimCode,PassMaker} from "./wallet-payout";',
  )
  .replace(
    /<Link className="button-primary" href="\/demo">[\s\S]*?<\/Link>/,
    '<button className="button-primary" disabled={busy} onClick={()=>start(choice,true)}>Try example ↗</button>',
  );
const result = await build({
  stdin: {
    contents: `
import {createRoot} from "react-dom/client";
import GlassLight from "./glass";
import Refunds from "./refunds";
import OrganizerAccount from "./organizer-account";
const path = location.pathname;
createRoot(document.getElementById("app")).render(<><GlassLight/>{path === "/organizer"
  ? <OrganizerAccount/> : <Refunds organizerDraft={path === "/organizer/new"}/>}</>);`,
    resolveDir: app,
    loader: "tsx",
  },
  plugins: [
    {
      name: "wallet-only",
      setup(b) {
        b.onLoad({ filter: /refunds\.tsx$/ }, () => ({
          contents: source,
          loader: "tsx",
        }));
      },
    },
  ],
  bundle: true,
  jsx: "automatic",
  platform: "browser",
  minify: true,
  write: false,
  metafile: true,
  define: { "process.env.NODE_ENV": '"production"' },
});
if (
  Object.keys(result.metafile.inputs).some(
    (s) =>
      /lib[\\/]server|secrets[\\/]|[\\/]api[\\/]/.test(s) &&
      !s.includes("node_modules"),
  )
)
  throw Error("Unexpected server import");
writeFileSync(out + "app.js", result.outputFiles[0].contents);
const global = read(app + "globals.css");
const fonts = global
  .match(/@font-face\{font-family:(Host|Instrument)[^}]*\}/g)
  .join("\n");
writeFileSync(
  out + "style.css",
  [
    read("node_modules/tailwindcss/preflight.css"),
    fonts,
    "html{color-scheme:light}button{cursor:pointer}body{margin:0}::selection{background:#cbd6ff}",
    read(app + "glass.css"),
    read(app + "refunds.css"),
    read(app + "organizer.css"),
  ].join("\n"),
);
for (const f of [
  "host.ttf",
  "instrument.ttf",
  "instrumentserif-OFL.txt",
  "hostgrotesk-OFL.txt",
  "recall.svg",
  "threads.svg",
])
  copyFileSync("apps/web/public/" + f, out + f);
writeFileSync(
  out + "index.html",
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Recall — One link. Many payouts.</title><meta name="description" content="Create, fund and claim wallet-based payouts on Stellar Testnet. Test XLM has no cash value."><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><link rel="icon" href="/recall.svg"><link rel="stylesheet" href="/style.css"></head><body><div id="app"></div><script src="/app.js"></script></body></html>`,
);

// The deployment repository contains only the compiled browser and Worker artifacts.
const project = "../build/recall-public/";
const dist = project + "dist/";
// Fresh clones have no Site binding. Preserve the binding on a release checkout.
const manifestPath = project + ".openai/hosting.json";
const manifest = existsSync(manifestPath) ? JSON.parse(read(manifestPath)) : {};
delete manifest.static;
manifest.d1 = "DB";
const assets = {};
for (const f of [
  "index.html",
  "style.css",
  "app.js",
  "recall.svg",
  "host.ttf",
  "instrument.ttf",
  "instrumentserif-OFL.txt",
  "hostgrotesk-OFL.txt",
  "threads.svg",
]) {
  const mime = {
    html: "text/html; charset=utf-8",
    css: "text/css",
    js: "text/javascript",
    svg: "image/svg+xml",
    ttf: "font/ttf",
    txt: "text/plain",
  }[f.split(".").pop()];
  assets["/" + f] = [mime, readFileSync(out + f).toString("base64")];
}
const worker = await build({
  stdin: {
    contents: `
import {handle} from "./mail/service.mjs";
import {handleOrganizer} from "./organizer/service.mjs";
import {env as bindings} from "cloudflare:workers";
const assets=${JSON.stringify(assets)};
export default {async fetch(request,env){
const path=new URL(request.url).pathname;
if(path.startsWith("/api/organizer/"))return handleOrganizer(request,bindings||env);
if(path.startsWith("/api/mail/"))return handle(request,bindings||env);
if(!["GET","HEAD"].includes(request.method))return new Response("Method not allowed",{status:405});
const asset=assets[["/","/organizer","/organizer/new"].includes(path)?"/index.html":path];
if(!asset)return new Response("Not found",{status:404});
const [mime,content]=asset;
return new Response(request.method==="HEAD"?null:Uint8Array.from(atob(content),c=>c.charCodeAt(0)),{headers:{"Content-Type":mime,"X-Content-Type-Options":"nosniff","Cache-Control":"no-cache","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://soroban-testnet.stellar.org; object-src 'none'; base-uri 'none'; form-action 'self'"}})
}};
`,
    resolveDir: process.cwd(),
  },
  external: ["cloudflare:workers"],
  platform: "browser",
  format: "esm",
  target: "es2022",
  bundle: true,
  write: false,
  minify: true,
});
for (const dir of [project + ".openai", project + "drizzle", dist + "server", dist + ".openai"])
  mkdirSync(dir, { recursive: true });
for (const base of [project, dist])
  writeFileSync(
    base + ".openai/hosting.json",
    JSON.stringify(manifest, null, 2) + "\n",
  );
copyFileSync("mail/0000_mail.sql", project + "drizzle/0000_mail.sql");
copyFileSync("organizer/0001_organizer.sql", project + "drizzle/0001_organizer.sql");
copyFileSync("organizer/0002_campaign_reconciliation.sql", project + "drizzle/0002_campaign_reconciliation.sql");
writeFileSync(dist + "server/index.js", worker.outputFiles[0].contents);
