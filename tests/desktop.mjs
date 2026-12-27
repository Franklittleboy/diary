import assert from 'node:assert/strict';
// Run against a new disposable profile only. Uses the fork's existing smoke-test utilities.
import { mkdirSync, mkdtempSync, readFileSync, cpSync, writeFileSync } from 'node:fs';
import { createDesktopVault, freePort, launch } from '../../encrypt/scripts/smoke/host.mjs';
import { CdpSession, findTarget, waitFor } from '../../encrypt/scripts/smoke/cdp.mjs';

const state = mkdtempSync('/private/tmp/diary-test-');
const independent = process.argv.includes('--autolock');
const personal = 'meld-encrypt-personal';
const {vault, profile} = createDesktopVault({state},'dist/diary',{name:'diary'},{files:{}});
const path = vault + '/.obsidian/plugins/' + personal;
for (const name of ['main.js','manifest.json','styles.css'])
  cpSync('../encrypt/dist/personal-3.1.1-r2/'+name, path+'/'+name);
writeFileSync(path + '/data.json', JSON.stringify({rememberPassword:true,rememberPasswordLevel:'vault',confirmPassword:true,featureWholeNoteEncrypt:{autoLock:!independent,autoLockMinutes:1}}));
writeFileSync(vault + '/.obsidian/community-plugins.json', JSON.stringify([personal,'diary']));
const review = process.argv.includes('--review');
if (review) {
  const dir = vault+'/History';
  mkdirSync(dir);
  for (let day=Date.UTC(2016,0,1); day<Date.UTC(2026,0,1); day+=86400000) {
    const date = new Date(day).toISOString().slice(0,10);
    writeFileSync(dir+'/'+date+'.md','# 历史记录 '+date+'\n\n测试正文');
  }
  const entries = {2:'路过山茶花',6:'慢慢跑完五公里',10:'阳台的第一场雪',13:'回家的那趟车',16:'小满的来信',19:'书店躲雨',21:'冬至的饺子',23:'忘带的耳机'};
  for(const [day,title] of Object.entries(entries)) {
    const body = day==='23' ? '傍晚沿着河边走了两站，才发现今天忘了带耳机。\n\n桥下有人在练萨克斯，吹到一半停下来，跟路过的小狗打了个招呼。风把最后几个音吹得很远。\n\n明天也想这样走回家。' : '天气慢慢冷下来了。';
    writeFileSync(dir+'/2026-12-'+day.padStart(2,'0')+'.md','# '+title+'\n\n'+body);
  }
}
async function run(restoreWidth) {
const port = await freePort();
const processRef = launch('/Applications/Obsidian.app/Contents/MacOS/Obsidian',
  [...(review ? ['--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding'] : []),'--user-data-dir='+profile,'--remote-debugging-port='+port,'--remote-debugging-address=127.0.0.1','--no-first-run'],{logFile:state+'/obsidian.log'});
console.log(state);
let c;
try {
  const target = await findTarget(port, t => t.url === 'app://obsidian.md/index.html', {alive:processRef.alive,timeout:18000});
  c = await CdpSession.connect(target.webSocketDebuggerUrl);
  await waitFor(()=>c.evaluate('!!globalThis.app?.workspace?.layoutReady'),{timeout:15000});
  if (await c.evaluate('app.vault.adapter.getBasePath()') !== vault) throw Error('Unexpected vault');
  await waitFor(()=>c.evaluate(`(()=>{
    if(app.vault.adapter.getBasePath()!==${JSON.stringify(vault)})throw Error('Unexpected vault');
    const btn=[...activeDocument.querySelectorAll('.mod-trust-folder button')].find(b=>['Trust author and enable plugins','信任仓库作者并启用插件'].includes(b.textContent.trim()));
    btn?.click();
    return !!app.plugins.plugins.diary;
  })()`),{timeout:18000});
  await waitFor(()=>c.evaluate('!!app.plugins.plugins["meld-encrypt-personal"]?.enabledFeatures'),{timeout:8000});
  if (restoreWidth) {
    const width = await c.evaluate(`(async()=>{
      await app.plugins.plugins.diary.show('diary-review','2026-12');
      return app.workspace.activeLeaf.view.contentEl.querySelector('.diary-history').offsetWidth;
    })()`);
    assert.equal(width,restoreWidth);
    console.log('Directory width after Obsidian restart',width);
  } else if (review) {
    await c.send('Emulation.setFocusEmulationEnabled',{enabled:true});
    const {checkReview} = await import('./review.mjs');
    return await checkReview(c,state);
  } else {
  if (independent) await c.evaluate('globalThis.testDiaryLock = true');
  const scenario = c.evaluate('(async()=>{if(app.vault.adapter.getBasePath()!=='+JSON.stringify(vault)+')throw Error("Unexpected vault");'+readFileSync('tests/scenario.js','utf8')+'})()');
  const key = async () => {
    await waitFor(()=>c.evaluate('globalThis.diaryTestKey === true'),{interval:50,timeout:20000});
    for (const type of ['keyDown','keyUp'])
      await c.send('Input.dispatchKeyEvent',{type,key:'ArrowLeft',code:'ArrowLeft',windowsVirtualKeyCode:37});
    await c.evaluate('globalThis.diaryTestKey = false');
  };
  const [results] = await Promise.all([scenario,key()]);
  console.log(results.length + ' checks passed',results.slice(-15));
  }
} catch(e) {
  if(c) console.log(await c.evaluate("({plugins:Object.keys(app.plugins.plugins),dialogs:[...document.querySelectorAll('.modal')].map(m=>[m.className,m.textContent.slice(0,230)]),buttons:[...document.querySelectorAll('.modal button')].map(b=>b.textContent)})"));
  throw e;
} finally {
  c?.close();
  try { await processRef.stop(); }
  catch (error) {
    // A macOS renderer can still be exiting when the process group is checked.
    if (error.code !== 'EPERM') throw error;
    await new Promise(resolve=>setTimeout(resolve,500));
    await processRef.stop();
  }
}
}
const chosen = await run();
if (review) await run(chosen);
