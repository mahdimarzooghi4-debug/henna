import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync,readdirSync} from "node:fs";
import {createHash} from "node:crypto";
const root="apps/web-marketplace/public/landing";
test("all approved stage WebP assets are checksum-addressed and retain matching originals",async()=>{
 const names=readdirSync(root+"/optimized");
 assert.equal(names.length,23);
 let originalBytes=0,optimizedBytes=0;
 for(const name of names){
  const match=/^(.+)-([0-9a-f]{12})\.webp$/.exec(name);assert.ok(match,name);
  const bytes=readFileSync(root+"/optimized/"+name);
  assert.equal(bytes.subarray(0,4).toString(),"RIFF");
  assert.equal(bytes.subarray(8,12).toString(),"WEBP");
  assert.equal(createHash("sha256").update(bytes).digest("hex").slice(0,12),match[2]);
  const original=readFileSync(root+"/"+match[1]+".png");
  originalBytes+=original.length;optimizedBytes+=bytes.length;assert.ok(bytes.length<original.length,name);
  if(process.env.HANA_ASSET_PROBE_BASE_URL){
   const response=await fetch(process.env.HANA_ASSET_PROBE_BASE_URL+"/landing/optimized/"+name);
   assert.equal(response.status,200,name);
   assert.match(response.headers.get("content-type")??"",/^image\/webp/);
   assert.match(response.headers.get("cache-control")??"",/max-age=31536000/);
   assert.match(response.headers.get("cache-control")??"",/immutable/);
   assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
  }
 }
 assert.equal(optimizedBytes,461100);
 assert.ok(optimizedBytes<originalBytes*.25);
 console.log("APPROVED_LANDING_ASSETS "+JSON.stringify({count:names.length,originalBytes,optimizedBytes}));
});
