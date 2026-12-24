let d = app.plugins.plugins.diary;
if(app.plugins.plugins['meld-encrypt-personal'].diaryApi) throw Error('Unmodified Personal required');
const results = [];
function check(value, what) {
  if (!value) throw Error(what);
  results.push(what);
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function wait(fn, label, ms=7000) {
  const start = Date.now();
  while (!fn()) {
    if (Date.now()-start > ms) throw Error('Timeout: '+label+' / '+results.join(', ')+' / '+JSON.stringify({active:app.workspace.activeLeaf?.view.getViewType(),views:editors().map(l=>[l.view.file?.basename,l.view.isSavingEnabled,l.isDeferred]),notices:[...document.querySelectorAll('.notice')].map(n=>n.textContent),preview:document.querySelector('.diary-timeline')?.textContent}));
    await delay(50);
  }
}
const dialog = () => activeDocument.querySelector('.meld-encrypt-password-dialog') || document.querySelector('.meld-encrypt-password-dialog');
async function submit(cancel=false) {
  await wait(dialog,'Meld dialog');
  if (cancel) {
    await delay(350);
    const owner = dialog().ownerDocument;
    if (owner !== document) owner.defaultView.close();
    else if(dialog().querySelector('.modal-close-button')) dialog().querySelector('.modal-close-button').click();
    else if(editors().some(l=>l.view.passwordModal)) editors().find(l=>l.view.passwordModal).view.passwordModal.close();
    else {
      owner.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,bubbles:true,cancelable:true}));
      await wait(()=>!dialog(),'Escape cancels password prompt',1500);
    }
    return;
  }
  for (const input of dialog().querySelectorAll('input[type=password]')) {
    input.value = 'temporary-test-only';
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  const b = [...dialog().querySelectorAll('button')].find(el=>['Encrypt','Decrypt'].includes(el.textContent.trim()));
  b.click();
  await wait(()=>!dialog(),'prompt closed');
}
async function batchPrompt(){
  const prompt = () => [activeDocument, document].map(doc=>doc.querySelector('.modal')).find(m=>m?.textContent.includes('本批日记'));
  await wait(prompt,'batch prompt');
  for(const input of prompt().querySelectorAll('input[type=password]')) input.value='temporary-test-only';
  [...prompt().querySelectorAll('button')].find(b=>b.textContent==='开始转换').click();
}
const editors = () => app.workspace.getLeavesOfType('meld-encrypted-view');
const file = day => app.vault.getFileByPath('Diary/2026-12-'+day+'.mdenc');
const write = async day => {
  const pending = d.openDay('2026-12-'+day);
  if (day==='20') await submit();
  else {
    await wait(()=>dialog() || editors().some(l=>l.view.file===file(day)&&l.view.isSavingEnabled),'second create');
    check(!dialog(),'no repeated create prompt');
  }
  await pending;
  await wait(()=>editors().some(l=>l.view.file===file(day)&&l.view.isSavingEnabled),'loaded editor');
  const view = editors().find(l=>l.view.file===file(day)).view;
  const hidden = selector => {
    const element = view.containerEl.querySelector(selector);
    return !element || getComputedStyle(element).display==='none';
  };
  check(hidden('.inline-title') && hidden('.view-header-title'),'hidden filename '+day);
  check(view.editor.getValue()==='# ' && view.editor.getCursor().ch===2 && view.editor.hasFocus(),'title ready '+day);
  view.editor.replaceSelection('PrivateTitle'+day+'\n\nTestBody'+day);
  await view.save();
  const disk = await app.vault.read(file(day));
  check(JSON.parse(disk).version==='3.0' && !disk.includes('PrivateTitle') && !disk.includes('TestBody'),'ciphertext '+day);
};
await d.show('diary-calendar','2026-12');
check(document.querySelectorAll('.diary-grid button').length===31,'month grid');

