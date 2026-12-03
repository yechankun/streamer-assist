const path=require('node:path'),fs=require('original-fs');
const root=process.env.STREAMER_ASSIST_PACKAGED_APP;
if(root){
  if(path.basename(root)!=='app.asar'||!fs.statSync(root).isFile())throw Error('Expected the actual packaged app.asar.');
  const {app}=require('electron');
  Object.defineProperty(app,'isPackaged',{value:true});
  Object.defineProperty(process,'resourcesPath',{value:path.dirname(root)});
}
module.exports=file=>require(path.join(root||path.resolve(__dirname,'..'),file));
