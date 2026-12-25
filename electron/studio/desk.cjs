"use strict";

// A door on this PC only through which an agent reaches the app's own tools
// (MCP over HTTP). It opens on a free port and answers whoever knows the secret.
const http=require("node:http");
const {randomBytes,timingSafeEqual}=require("node:crypto");

const largest=16*1024*1024;
const versions=["2025-06-18","2025-03-26","2024-11-05"];
class Desk{
  // `tools` are {name,description,inputSchema,call(arguments)→{text,images,failed}}.
  constructor(tools){this.tools=tools;this.secret="Bearer "+randomBytes(32).toString("base64url");}
  async open(){
    this.server=http.createServer((request,response)=>void this.receive(request,response).catch(()=>response.destroy()));
    this.server.requestTimeout=0;
    await new Promise((done,fail)=>this.server.once("error",fail).listen(0,"127.0.0.1",done));
    this.url="http://127.0.0.1:"+this.server.address().port+"/mcp";
    return this;
  }
  async receive(request,response){
    const given=Buffer.from(String(request.headers.authorization||"")),wanted=Buffer.from(this.secret);
    // A web page may reach this port too; it never knows the secret.
    if(request.headers.origin||given.length!==wanted.length||!timingSafeEqual(given,wanted))return void response.writeHead(403).end();
    if(request.method!=="POST")return void response.writeHead(405,{allow:"POST"}).end();
    const chunks=[];
    let size=0;
    for await(const chunk of request){
      if((size+=chunk.length)>largest)return void response.writeHead(413).end();
      chunks.push(chunk);
    }
    let ask;
    try{ask=JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{return void response.writeHead(400).end();}
    if(ask?.id===undefined)return void response.writeHead(202).end();
    // Rendering can take minutes; a sign of life keeps the line open.
    response.writeHead(200,{"content-type":"text/event-stream","cache-control":"no-store"});
    response.write(": \n\n");
    const alive=setInterval(()=>response.write(": \n\n"),10000);
    try{response.end("data: "+JSON.stringify({jsonrpc:"2.0",id:ask.id,...await this.answer(ask)})+"\n\n");}
    finally{clearInterval(alive);}
  }
  async answer({method,params={}}){
    if(method==="initialize")return {result:{protocolVersion:versions.includes(params.protocolVersion)?params.protocolVersion:versions[0],capabilities:{tools:{}},serverInfo:{name:"desk",version:"1"}}};
    if(method==="ping")return {result:{}};
    if(method==="tools/list")return {result:{tools:this.tools.map(({name,description,inputSchema})=>({name,description,inputSchema}))}};
    const tool=method==="tools/call"&&this.tools.find(t=>t.name===params.name);
    if(!tool)return {error:{code:-32601,message:"Unknown method"}};
    try{
      const {text,images=[]}=await tool.call(params.arguments||{});
      return {result:{content:[...images.map(data=>({type:"image",data,mimeType:"image/jpeg"})),{type:"text",text:text||"그림 "+images.length+"장"}]}};
    }catch(error){return {result:{isError:true,content:[{type:"text",text:String(error?.message||error).slice(0,2000)}]}};}
  }
  close(){this.server?.close();this.server?.closeAllConnections();}
}
module.exports={Desk};