const cancelled = d.openDay('2026-12-10');
await submit(true);
await cancelled;
check(!file('10') && !d.scan().plain.length,'cancel creates no file');
await write('20');
if (globalThis.testDiaryLock) {
  const feature = app.plugins.plugins['meld-encrypt-personal'].enabledFeatures.find(f=>f.autoLock);
  check(!feature.autoLock.enabled && !d.locks.screenLock && !d.locks.idleLock,'independent locks off by default');
  check(d.autoLock.supportsScreen,'desktop screen event available');
  await app.setting.open();
  await app.setting.openTabById('diary');
  const setting = name => [...activeDocument.querySelectorAll('.setting-item')].find(item=>
    item.querySelector('.setting-item-name')?.textContent===name);
  await wait(()=>setting('日记空闲时自动锁定'),'open diary settings');
  const idleToggle = () => setting('日记空闲时自动锁定').querySelector('.checkbox-container').click();
  idleToggle();
  await wait(()=>setting('空闲时间（分钟）'),'minutes setting appears');
  const minutes = setting('空闲时间（分钟）').querySelector('input');
  check(minutes.value==='5','default idle minutes');
  minutes.value='1';
  minutes.dispatchEvent(new Event('input',{bubbles:true}));
  setting('空闲时间（分钟）').querySelector('button').click();
  await wait(()=>d.locks.idleMinutes===1,'apply idle interval');
  idleToggle();
  await wait(()=>!d.locks.idleLock,'disable idle lock');
  setting('电脑锁屏时自动锁定').querySelector('.checkbox-container').click();
  await wait(()=>d.locks.screenLock,'screen switch enabled');
  app.setting.close();
  check(d.canResume,'changing timers preserves current unlock');
  const outside = await app.vault.create('Outside.mdenc',await app.vault.read(file('20')));
  await app.workspace.getLeaf('tab').openFile(outside);
  await wait(()=>editors().some(l=>l.view.file===outside && l.view.isSavingEnabled),'open unrelated note');
  await d.show('diary-review','2026-12');
  const el = app.workspace.activeLeaf.view.contentEl;
  await wait(()=>el.textContent.includes('TestBody20'),'decrypted before screen lock');
  // Invoke only diary's listener. Never lock the host computer.
  d.autoLock.screen();
  await wait(()=>editors().length===1 && editors()[0].view.file===outside,'close only diary editors');
  check(!d.canResume && !el.textContent.includes('TestBody20'),'screen redacts previews');
  editors()[0].detach();
  await app.plugins.disablePlugin('diary');
  await app.plugins.enablePlugin('diary');
  d = app.plugins.plugins.diary;
  check(d.locks.screenLock && !d.locks.idleLock && d.locks.idleMinutes===1,'settings survive reload');
  await d.changeLocks({screenLock:false,idleLock:true});
  await d.show('diary-calendar','2026-12');
  await d.show('diary-review','2026-12');
  const first = app.workspace.activeLeaf.view.contentEl;
  const side = app.workspace.getLeavesOfType('diary-calendar')[0].view.contentEl;
  first.querySelector('.diary-unlock').click();
  await submit();
  await wait(()=>first.textContent.includes('已解锁') && side.textContent.includes('PrivateTitle20'),'unlock after screen event');
  d.autoLock.screen();
  check(d.canResume && !editors().length,'screen toggle off, review only');
  const body = first.querySelector('.diary-entry[open] .diary-body');
  body.click();
  await wait(()=>document.activeElement.closest('.diary-native'),'embedded editor in encrypted review');
  const ed = app.workspace.activeEditor.editor;
  ed.replaceRange(' 待办末行',ed.offsetToPos(ed.getValue().length));
  d.autoLock.last = Date.now()-30000;
  d.autoLock.check();
  globalThis.diaryTestKey = true;
  await wait(()=>!globalThis.diaryTestKey,'trusted key in native editor');
  const start = Date.now();
  check(start-d.autoLock.last<2000,'real key resets diary timer');
  await wait(()=>!d.canResume,'one minute independent idle lock',72000);
  check(Date.now()-start>55000,'real idle delay');
  check(!first.querySelector('.diary-native') && app.workspace.activeEditor?.editor!==ed &&
    !first.textContent.includes('待办末行') && !side.textContent.includes('PrivateTitle20'),'clear native editor and titles');
  check(!(await app.vault.read(file('20'))).includes('待办末行'),'encrypted disk after idle lock');
  first.querySelector('.diary-unlock').click();
  await submit();
  await wait(()=>first.textContent.includes('待办末行'),'encrypted change survives');
  check(!editors().length,'no date tabs after idle re-unlock');
  await d.changeLocks({screenLock:true,idleLock:false});
  first.querySelector('.diary-entry[open] .diary-body').click();
  await wait(()=>document.activeElement.closest('.diary-native'),'restart editing after idle');
  app.workspace.activeEditor.editor.replaceSelection('锁屏前最后一个字');
  d.autoLock.screen();
  check(!first.querySelector('.diary-native') && !first.textContent.includes('锁屏前最后一个字'),'immediate screen redaction');
  first.querySelector('.diary-unlock').click();
  await submit();
  await wait(()=>first.textContent.includes('锁屏前最后一个字'),'immediate encrypted save on screen event');
  return results;
}
// Simulate startup with existing diaries and no in-memory creation template.
d.lock();
await wait(()=>!editors().length,'lock before reload');
await app.plugins.disablePlugin('diary');
await app.plugins.enablePlugin('diary');
d = app.plugins.plugins.diary;
await d.show('diary-calendar','2026-12');
const afterReload = d.openDay('2026-12-20');
await submit();
await afterReload;
await write('21');
// Move the disposable app's clock forward while continuing to type in
// one diary. No additional file opens refresh Personal's 30-minute cache.
const realNow = Date.now;
const start = realNow();
try {
  for (let minute=1; minute<=34; minute++) {
    for (let half=1; half<=2; half++) {
      const instant = start + ((minute-1)*2+half)*30000;
      const realStart = realNow();
      Date.now = () => instant + realNow() - realStart;
      editors()[0].view.containerEl.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true}));
      if (minute===20 && half===2) {
        globalThis.diaryTestKey = true;
        for (let i=0; globalThis.diaryTestKey && i<100; i++) await delay(50);
        check(!globalThis.diaryTestKey,'trusted editor keystroke at minute 20');
      }
    }
  }
  const longWrite = d.openDay('2026-11-28');
  await wait(()=>dialog() || editors().some(l=>l.view.file?.basename==='2026-11-28' && l.view.isSavingEnabled),'open after prolonged writing');
  check(!dialog(),'34 minutes of diary activity keep the shared session');
  await longWrite;
  editors().find(l=>l.view.file?.basename==='2026-11-28').detach();
} finally {
  Date.now = realNow;
  editors()[0].view.containerEl.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true}));
}
const [a,b] = await Promise.all(['20','21'].map(async day=>JSON.parse(await app.vault.read(file(day)))));
check(a.kdf.salt!==b.kdf.salt && a.cipher.iv!==b.cipher.iv,'independent ciphertext');
check(editors().length===2,'two encrypted editors');
await d.openDay('2026-12-20');
check(editors().length===2,'reuse existing tab');
await d.openDay('2026-11-28');
const november = editors().find(l=>l.view.file?.basename==='2026-11-28').view;
november.editor.setValue('# NovemberTitle');
await november.save();
async function review(cold = false) {
  await d.show('diary-review','2026-12');
  const el = app.workspace.getLeavesOfType('diary-review')[0].view.contentEl;
  const unlock = el.querySelector('.diary-unlock');
  if (cold) {
    check(unlock?.textContent==='解锁日记' && !el.textContent.includes('PrivateTitle'),'hidden before review');
    unlock.click();
    await submit();
  } else check(unlock?.disabled && !dialog(),'review automatically resumes after writing');
  await wait(()=>el.textContent.includes('PrivateTitle20')&&el.textContent.includes('TestBody21'),'monthly reading');
  await wait(()=>unlock.textContent==='已解锁','monthly reading completed');
  check(app.workspace.activeLeaf?.view.getViewType()==='diary-review','review stays active');
  return el;
}
const first = await review();
check(!dialog(),'password reused');
const sidebar = () => app.workspace.getLeavesOfType('diary-calendar')[0].view.contentEl;
check(sidebar().textContent.includes('PrivateTitle21'),'review shares titles with calendar');
const control = label => first.querySelector('button[aria-label="'+label+'"]');
const page = () => first.querySelector('.diary-timeline details[open]:not([hidden])');
async function inline(field,suffix) {
  await wait(()=>field.getClientRects().length,'visible field before clicking');
  field.click();
  const box = () => field.querySelector('textarea:not(:read-only),.diary-native .cm-content');
  await wait(box,'inline '+suffix);
  const editor = box();
  check(editor === document.activeElement && app.workspace.activeLeaf.view.contentEl===first && !dialog(),'inline stays in review '+suffix);
  if (field.matches('.diary-body')) {
    await wait(()=>app.workspace.activeEditor?.editor,'active native editor');
    const ed = app.workspace.activeEditor.editor;
    check(editor.matches('.cm-content') && (ed.hasFocus() || !document.hasFocus()),'native Markdown editor '+suffix);
    ed.replaceRange(suffix,ed.offsetToPos(ed.getValue().length));
  } else {
    editor.value += suffix;
    editor.dispatchEvent(new Event('input',{bubbles:true}));
  }
  return editor;
}
const rangePanel = () => first.querySelector('.diary-range');
const setRange = (from,to,term,scope='all') => {
  const panel = rangePanel();
  const fields = panel.querySelectorAll('input[type=month]');
  fields[0].value = from;
  fields[1].value = to;
  panel.querySelector('select').value = scope;
  fields[1].dispatchEvent(new Event('input',{bubbles:true}));
  const input = panel.querySelector('input[type=search]');
  input.value=term;
  input.dispatchEvent(new Event('input',{bubbles:true}));
  return panel.querySelector('.mod-cta');
};
const finishedRange = () => rangePanel()?.querySelector('.diary-range-status').textContent.includes('点击结果');
const query = (term,scope='all') => {
  const input = first.querySelector('.diary-search input');
  first.querySelector('.diary-search select').value=scope;
  input.value=term;
  input.dispatchEvent(new Event('input',{bubbles:true}));
  return [...first.querySelectorAll('.diary-result')];
};
check(query('privatetitle','title').length===2 && query('testbody','title').length===0,'case-insensitive title search excludes body');
check(getComputedStyle(first.querySelector('.diary-grid')).display==='none' &&
  getComputedStyle(first.querySelector('.diary-timeline')).display==='none','results replace calendar and timeline');
