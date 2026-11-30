import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { saveProjectCardLabel, resetProjectCardLabel } from '../../../portfolio-workbench/project-card-labels.mjs';

const temp=await fs.mkdtemp(path.join(os.tmpdir(),'cover-studio-card-label-'));
const root=await fs.realpath(temp);
const write=async(relative,value)=>{
  const file=path.join(root,relative);await fs.mkdir(path.dirname(file),{recursive:true});
  await fs.writeFile(file,JSON.stringify(value,null,2)+'\n');
};
const read=relative=>fs.readFile(path.join(root,relative),'utf8').then(JSON.parse);
try{
  await write('src/data/project-card-label-overrides.json',{});
  const project={id:'22',category:'visual',cardLabel:{zh:'AI 视觉实验',en:'AI Visual Experiments'},
    defaultCardLabel:{zh:'AI 视觉实验',en:'AI Visual Experiments'},cardLabelCustom:false};
  const saved=await saveProjectCardLabel({
    projectRoot:root,workspace:path.join(root,'.cover-studio'),projects:[project],id:'22',
    labelZh:'科普动画',labelEn:'Educational Animation',
    expectedZh:'AI 视觉实验',expectedEn:'AI Visual Experiments',
  });
  assert.equal(saved.changed,true);
  assert.deepEqual((await read('src/data/project-card-label-overrides.json'))['22'],
    {zh:'科普动画',en:'Educational Animation'});
  assert.equal(await fs.stat(saved.revision).then(()=>true),true);
  await assert.rejects(()=>saveProjectCardLabel({
    projectRoot:root,workspace:path.join(root,'.cover-studio'),projects:[project],id:'22',
    labelZh:'错位更新',labelEn:'Stale Update',expectedZh:'旧值',expectedEn:'Old Value',
  }),/已被其他操作更新/);
  const reset=await resetProjectCardLabel({
    projectRoot:root,workspace:path.join(root,'.cover-studio'),projects:[{
      ...project,cardLabel:{zh:'科普动画',en:'Educational Animation'},cardLabelCustom:true,
    }],id:'22',expectedZh:'科普动画',expectedEn:'Educational Animation',
  });
  assert.equal(reset.changed,true);
  assert.equal('22' in await read('src/data/project-card-label-overrides.json'),false);
  assert.deepEqual(reset.label,project.defaultCardLabel);
  console.log('CARD_LABEL_OK bilingual save, stale-write guard, reset default, revision log');
}finally{await fs.rm(temp,{recursive:true,force:true});}
