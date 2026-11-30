import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const json=value=>JSON.stringify(value,null,2)+'\n';
const read=file=>fs.readFile(file,'utf8').then(JSON.parse);
function clean(value,language){
  const label=String(value??'').trim().replace(/\s+/g,' ');
  if(!label||label.length>60||/[\x00-\x1f\x7f<>]/.test(label))
    throw fail(language+'卡片标签请填写 1–60 个字符，且不能包含控制字符或尖括号。');
  return label;
}
async function atomicJSON(file,value){
  const temp=file+'.'+randomUUID()+'.tmp';
  try{await fs.writeFile(temp,json(value),{flag:'wx'});await fs.rename(temp,file);}
  finally{await fs.rm(temp,{force:true});}
}

/** Update only the bilingual text shown on the public project card. */
export async function saveProjectCardLabel({projectRoot,workspace,projects,id,labelZh,labelEn,expectedZh,expectedEn}){
  if(!/^\d{2,}$/.test(String(id)))throw fail('作品编号不合法。');
  const project=projects.find(item=>item.id===id);
  if(!project)throw fail('作品不存在。',404);
  const zh=clean(labelZh,'中文'),en=clean(labelEn,'英文');
  const current=project.cardLabel||{};
  if(current.zh!==expectedZh||current.en!==expectedEn)
    throw fail('卡片标签已被其他操作更新，请刷新后重试。',409);
  if(current.zh===zh&&current.en===en)return {id,label:{zh,en},changed:false};

  const dataDir=path.join(await fs.realpath(projectRoot),'src/data');
  const file=path.join(dataDir,'project-card-label-overrides.json');
  const before=await read(file);
  const next={...before,[id]:{zh,en}};
  const workspaceRoot=path.resolve(workspace);
  const revisionDir=path.join(workspaceRoot,'project-revisions');
  await fs.mkdir(revisionDir,{recursive:true});
  const revision=path.join(revisionDir,'card-label-'+id+'-'+randomUUID()+'.json');
  await fs.writeFile(revision,json({
    at:new Date().toISOString(),action:'update-project-card-label',id,
    before:current,after:{zh,en},previousOverride:before[id]||null,
  }),{flag:'wx'});
  await atomicJSON(file,next);
  return {id,label:{zh,en},changed:true,revision};
}

export async function resetProjectCardLabel({projectRoot,workspace,projects,id,expectedZh,expectedEn}){
  if(!/^\d{2,}$/.test(String(id)))throw fail('作品编号不合法。');
  const project=projects.find(item=>item.id===id);
  if(!project)throw fail('作品不存在。',404);
  const current=project.cardLabel||{};
  if(current.zh!==expectedZh||current.en!==expectedEn)
    throw fail('卡片标签已被其他操作更新，请刷新后重试。',409);
  const dataDir=path.join(await fs.realpath(projectRoot),'src/data');
  const file=path.join(dataDir,'project-card-label-overrides.json');
  const before=await read(file);
  if(!before[id])return {id,label:current,changed:false};
  const next={...before};delete next[id];
  const revisionDir=path.join(path.resolve(workspace),'project-revisions');
  await fs.mkdir(revisionDir,{recursive:true});
  const revision=path.join(revisionDir,'card-label-'+id+'-'+randomUUID()+'.json');
  await fs.writeFile(revision,json({
    at:new Date().toISOString(),action:'reset-project-card-label',id,
    before:current,after:project.defaultCardLabel,previousOverride:before[id],
  }),{flag:'wx'});
  await atomicJSON(file,next);
  const label=project.defaultCardLabel||{};
  return {id,label,changed:true,revision};
}