check(query('PrivateTitle','body').length===0 && query('TestBody20','body')[0]?.querySelector('mark').textContent==='TestBody20','body search excludes heading and highlights snippet');
check(!query('NovemberTitle').length && !first.textContent.includes('NovemberTitle'),'search limited to loaded month');
const input = first.querySelector('.diary-search input');
input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
check(!input.value && !first.querySelector('.diary-searching'),'escape clears a search with no matches');
query('TestBody20');
input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
check(page()?.textContent.includes('TestBody20'),'enter opens first result');
query('TestBody21')[0].click();
check(!first.querySelector('.diary-search input').value && !first.querySelector('.diary-result') &&
  getComputedStyle(first.querySelector('.diary-grid')).display==='grid','choosing a result restores calendar');
check(page()?.textContent.includes('PrivateTitle21') && control('下一篇').disabled,'open most recent day');
control('上一篇').click();
check(page()?.querySelector('.diary-body').textContent==='TestBody20' &&
  first.querySelectorAll('[data-day="2026-12-20"][aria-pressed=true]').length===2,'previous day and selection without repeated heading');
control('上一篇').click();
await wait(()=>page()?.textContent.includes('NovemberTitle') && first.textContent.includes('已解锁'),'previous across months');
check(control('上一篇').disabled && !dialog(),'oldest entry and no prompt');
control('下一篇').click();
await wait(()=>page()?.textContent.includes('TestBody20') && first.textContent.includes('已解锁'),'next across months');
control('目录视图').click();
check(control('摘要').getAttribute('aria-pressed')==='true' && !dialog(),'directory starts with excerpts');
control('仅标题').click();
check(getComputedStyle(first.querySelector('.diary-excerpt')).display==='none','hide snippets in titles mode');
control('时间线视图').click();
check(control('仅标题').getAttribute('aria-pressed')==='true','switch modes without resetting density');
control('全文').click();
check(first.querySelectorAll('.diary-entry[open]').length===2,'full density opens all entries');
const title21 = page().querySelector('.diary-title');
const editedTitle = await inline(title21,' 新标题');
editedTitle.blur();
await wait(()=>!editors().some(l=>l.view.isSavingInProgress),'title saved');
check(first.textContent.includes('PrivateTitle21 新标题') && sidebar().textContent.includes('PrivateTitle21 新标题') &&
  query('新标题','title').length===1,'title saved in diary, sidebar and search');
query('');
control('摘要').click();
check(first.querySelector('.diary-excerpt').textContent==='TestBody21' && !dialog(),'reuse monthly previews');
control('加载更早的日记 · 2026-11').click();
await wait(()=>first.querySelector('.diary-older-month')?.textContent.includes('NovemberTitle'),'timeline across months');
check(!dialog() && first.textContent.includes('PrivateTitle20'),'earlier month retains current month');
control('目录视图').click();
check(!first.querySelector('.diary-older-month'),'release old timeline on returning to directory');
check(first.querySelectorAll('.diary-timeline details:not([hidden])').length===2,'monthly overview');
control('展开本月').click();
check(first.querySelectorAll('.diary-timeline details[open]').length===2,'expand all monthly entries');
control('收起本月').click();
check(!first.querySelector('.diary-timeline details[open]'),'collapse all monthly entries');
control('单篇阅读').click();
check(page()?.textContent.includes('TestBody20'),'keep selected day on mode change');
control('全部收起').click();
check(!first.querySelector('.diary-history details[open]'),'collapse all groups');
control('全部展开').click();
check(first.querySelectorAll('.diary-history details[open]').length===2,'expand all groups');
control('2026-12-21').click();
check(page()?.textContent.includes('TestBody21') && app.workspace.activeLeaf.view.contentEl===first,'directory previews in place');
first.querySelector('.diary-grid [data-day="2026-12-09"]').click();
check(!file('09') && !dialog() && !!control('新建加密日记') && !page(),'empty review date does not create a file');
first.querySelector('.diary-grid [data-day="2026-12-20"]').click();
check(page()?.textContent.includes('TestBody20'),'calendar previews in place');
const hiddenInput = first.querySelector('.diary-search input');
query('TestBody20');
control('隐藏内容').click();
check(!hiddenInput.value && !first.querySelector('.diary-search'),'hiding also clears the search input');
check(!first.innerHTML.includes('PrivateTitle')&&!first.innerHTML.includes('TestBody') && editors().length===3,'hide clears review only');
control('显示内容').click();
await wait(()=>page()?.textContent.includes('TestBody20') && first.textContent.includes('已解锁'),'show within active session');
check(!dialog(),'show without another password');
first.style.width='320px';
check(first.clientWidth>0 && first.scrollWidth<=first.clientWidth+1,'narrow layout fits');
first.style.width='664px';
check(first.querySelector('.diary-history').getBoundingClientRect().left>=first.querySelector('.diary-main').getBoundingClientRect().right &&
  first.scrollWidth<=first.clientWidth+1,'directory fits beside calendar');
