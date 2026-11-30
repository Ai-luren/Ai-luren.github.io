// Read-only acceptance test against the ALREADY RUNNING local workbench.
// Isolated browser tests can pass while a stale 5190 process still serves old
// Node routes, so run this after every workbench source change/restart.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {createSafePage,getSafeMediaReport} from '../../lib/safe-media.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const workbenchDir=path.join(root,'portfolio-workbench');
const base=new URL(process.env.WORKBENCH_URL || 'http://127.0.0.1:5190/');
assert(base.protocol==='http:' && base.hostname==='127.0.0.1',
  'Live workbench tests must only use local 127.0.0.1 (never an external server)');
const restartHint='请在本机重新启动工作台：关闭旧 npm run covers 进程，再运行 npm run covers。';
const get=async pathname=>{
  let response;
  try {response=await fetch(new URL(pathname,base),{signal:AbortSignal.timeout(9000)});}
  catch(error){throw new Error(`本地工作台无法连接 (${pathname})。${restartHint}`,{cause:error});}
  assert(response.ok,`工作台 ${pathname} 返回 HTTP ${response.status}。可能仍在运行旧服务。${restartHint}`);
  return response;
};

// A fresh frontend file with an old server-side static allowlist can return
// 404 and leave the whole library stuck at "正在读取作品库…".
const runtime=await (await get('/api/runtime-health')).json();
assert.equal(runtime.healthy,true,'工作台服务未就绪');
assert(Number.isFinite(runtime.startedAt),'服务未提供本次启动时间，请重启旧服务');
const trackedFiles=(await fs.readdir(workbenchDir)).filter(name=>/\.(?:mjs|js|css|html)$/.test(name));
const outdated=[];
for(const file of trackedFiles){
  const stat=await fs.stat(path.join(workbenchDir,file));
  if(stat.mtimeMs>runtime.startedAt+1000)outdated.push(file);
}
assert.equal(outdated.length,0,
  `工作台服务启动后更新过代码：${outdated.join('、')}。${restartHint}`);
for(const resource of ['/','/app.js','/library-ui.js','/imagekit-url.js',
  '/library-cover-editor.js','/library-player.js','/library-history.js',
  '/style.css','/workbench-enhancements.css'])await get(resource);
const data=await (await get('/api/bootstrap')).json();
assert(Array.isArray(data.projects)&&data.projects.length>0,'作品库接口返回空作品列表');
assert(data.ordering?.featured?.length===8,'作品库精选顺序未正确加载');
console.log('LIVE_SERVER_AND_MODULES_PASS',data.projects.length,'部作品');

