const fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
const cache=new Map();
module.exports=function load(name){
  if(cache.has(name))return cache.get(name);
  const file=path.join(__dirname,'../src',name),module={exports:{}},nativeRequire=require('node:module').createRequire(file);
  const source=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  const requireFile=request=>{
    if(request.endsWith('.png'))return request;
    if(request.endsWith('.css'))return {};
    if(request.startsWith('./')&&!path.extname(request)){
      const base=path.join(path.dirname(name),request);
      for(const extension of ['.ts','.tsx']){
        if(fs.existsSync(path.join(__dirname,'../src',base+extension)))return load(base+extension);
      }
    }
    return nativeRequire(request);
  };
  new Function('require','module','exports',source)(requireFile,module,module.exports);cache.set(name,module.exports);return module.exports;
};