first.style.removeProperty('width');
const lockInput = await inline(page().querySelector('.diary-body'),' 刚刚输入');
d.lock();
check(!lockInput.isConnected && !first.querySelector('textarea'),'clear inline editor at lock');
check(!first.textContent.includes('PrivateTitle')&&!first.textContent.includes('TestBody'),'immediate redaction');
check(first.querySelector('.diary-search input').disabled,'no search before unlocking');
await wait(()=>!editors().length,'editor close');
const yearDay = date => first.querySelector('.diary-year-grid [data-day="'+date+'"]');
const readBeforeYear = app.vault.read;
let diaryReads = 0;
app.vault.read = function(f) {
  if (f.path.startsWith('Diary/')) diaryReads++;
  return readBeforeYear.call(this,f);
};
try {
  control('全年').click();
  check(first.querySelectorAll('.diary-month-days').length===12 &&
    first.querySelectorAll('.diary-month-days button').length===365,'year shows all twelve months');
  check(first.querySelectorAll('.diary-recorded').length===3 &&
    first.querySelector('.diary-year-stats').textContent.includes('最长连续 2 天'),'one mark per recorded date');
  first.style.width='320px';
  check(first.scrollWidth<=first.clientWidth+1,'narrow annual calendar fits');
  first.style.removeProperty('width');
  control('上一年').click();
  control('上一年').click();
  check(!!yearDay('2024-02-29') && !first.querySelector('.diary-recorded'),'empty leap year');
  yearDay('2024-02-29').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
  check(document.activeElement===yearDay('2024-03-01'),'arrow navigation across leap day');
  control('下一年').click();
  check(!yearDay('2025-02-29'),'no leap day in ordinary year');
  yearDay('2025-02-28').click();
  check(!!control('新建加密日记') && !d.scan().days.has('2025-02-28'),'empty year date does not create');
  control('全年').click();
  const years = first.querySelector('.diary-year-top select');
  years.value='2026';
  years.dispatchEvent(new Event('change'));
  yearDay('2026-12-20').click();
  await delay(150);
  check(!dialog() && !diaryReads && !editors().length && first.textContent.includes('解锁日记'),
    'year browsing while locked reads no diary files and opens no dialogs');
} finally { app.vault.read = readBeforeYear; }
const incomplete = await app.vault.create('Diary/2026-12-31.mdenc','');
let refusedEmpty = false;
try { await d.openDay('2026-12-31'); } catch (e) { refusedEmpty = e.message.includes('空文件'); }
check(refusedEmpty && !d.canResume && !dialog() && !editors().length,'empty synced file cannot unlock a session');
await app.vault.trash(incomplete,false);
const cancelAgain = d.openDay('2026-12-11');
await submit(true);
await cancelAgain;
check(!file('11'),'cancel after lock leaves no new diary');
const renamed = file('20');
const originalPath = renamed.path;
const originalBytes = await app.vault.read(renamed);
check(JSON.parse(originalBytes).version==='3.0' && !originalBytes.includes('刚刚输入') &&
  !(await app.vault.read(file('21'))).includes('新标题'),'inline writes keep ciphertext');