const binary=['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(existsSync);
assert(binary,'需要本机安装 Edge 或 Chrome 才能验收工作台');
const browser=await chromium.launch({executablePath:binary,headless:true});
try{
  const page=await createSafePage(browser,{viewport:{width:1440,height:900}});
  const errors=[],failed=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('response',response=>{
    if(response.url().startsWith(base.origin)&&response.status()>=400)
      failed.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(base.href,{waitUntil:'domcontentloaded',timeout:12000});
  await page.waitForFunction(()=>{
    const overview=document.querySelector('#ux-overview')?.textContent||'';
    return document.querySelectorAll('#ux-gallery .ux-project').length>0 &&
      !overview.includes('正在读取');
  },null,{timeout:18000});
  const state=await page.evaluate(()=>({
    overview:document.querySelector('#ux-overview')?.textContent,
    status:document.querySelector('#status')?.textContent,
    cards:document.querySelectorAll('#ux-gallery .ux-project').length,
  }));
  assert.equal(state.cards,8,'首页精选列表未完整呈现');
  assert(!state.status?.includes('失败'),'工作台界面出现错误：'+state.status);
  assert.match(await page.locator('#ux-sort-hint').textContent(),/点击中英文标签直接编辑/,
    '作品库必须说明中英文标签可直接编辑');
  assert.equal(await page.locator('#ux-gallery .ux-card-label').count(),8,
    '每张作品卡都必须保留可编辑的网站卡片副标签');
  assert.equal(await page.locator('#ux-gallery .ux-card-label:visible').count(),8,
    '所有作品卡都应展开中英文标签，包括与分类相同的默认标签');
  assert(await page.locator('#ux-gallery .ux-card-label').evaluateAll(labels=>labels.every(label=>
    Boolean(label.querySelector('.ux-card-label-zh')?.textContent.trim())&&
    Boolean(label.querySelector('.ux-card-label-en')?.textContent.trim()))),
  '所有卡片标签都必须同时有中文和英文');
  assert.equal(await page.locator('#ux-gallery .ux-card-label-edit-action').count(),0,
    '标签自身可以点击编辑，不应保留重复的小铅笔');
  assert.equal(await page.locator('#ux-gallery .ux-project-controls .ux-star').count(),8,
    '精选星标应位于卡片右下角选择区');
  const desktopMetrics=await page.locator('#ux-gallery .ux-project').evaluateAll(cards=>cards.map(card=>{
    const image=card.querySelector('.ux-project-image'),rect=card.getBoundingClientRect();
    const category=card.querySelector('.ux-project-category');
    return {top:rect.top,height:rect.height,coverRatio:image.getBoundingClientRect().width/image.getBoundingClientRect().height,
      categoryHeight:category.getBoundingClientRect().height,titleSize:getComputedStyle(card.querySelector('.ux-name-zh')).fontSize,
      bottomControls:card.lastElementChild?.classList.contains('ux-project-meta')};
  }));
  assert(desktopMetrics.every(item=>Math.abs(item.coverRatio-.75)<.005),'卡片封面必须保持完整 3:4 画面');
  assert(desktopMetrics.every(item=>Math.abs(item.categoryHeight-28)<.5),'分类标签高度必须是紧凑的 28px');
  assert(desktopMetrics.every(item=>item.titleSize==='18px'),'中文标题必须为 18px');
  assert(desktopMetrics.every(item=>item.bottomControls),'编号、分类和精选选择必须位于卡片底栏');
  const desktopRows=new Map();
  desktopMetrics.forEach(item=>desktopRows.set(item.top,[...(desktopRows.get(item.top)||[]),item.height]));
  assert([...desktopRows.values()].every(row=>Math.max(...row)-Math.min(...row)<1),
    '桌面网格同一行卡片高度必须一致');
  await page.locator('#ux-gallery .ux-card-label').first().click();
  assert(await page.locator('#ux-gallery .ux-card-label-form').isVisible(),
    '点击卡片中英文标签必须在卡片内打开编辑面板');
  assert.equal(await page.locator('#ux-gallery .ux-card-label-form input').count(),2,
    '卡片标签编辑必须同时提供中英文文案');
  await page.locator('#ux-gallery .ux-card-label-cancel').click();
  assert.equal(await page.locator('#ux-gallery .ux-card-label-form').count(),0,
    '取消卡片标签编辑应关闭草稿且不写入');
  await page.locator('#ux-gallery .ux-project-image').first().click();
  assert(await page.locator('#ux-editor').isVisible(),'点击作品未能打开详情');
  assert.equal(await page.locator('.ux-detail-tabs button').count(),2,
    '右侧应是「作品管理」和「封面与海报」两个入口');
  assert(await page.locator('.ux-name-section').isVisible(),
    '共享作品名称必须在作品管理面板中显示');
  assert(await page.locator('#ux-variant-chips').isVisible(),
    '视频版本必须在作品管理面板中显示');
  assert(await page.locator('.ux-name-section').evaluate(el=>
    el.getBoundingClientRect().bottom<=document.querySelector('.ux-version-section').getBoundingClientRect().top+1),
    '所有视频共用名称必须展示在视频版本之前');
  assert.equal(await page.locator('#ux-variant-chips .ux-variant-edit,#ux-rename-current').count(),0,
    '工作台不应恢复铅笔与重复重命名按钮');
  assert(await page.locator('#ux-version-label-form').isVisible(),
    '所选视频的中英文名称必须直接展开');
  assert(await page.locator('#ux-version-label-actions').isHidden(),
    '尚未修改名称时不应占用两行保存/撤销按钮');
  assert.equal(await page.locator('#ux-archive-version').evaluate(button=>
    button.parentElement===document.querySelector('#ux-variant-chips').parentElement),true,
    '当前视频归档图标必须位于版本标签同行');
  assert.match(await page.locator('.ux-safe-archive strong').textContent(),/整部作品归档/);
  const originalName=await page.locator('#ux-version-label-zh').inputValue();
  await page.locator('#ux-version-label-zh').fill(originalName+' 草稿');
  assert(await page.locator('#ux-version-label-actions').isVisible());
  await page.locator('#ux-version-label-cancel').click();
  assert.equal(await page.locator('#ux-version-label-zh').inputValue(),originalName);
  assert(await page.locator('#ux-version-label-actions').isHidden());
  await page.locator('#ux-add-variant').click();
  assert(await page.locator('#ux-version-zh').isVisible(),
    '添加版本时中英文名称必须直接显示');
  assert(await page.locator('#ux-version-en').isVisible(),
    '添加版本时英文名称不能藏在折叠面板');
  assert.equal(await page.locator('#ux-editor details').count(),0,
    '作品设置不应出现折叠组件');
  await page.locator('#ux-version-cancel').click();
  assert(await page.locator('#ux-open-imagekit').isVisible(),'ImageKit 快捷入口未加载');
  assert.equal(await page.locator('#ux-open-imagekit').getAttribute('href'),
    'https://imagekit.io/dashboard/media-library');
  await page.locator('#ux-url-readonly').click();
  assert(await page.locator('#ux-url-form').isVisible(),'ImageKit 地址编辑框打不开');
  // No save call: checking the real production workbench must never mutate data.
  await page.locator('#ux-url-cancel').click();
  await page.locator('#ux-close-editor').click();
  await page.locator('[data-filter="commercial"]').click();
  await page.locator('.ux-new-project-tile').click();
  assert(await page.locator('#ux-new-editor').isVisible(),'新增作品弹层打不开');
  assert(await page.locator('#ux-new-left .ux-new-dropzone').isVisible(),'导入 MP4 入口不可见');
  assert(await page.locator('#ux-new-right .create-work').isVisible(),'作品统一名称不可见');
  assert(await page.locator('#ux-new-left .frame-panel').isHidden(),
    '导入前不应展示不可用的逐帧按钮');
  assert(await page.locator('#ux-new-right .crop-panel').isHidden(),
    '导入前不应展示空白双封面');
  assert(await page.locator('#ux-new-preimport-note').isVisible(),
    '导入前必须提示会自动准备两张封面');
  assert(await page.locator('#new-imagekit-url').isVisible(),
    '新增作品 ImageKit 设置应直接显示');
  assert(await page.locator('#local-video-select').isVisible(),
    '默认素材目录应直接显示');
  assert.equal(await page.locator('#ux-new-editor details').count(),0,
    '新增作品不应存在折叠控件');
  assert(!(await page.locator('#ux-new-progress').textContent()).includes('/3'),
    '状态文案不应恢复伪三步流程');
  await page.locator('#ux-new-close').click();
  assert(await page.locator('#ux-new-editor').isHidden(),'新增作品无法关闭');
  assert.deepEqual(errors,[],'页面 JavaScript 出错');
  assert.deepEqual(failed,[],'本地页面有资源返回错误状态');
  assert.equal(getSafeMediaReport(page).urls.length,0,'禁止真实 ImageKit 请求');
  console.log('LIVE_BROWSER_READY',JSON.stringify(state),'0 JS errors, 0 HTTP errors, 0 ImageKit requests');
  await page.close();
  const mobile=await createSafePage(browser,{viewport:{width:390,height:844}});
  await mobile.goto(base.href,{waitUntil:'domcontentloaded',timeout:12000});
  await mobile.locator('#ux-gallery .ux-project').first().waitFor({state:'attached',timeout:18000});
  await mobile.waitForFunction(()=>{
    const overview=document.querySelector('#ux-overview')?.textContent||'';
    const image=document.querySelector('#ux-gallery .ux-project-image')?.getBoundingClientRect();
    return !overview.includes('正在读取')&&image?.width>0&&image?.height>0;
  },null,{timeout:18000});
  const mobileMetrics=await mobile.locator('#ux-gallery .ux-project').evaluateAll(cards=>({
    columns:(()=>{
      const tracks=getComputedStyle(document.querySelector('#ux-gallery .ux-grid')).gridTemplateColumns;
      return Number(tracks.match(/^repeat\((\d+)/)?.[1]||tracks.trim().split(/\s+/).length);
    })(),
    horizontalOverflow:document.documentElement.scrollWidth>innerWidth,
    headingWidth:document.querySelector('#ux-library .ux-library-heading h2').getBoundingClientRect().width,
    cards:cards.slice(0,8).map(card=>({top:card.getBoundingClientRect().top,height:card.getBoundingClientRect().height,
      ratio:card.querySelector('.ux-project-image').getBoundingClientRect().width/
        card.querySelector('.ux-project-image').getBoundingClientRect().height,
      titleSize:getComputedStyle(card.querySelector('.ux-name-zh')).fontSize,
      metaBottomOffset:card.getBoundingClientRect().bottom-
        card.querySelector('.ux-project-meta').getBoundingClientRect().bottom,
      labelVisible:!card.querySelector('.ux-card-label').hidden,
      labelZh:card.querySelector('.ux-card-label-zh').textContent.trim(),
      labelEn:card.querySelector('.ux-card-label-en').textContent.trim()})),
  }));
  assert.equal(mobileMetrics.columns,2,'窄屏作品卡应切换为两列');
  assert.equal(mobileMetrics.horizontalOverflow,false,'手机作品库不得出现横向溢出');
  assert(mobileMetrics.headingWidth>200,'窄屏作品库标题不得被操作按钮挤成竖排');
  assert(mobileMetrics.cards.every(item=>Math.abs(item.ratio-.75)<.005),'窄屏封面仍须保持 3:4 完整画幅');
  assert(mobileMetrics.cards.every(item=>item.titleSize==='16px'),'窄屏中文标题应缩至适配字号');
  const mobileRows=new Map();
  mobileMetrics.cards.forEach(item=>mobileRows.set(item.top,[...(mobileRows.get(item.top)||[]),item.height]));
  assert([...mobileRows.values()].every(row=>Math.max(...row)-Math.min(...row)<1),
    '窄屏网格同一行卡片高度必须一致');
  assert(mobileMetrics.cards.every(item=>item.metaBottomOffset<10),
    '手机卡片操作栏必须统一贴齐卡片底边');
  assert(mobileMetrics.cards.every(item=>item.labelVisible&&item.labelZh&&item.labelEn),
    '手机端所有作品卡也必须展开完整的中英文标签');
  assert.equal(getSafeMediaReport(mobile).urls.length,0,'移动视口验收不得加载 ImageKit 媒体');
  await mobile.close();
}finally{await browser.close();}
console.log('WORKBENCH_LIVE_PASS — 正在运行的真实工作台可打开既有作品和渐进式新增作品弹窗');
