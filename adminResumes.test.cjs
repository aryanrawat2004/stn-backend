const {test} = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const db = require("./dist/db");
const auth = require("./dist/middleware/auth-context");
const resumes = require("./dist/routes/adminResumes");
test("private uploads, listing, download and deletion", async t => {
  const files = new Map();
  const storage = {
    getBucket: async () => ({data:{public:false}}),
    from: () => ({
      list: async () => ({data:[...files.keys()].map(name=>({name}))}),
      upload: async (id,bytes) => files.has(id) ? {error:{message:"Duplicate"}} : {data:files.set(id,bytes)},
      remove: async ([id]) => ({data:files.delete(id)?[id]:[]}),
      createSignedUrl: async (id,seconds) => ({data:{signedUrl:"https://example.com/"+seconds}}),
    })
  };
  db.supabase = {storage};
  const app = express();
  app.use(resumes.default);
  const server = app.listen(0,"127.0.0.1");
  t.after(()=>server.close());
  await new Promise(resolve=>server.once("listening",resolve));
  const url = "http://127.0.0.1:"+server.address().port;
  assert.equal((await fetch(url)).status,401);
  auth.resolveAuthContext = async()=>({role:"candidate"});
  assert.equal((await fetch(url)).status,403);
  auth.resolveAuthContext = async()=>({directoryAdmin:true});
  function send(text){
    const form = new FormData();
    form.set("resume",new Blob([text]),"Test Resume.pdf");
    return fetch(url,{method:"POST",body:form});
  }
  assert.equal((await send("invalid")).status,400);
  assert.equal((await send("%PDF-1.7"+"a".repeat(5242880))).status,400);
  assert.equal((await send("%PDF-1.7")).status,201);
  assert.equal((await send("%PDF-1.7")).status,409);
  const [row] = (await (await fetch(url)).json()).files;
  assert.equal(row.name,"Test_Resume.pdf");
  assert.equal((await (await fetch(url+"/"+row.id)).json()).url,"https://example.com/120");
  assert.equal((await fetch(url+"/"+row.id,{method:"DELETE"})).status,200);
  assert.equal(files.size,0);
});