await app.fileManager.renameFile(renamed, 'Diary/测试1.mdenc');
const undatedGroup = () => app.workspace.getLeavesOfType('diary-review')[0].view.contentEl.querySelector('.diary-undated');
await wait(()=>undatedGroup()?.textContent.includes('测试1.mdenc'),'renamed entry visible');
check(!d.scan().days.has('2026-12-20') && d.scan().undated[0] === renamed, 'non-date file stays in directory');
check(!!app.workspace.getLeavesOfType('diary-calendar')[0].view.contentEl.querySelector('.diary-undated'), 'sidebar shows undated group');
undatedGroup().querySelector('summary').click();
undatedGroup().querySelector('button').click();
await submit();
await wait(()=>editors().some(l=>l.view.file===renamed && l.view.isSavingEnabled),'open undated file');
check(editors()[0].view.editor.getValue().includes('TestBody20 刚刚输入'), 'last inline edit survives immediate lock');
check(!editors()[0].view.containerEl.hasClass('diary-dated-note'),'undated files remain renameable');
d.lock();
await wait(()=>!editors().length,'close undated file');
check(await app.vault.read(renamed)===originalBytes && !file('20'), 'opening undated note neither rewrites nor duplicates it');
const archiveDialog = () => activeDocument.querySelector('.diary-archive') || document.querySelector('.diary-archive');
const duplicateDialog = () => activeDocument.querySelector('.diary-duplicates') || document.querySelector('.diary-duplicates');
const modalButton = (parent,label) => [...parent.querySelectorAll('button')].find(b=>b.textContent===label);
const enterDate = day => {
  const input = archiveDialog().querySelector('input[type=date]');
  input.value = day;
  input.dispatchEvent(new Event('input',{bubbles:true}));
  return modalButton(archiveDialog(),'确认归档');
};
const pickUndated = async () => {
  undatedGroup().open = true;
  undatedGroup().querySelector('.diary-link').click();
  await wait(archiveDialog,'archive dialog');
};
await pickUndated();
check(enterDate('2025-02-29').disabled && enterDate('2026-12-21').disabled,'invalid and occupied dates disabled');
check(!enterDate('2026-12-20').disabled && archiveDialog().textContent.includes(originalPath),'rename preview includes original extension');
modalButton(archiveDialog(),'取消').click();
await wait(()=>!archiveDialog(),'cancel archive');
check(renamed.path==='Diary/测试1.mdenc' && !file('20'),'cancel archive leaves file in place');
await pickUndated();
const staleSubmit = enterDate('2026-12-20');
await app.fileManager.renameFile(renamed,'Diary/临时改名.mdenc');
staleSubmit.click();
await wait(()=>archiveDialog()?.textContent.includes('文件或日记目录已变化'),'reject moved source');
check(renamed.path==='Diary/临时改名.mdenc' && !file('20') && await app.vault.read(renamed)===originalBytes,'stale preview cannot rename moved file');
modalButton(archiveDialog(),'取消').click();
await wait(()=>!archiveDialog(),'close stale preview');
await pickUndated();
const submitArchive = enterDate('2026-12-20');
const synced = await app.vault.create('Diary/2026-12-20.encrypted',originalBytes);
submitArchive.click();
await wait(()=>archiveDialog()?.textContent.includes('已有日记'),'recheck conflicting sync');
check(!file('20') && await app.vault.read(synced)===originalBytes && await app.vault.read(renamed)===originalBytes,'sync collision preserves both files');
await app.vault.trash(synced,false);
enterDate('2026-12-20').click();
await wait(()=>!archiveDialog(),'archive completed');
check(file('20')===renamed && await app.vault.read(renamed)===originalBytes && !dialog(),'archive keeps original ciphertext without unlocking');
await wait(()=>!undatedGroup() && d.scan().days.has('2026-12-20'),'restored date');
check(!!document.querySelector('.diary-grid button.diary-has[aria-label^="2026-12-20"]'),'date mark restored on rename');
const reopen = d.openDay('2026-12-20');
await submit();
await reopen;
check(editors()[0].view.editor.getValue().includes('TestBody20'),'saved content reopens');
const nested = await app.vault.createFolder('Diary/nested');
await app.vault.create(nested.path+'/note.md','# PrivateTitle22');
await app.vault.create('Diary/2026-12-23.md','# 忘带的耳机\n\n傍晚沿着河边走了两站，回来的时候才发现，今天忘了带耳机。');
await app.vault.create('Diary/2025-12-23.md','# 冬夜散步\n\n去年沿着河边散步。');
const batch = d.convert(d.scan().plain,d.config);
await batchPrompt();
await batch;
check(!d.scan().plain.length && !!file('23') && !!app.vault.getFileByPath('Diary/nested/note.mdenc'),'batch with nested markdown');
const second = await review();
check(second.textContent.includes('忘带的耳机'),'converted files readable');
check(query('河边').length===1 && first.querySelector('.diary-result mark')?.textContent==='河边','Chinese search without cross-year disclosure');
first.querySelector('.diary-result').click();
check(!!control('回顾 2025-12-23') && !first.textContent.includes('冬夜散步'),'same day shortcut shows dates only');
control('回顾 2025-12-23').click();
await wait(()=>page()?.textContent.includes('冬夜散步') && first.textContent.includes('已解锁'),'same day in previous year');
check(!dialog() && !!control('回顾 2026-12-23') && !first.textContent.includes('PrivateTitle'),'switch years without keeping old content');
const jump = first.querySelector('.diary-jump');
check(jump.querySelectorAll('optgroup').length===2 && jump.options.length===4,'jump menu groups only recorded months by year');
query('散步');
jump.value='2026-12';
jump.dispatchEvent(new Event('change'));
await wait(()=>page()?.textContent.includes('忘带的耳机') && first.textContent.includes('已解锁'),'year-month jump');
check(!first.querySelector('.diary-search input').value && !first.textContent.includes('散步'),'month jump clears search');
app.commands.executeCommandById('meld-encrypt-personal:close-and-forget');
await wait(()=>!editors().length,'Meld lock');
check(!second.textContent.includes('PrivateTitle') && !sidebar().textContent.includes('PrivateTitle') &&
  !d.canResume,'Meld lock redacts and stops automatic resume');
let addedTabs = 0;
const tabs = new MutationObserver(changes => {
  for (const change of changes) for (const node of change.addedNodes)
    if (node.matches?.('.workspace-tab-header')) addedTabs++;
});
tabs.observe(document.body,{subtree:true,childList:true});
control('跨月搜索').click();
check(!first.querySelector('.diary-timeline') && !dialog() && !editors().length,'range search does not unlock on entry');
check(setRange('2026-12','2025-12','河边').disabled && rangePanel().textContent.includes('起始月份'),'reject reversed range');
check(setRange('2024-01','2024-07','河边').disabled && rangePanel().textContent.includes('没有可搜索'),'empty months skip password');
check(setRange('2025-12','2026-12','  ').disabled,'range rejects blank queries');
const rangeStart = setRange('2025-12','2026-12','河边','body');
check(!dialog() && !editors().length && rangePanel().textContent.includes('可搜索 5 篇'),'range preview reads dates only');
rangeStart.click();
await submit(true);
await wait(()=>!rangePanel() && !editors().length,'cancel native prompt in range search');
check(!first.textContent.includes('河边'),'password cancellation clears range');
control('跨月搜索').click();
setRange('2025-12','2026-12','河边','body').click();
await submit();
await wait(finishedRange,'range query with one password');
check(first.querySelectorAll('.diary-range-results details').length===2 &&
  first.querySelectorAll('.diary-result mark').length===2 &&
  first.querySelector('.diary-result').textContent.includes('忘带的耳机') &&
  !first.textContent.includes('TestBody') && !dialog() && !editors().length,'range groups hits newest first without nonmatching text');
first.style.width='320px';
check(first.scrollWidth<=first.clientWidth+1,'range search fits narrow view');
first.style.removeProperty('width');
setRange('2026-12','2026-12','河边','title').click();
await wait(()=>rangePanel()?.textContent.includes('没有匹配的日记'),'range title-only with no hits');
check(!first.textContent.includes('冬夜散步') && !first.querySelector('.diary-result'),'new range removes earlier results');
setRange('2025-12','2026-12','河边').click();
modalButton(rangePanel(),'取消搜索').click();
await delay(450);
check(!rangePanel().querySelector('input[type=search]').value && !first.querySelector('.diary-result') &&
  !editors().length && !dialog(),'cancel range releases reader and rejects late hits');
setRange('2026-12','2026-12','河边','body').click();
await wait(finishedRange,'restart after cancel');
check(first.querySelectorAll('.diary-result').length===1 && !first.textContent.includes('冬夜散步'),'range excludes other months');
first.querySelector('.diary-result').click();
await wait(()=>page()?.textContent.includes('忘带的耳机') && first.textContent.includes('已解锁'),'range result opens in review');
check(!editors().length && app.workspace.activeLeaf.view.contentEl===first,'no tabs from search results');
const rangeEdit = await inline(page().querySelector('.diary-body'),' 页内编辑');
d.lock();
check(!rangeEdit.isConnected && !first.textContent.includes('页内编辑'),'manual lock with no open file tabs');
await wait(()=>!editors().length,'close range editors');
check(!rangePanel() && !first.textContent.includes('河边'),'manual lock clears range');
const cold = await review(true);
check(cold.textContent.includes('页内编辑') && !(await app.vault.read(file('23'))).includes('页内编辑'),'encrypted inline change survives immediate lock without original tab');
check(!dialog() && !editors().length && cold.textContent.includes('忘带的耳机'), 'one password and no tabs for three closed files');
const reviewView = app.workspace.getLeavesOfType('diary-review')[0].view;
control('目录视图').click();
control('全文').click();
const closedEntry = first.querySelector('[data-entry-day="2026-12-21"]');
const closedBody = await inline(closedEntry.querySelector('.diary-body'),' 从回顾修改');
await delay(2200);
check(document.activeElement===closedBody && !dialog(),'autosave retains focus');
closedBody.blur();
check(!editors().length,'edit in place without a tab');
check(first.textContent.includes('从回顾修改') && !dialog(),'no repeated prompt editing a closed encrypted file');
control('摘要').click();
control('时间线视图').click();
control('加载更早的日记 · 2026-11').click();
await wait(()=>first.querySelector('.diary-older-month')?.textContent.includes('NovemberTitle'),'read older encrypted month without editors');
control('加载更早的日记 · 2025-12').click();
await wait(()=>first.querySelector('.diary-earlier')?.textContent.includes('冬夜散步'),'read across years');
check(first.textContent.includes('NovemberTitle') && !editors().length && !dialog(),'timeline keeps prior results and reuses password');
control('隐藏内容').click();
check(!first.textContent.includes('NovemberTitle') && !first.textContent.includes('冬夜散步') && !first.textContent.includes('TestBody'),'hide clears timeline including prior years');
control('单篇阅读').click();
control('显示内容').click();
await wait(()=>first.textContent.includes('已解锁') && first.textContent.includes('忘带的耳机'),'return after hiding timeline');
query('河边');
control('全年').click();
await wait(()=>!editors().length,'annual view releases temporary reader');
check(!first.querySelector('.diary-search') && !first.textContent.includes('河边') &&
  !first.textContent.includes('PrivateTitle') && !first.textContent.includes('忘带的耳机'),'annual view clears search and previews');
control('上一年').click();
yearDay('2025-12-23').click();
await wait(()=>page()?.textContent.includes('冬夜散步') && first.textContent.includes('已解锁'),'annual view reuses unlocked session');
check(!dialog() && !editors().length,'annual jump loads only target month');
control('全年').click();
control('返回月历').click();
await wait(()=>page()?.textContent.includes('冬夜散步') && first.textContent.includes('已解锁'),'back from year keeps selection');
control('全年').click();
control('下一年').click();
control('查看 2026-12').click();
await wait(()=>page()?.textContent.includes('忘带的耳机') && first.textContent.includes('已解锁'),'month header opens newest entry');
reviewView.go('2026-11');
await wait(()=>cold.textContent.includes('NovemberTitle') && cold.textContent.includes('已解锁'),'read November automatically');
check(!dialog()&&!cold.textContent.includes('PrivateTitle'),'month change replaces preview');
reviewView.go('2026-10');
await wait(()=>!editors().length && cold.textContent.includes('已解锁'),'empty month releases reader');
reviewView.go('2026-12');
await wait(()=>cold.textContent.includes('TestBody21')&&cold.textContent.includes('已解锁'),'return after empty month');
check(!dialog() && !editors().length,'session reuse after switching months');
control('全年').click();
await wait(()=>!editors().length,'close all temporary readers');
tabs.disconnect();
check(addedTabs===0,'no transient tabs for encrypted reading, searching, editing, or switching months');
await write('26');
check(editors().length===1 && !dialog(),'create after review with every tab closed');
await d.openDay('2026-12-20');
check(!dialog() && editors().length===2,'review to writing to another existing entry');
const reviewLeaf = app.workspace.getLeavesOfType('diary-review')[0];
app.workspace.setActiveLeaf(reviewLeaf);
control('返回月历').click();
await wait(()=>first.textContent.includes('TestBody26') && first.textContent.includes('已解锁'),'return from editor');
check(!dialog(),'same session after closing the last reader and navigating back');
d.lock();
await wait(()=>!editors().length,'reader released on lock');
const fresh = d.openDay('2026-12-27');
await wait(dialog,'cold create unlocks existing diary');
check([...dialog().querySelectorAll('input[type=password]')].filter(el=>el.getClientRects().length).length===1 && !file('27'),'unlock before new file, no password setup');
await submit();
await fresh;
check(editors().length===1 && editors()[0].view.editor.getValue()==='# ' && !dialog(),'one password for cold create');
editors()[0].detach();
await wait(()=>!editors().length,'close last editor normally');
check(d.canResume,'ordinary tab close keeps the session');
await d.show('diary-review','2026-12');
await wait(()=>first.textContent.includes('TestBody26') && first.textContent.includes('已解锁'),'reenter after closing editor');
check(!dialog(),'no prompt after closing all editors');
d.lock();
await wait(()=>!editors().length,'close readers');
reviewView.go('2026-10');
check(control('解锁日记') && !dialog(), 'empty month offers manual unlock');
control('解锁日记').click();
await submit();
await wait(()=>first.textContent.includes('已解锁'),'unlock from an empty month');
check(!first.textContent.includes('PrivateTitle') && !first.textContent.includes('TestBody'),'reference content stays hidden');
reviewView.go('2026-12');
await wait(()=>first.textContent.includes('TestBody26'),'read after verifying on empty month');
d.lock();
await wait(()=>!editors().length,'lock mid-read');
await delay(450);
check(!d.canResume && !first.textContent.includes('PrivateTitle') && !sidebar().textContent.includes('PrivateTitle') && !dialog(),'lock rejects late reader results');
await d.change({folder:'Public',encrypted:false});
await d.openDay('2026-02-28');
check(!!app.vault.getFileByPath('Public/2026-02-28.md'),'plain mode');
const plainView = app.workspace.activeLeaf.view;
check(plainView.editor.getValue()==='# ' && plainView.editor.getCursor().ch===2 && plainView.containerEl.hasClass('diary-dated-note'),'plain title ready');
plainView.editor.replaceSelection('PublicTitle\nPublicBody');
await plainView.save();
await d.show('diary-review','2026-02');
await wait(()=>page()?.textContent.includes('PublicBody'),'plain review');
check(query('PublicTitle','title').length===1 && query('PublicBody','body').length===1,'search plain notes');
control('隐藏内容').click();
check(!first.innerHTML.includes('PublicTitle') && !first.innerHTML.includes('PublicBody'),'hide plain review');
control('显示内容').click();
await wait(()=>page()?.textContent.includes('PublicBody'),'show plain review');
control('跨月搜索').click();
setRange('2026-01','2026-03','publictitle','title').click();
await wait(finishedRange,'plain search across months');
check(!dialog() && first.querySelectorAll('.diary-result').length===1,'plain search uses no encrypted reader');
control('返回月历').click();
await wait(()=>page()?.textContent.includes('PublicBody'),'back from range restores selected day');
const trashModal = () => activeDocument.querySelector('.diary-trash') ?? document.querySelector('.diary-trash');
const trashConfirm = () => modalButton(trashModal(),'移到回收站');
const cancelDelete = () => modalButton(trashModal(),'取消').click();
const extra = await app.vault.create('Public/2026-02-22.md','# 临时日记\n原文');
control('2026-02-22').click();
control('删除日记').click();
await wait(trashModal,'confirm trash');
check(trashModal().textContent.includes(extra.path) && !trashModal().textContent.includes('原文'),'delete confirms exact path without content');
cancelDelete();
check(app.vault.getFileByPath(extra.path)===extra,'cancel keeps original');
control('删除日记').click();
await app.fileManager.renameFile(extra,'Public/2026-02-21.md');
const replaced = await app.vault.create('Public/2026-02-22.md','replacement');
trashConfirm().click();
await wait(()=>trashModal().textContent.includes('状态已变化'),'moved source rejected');
check(await app.vault.read(replaced)==='replacement' && extra.path.endsWith('21.md'),'stale delete preserves both notes');
cancelDelete();
control('2026-02-22').click();
control('删除日记').click();
trashConfirm().click();
await wait(()=>!trashModal() && !d.scan().days.has('2026-02-22'),'delete plain from review');
check(!first.querySelector('.diary-grid [data-day="2026-02-22"]').classList.contains('diary-has') &&
  await app.vault.adapter.read('.trash/2026-02-22.md')==='replacement','recoverable plain in vault trash, calendar updates');
await d.openFile(extra);
app.workspace.activeLeaf.view.editor.setValue('# Pending edit');
check(app.commands.executeCommandById('diary:trash'),'editor delete command');
await wait(trashModal,'delete editor');
trashConfirm().click();
await wait(()=>!trashModal() && !d.scan().days.has('2026-02-21'),'delete active note');
check((await app.vault.adapter.read('.trash/2026-02-21.md')).includes('Pending edit'),'trash preserves unsaved edit');
await d.show('diary-review','2026-02');
const mixed = await app.vault.create('Public/2026-02-14.mdenc',originalBytes);
control('跨月搜索').click();
setRange('2026-01','2026-03','title','title').click();
await submit();
await wait(finishedRange,'mixed range');
check([...first.querySelectorAll('.diary-result')].map(b=>b.dataset.date).join(',')==='2026-02-28,2026-02-14','merge plain and encrypted results in date order');
const staleResult = first.querySelector('.diary-result[data-date="2026-02-14"]');
await app.fileManager.renameFile(mixed,'Public/2026-01-15.mdenc');
await wait(()=>!rangePanel(),'rename clears range');
staleResult.click();
await delay(100);
check(!app.vault.getAbstractFileByPath('Public/2026-02-14.md') && !app.vault.getAbstractFileByPath('Public/2026-02-14.mdenc') &&
  !first.querySelector('.diary-result'),'stale result cannot recreate moved note');
d.lock();
await wait(()=>!editors().length,'close mixed range reader');
await d.change({folder:'Diary',encrypted:true});
check(!plainView.containerEl.hasClass('diary-dated-note'),'other folders keep filenames');
const reopenForTrash = d.openDay('2026-12-27');
await submit();
await reopenForTrash;
app.workspace.activeLeaf.view.editor.setValue('# Pending secret edit');
check(app.commands.executeCommandById('diary:trash'),'encrypted editor delete command');
await wait(trashModal,'delete encrypted editor');
trashConfirm().click();
await wait(()=>!trashModal() && !file('27'),'move edited encrypted file to trash');
const savedCiphertext = await app.vault.adapter.read('.trash/2026-12-27.mdenc');
check(!savedCiphertext.includes('Pending secret edit') && JSON.parse(savedCiphertext).version==='3.0','encrypted trash contains no plaintext');
await app.vault.create('Diary/2026-12-27.mdenc',savedCiphertext);
await d.openDay('2026-12-27');
check(app.workspace.activeLeaf.view.editor.getValue()==='# Pending secret edit','encrypted restore includes unsaved edits');
d.lock();
await wait(()=>!editors().length,'lock restored diary');
const plainConflict = await app.vault.create('Diary/2026-12-20.md','test');
const encryptedConflict = await app.vault.create('Diary/nested/2026-12-20.mdenc',originalBytes);
await d.openDay('2026-12-20');
await wait(duplicateDialog,'duplicate picker');
const conflictRow = name => [...duplicateDialog().querySelectorAll('.setting-item')].find(row=>row.querySelector('.setting-item-name').textContent===name);
check(modalButton(conflictRow('2026-12-20.md'),'打开').disabled &&
  !modalButton(conflictRow('2026-12-20.mdenc'),'打开').disabled && !dialog() &&
  await app.vault.read(plainConflict)==='test','duplicate picker preserves encrypted-mode plaintext guard');
modalButton(conflictRow('2026-12-20.mdenc'),'改日期').click();
await wait(archiveDialog,'stale duplicate picker');
const staleDuplicate = enterDate('2026-12-24');
await app.vault.trash(plainConflict,false);
await app.vault.trash(encryptedConflict,false);
staleDuplicate.click();
await wait(()=>archiveDialog()?.textContent.includes('已没有重复文件'),'no blind move after conflict disappears');
check(!file('24') && file('20')===renamed,'last remaining copy stays on original date');
modalButton(archiveDialog(),'取消').click();
await wait(()=>!archiveDialog(),'close outdated duplicate picker');
const duplicate = await app.vault.create('Diary/nested/2026-12-20.mdenc',originalBytes);
await d.openDay('2026-12-20');
await wait(duplicateDialog,'reopen duplicate picker');
modalButton(conflictRow('2026-12-20.mdenc'),'打开').click();
await submit();
await wait(()=>editors().some(l=>l.view.file===file('20') && l.view.editor.getValue().includes('TestBody20')),'choose duplicate by path');
d.lock();
await wait(()=>!editors().length,'close selected duplicate');
await d.show('diary-review','2026-12');
first.querySelector('.diary-grid [data-day="2026-12-20"]').click();
control('查看这 2 份日记').click();
await wait(duplicateDialog,'duplicate review');
modalButton(conflictRow('nested/2026-12-20.mdenc'),'改日期').click();
await wait(archiveDialog,'correct duplicate date');
check(enterDate('2026-12-20').disabled && enterDate('2026-11-28').disabled,'reject duplicates across folders');
enterDate('2024-02-29').click();
await wait(()=>!archiveDialog() && first.querySelector('.diary-grid [data-day="2024-02-29"][aria-pressed=true]'),'jump to archived day');
check(duplicate.path==='Diary/nested/2024-02-29.mdenc' && d.scan().days.get('2026-12-20').length===1 &&
  await app.vault.read(duplicate)===originalBytes && await app.vault.read(file('20'))===originalBytes,'correct only selected file and preserve bytes and folder');
control('删除日记').click();
await wait(trashModal,'encrypted delete modal');
d.lock();
trashConfirm().click();
await wait(()=>trashModal().textContent.includes('状态已变化'),'reject stale delete after lock');
cancelDelete();
control('删除日记').click();
trashConfirm().click();
await wait(()=>!trashModal() && !d.scan().days.has('2024-02-29'),'remove encrypted diary');
const trashed = await app.vault.adapter.list('.trash');
check(!dialog() && (trashed.files.some(f=>f.endsWith('2024-02-29.mdenc')) ||
  await app.vault.adapter.exists('.trash/nested/2024-02-29.mdenc')),'encrypted file moved without extra password');
const storedPath = trashed.files.find(f=>f.endsWith('2024-02-29.mdenc')) ?? '.trash/nested/2024-02-29.mdenc';
check(await app.vault.adapter.read(storedPath)===originalBytes && await app.vault.read(file('20'))===originalBytes,'encrypted trash preserves bytes and sibling');
const source = await app.vault.create('Diary/2026-12-25.md', 'Keep original');
const read = app.vault.read;
app.vault.read = function(f) {
  if (f.path==='Diary/2026-12-25.mdenc') return Promise.resolve('simulated readback error');
  return read.call(this, f);
};
try {
  const conversion = d.convert([source],d.config);
  await batchPrompt();
  await conversion;
  throw Error('Expected readback failure');
} catch (e) {
  check(e.message.includes('已保留原文') && await read.call(app.vault,source)==='Keep original', 'failed verification keeps plaintext');
} finally { app.vault.read = read; }
await app.vault.trash(source,false);
await app.vault.trash(file('25'),false);
d.lock();
const openAgain = d.openDay('2026-12-20');
await submit();
await openAgain;
const timed = await review();
check(editors().length === 1,'timer with just the original editor');
check(query('河边').length===1,'search before timeout');
control('跨月搜索').click();
const timedInput = timed.querySelector('.diary-range input[type=search]');
check(timedInput.value==='河边' && !timed.querySelector('.diary-result'),'copy query without automatically reading other months');
setRange('2025-12','2026-12','河边').click();
await wait(finishedRange,'range results before timeout');
await wait(()=>!rangePanel()&&!editors().length,'range inactivity lock',72000);
check(!timedInput.value && !timed.querySelector('.diary-result') && !timed.textContent.includes('河边'),'timeout clears query and excerpts');
check(!d.canResume && !timed.textContent.includes('TestBody') && !sidebar().textContent.includes('PrivateTitle'),'one-minute idle lock clears whole session');
control('全年').click();
yearDay('2026-11-28').click();
await delay(350);
check(!dialog() && !timed.textContent.includes('NovemberTitle') && timed.textContent.includes('解锁日记'),'month switch stays locked after timeout');
const pending = d.openDay('2026-12-20');
await submit();
await pending;
check(editors().length===1 && editors()[0].view.editor.getValue().includes('TestBody20'),'timeout requires fresh password');
editors()[0].detach();
await d.show('diary-review','2026-12');
await wait(()=>sidebar().textContent.includes('PrivateTitle') && first.textContent.includes('已解锁'),'visible titles while unlocked');
control('2026-12-20').click();
const idleEdit = await inline(page().querySelector('.diary-body'),' 空闲保存');
check(!editors().length,'idle test edits without a workspace tab');
await wait(()=>!editors().length && !d.canResume,'idle timeout while editing',72000);
check(!idleEdit.isConnected && !first.textContent.includes('空闲保存') && !first.querySelector('.diary-inline'),'timeout redacts active inline editor');
const afterIdle = d.openDay('2026-12-20');
await submit();
await afterIdle;
check(editors()[0].view.editor.getValue().includes('空闲保存'),'last edit survives idle timeout');
await d.show('diary-review','2026-12');
await wait(()=>first.textContent.includes('已解锁'),'return after editing timeout');
control('全年').click();
for (const leaf of editors()) leaf.detach();
await wait(()=>!editors().length,'ordinary close before disabling plugin');
check(sidebar().textContent.includes('PrivateTitle'),'sidebar visible during the shared session');
await app.plugins.disablePlugin('meld-encrypt-personal');
check(!sidebar().textContent.includes('PrivateTitle') && !d.canResume,'disabling Personal with no open editors clears diary titles');
let blocked = false;
try {await d.openDay('2026-12-29');} catch {blocked=true;}
check(blocked && !file('29') && !d.scan().plain.length,'fail closed without Personal');
return results;
