import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { waitFor } from '../../encrypt/scripts/smoke/cdp.mjs';

export async function checkReview(c,state) {
  await c.send('Emulation.setDeviceMetricsOverride',{width:1300,height:920,deviceScaleFactor:1,mobile:false});
  await c.evaluate(`(async()=>{
    const d = app.plugins.plugins.diary;
    await d.change({folder:'History',encrypted:false});
    app.vault.setConfig('nativeMenus',false);
    app.workspace.leftSplit.collapse();
    await d.show('diary-review','2026-12');
    window.panel = app.workspace.getLeavesOfType('diary-review')[0].view;
    window.root = panel.contentEl;
  })()`);
  const ready = () => c.evaluate("root.textContent.includes('桥下有人') && root.textContent.includes('慢慢跑完')");
  await waitFor(ready,{timeout:8000});
  const stats = await c.evaluate(`(()=>{
    const d = app.plugins.plugins.diary;
    const size = d.scan().days.size;
    const start = performance.now();
    for (const month of ['2024-02','2016-08','2025-09','2026-12']) {
      panel.go(month);
      void root.offsetHeight;
    }
    return {size, fourMonthsMs:Math.round(performance.now()-start),rows:root.querySelectorAll('.diary-row').length};
  })()`);
  console.log(stats);
  assert.equal(stats.size,3661);
  assert.equal(stats.rows,8);
  await waitFor(ready,{timeout:8000});
  const capture = async name => {
    await new Promise(resolve=>setTimeout(resolve,450));
    const {data} = await c.send('Page.captureScreenshot',{format:'png'});
    writeFileSync(state+'/'+name+'.png',Buffer.from(data,'base64'));
  };
  const measure = () => c.evaluate(`(()=>{
    const box = selector => root.querySelector(selector).getBoundingClientRect();
    const grid = box('.diary-grid');
    const body = root.querySelector('.diary-entry[open]:not([hidden]) .diary-body');
    const rect = body.getBoundingClientRect();
    const style = getComputedStyle(body);
    const start = rect.top + parseFloat(style.paddingTop);
    const bottom = root.getBoundingClientRect().bottom;
    const line = parseFloat(style.lineHeight);
    return {width:root.clientWidth,gridWidth:grid.width,gridHeight:grid.height,
      bodyWidth:Math.round(rect.width-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)),
      top:Math.round(start-root.getBoundingClientRect().top),font:style.fontSize,line,
      lines:Math.floor((bottom-start)/line),
      entries:[...root.querySelectorAll('.diary-entry[open]')].filter(el=>el.getBoundingClientRect().bottom<=bottom).length};
  })()`);
  await c.send('Emulation.setDeviceMetricsOverride',{width:1178,height:894,deviceScaleFactor:1,mobile:false});
  const single = await measure();
  await capture('single');
  const click = name => c.evaluate(`root.querySelector('button[aria-label="'+${JSON.stringify(name)}+'"]').click()`);
  await click('目录视图');
  await click('全文');
  const full = await measure();
  await capture('full');
  console.log({single,full});
  assert.ok(single.gridHeight >= 280 && single.gridWidth >= 773, 'retain the five weeks of full-size dates');
  assert.ok(single.bodyWidth >= 800 && single.top < 480, 'expand the writing area');
  assert.ok(full.top < 180 && full.entries >= 6, 'fit more complete entries');
  assert.equal(single.font,full.font);
  assert.equal(full.font,'16px');
  await click('摘要');
  await click('单篇阅读');
  await c.send('Emulation.setDeviceMetricsOverride',{width:1300,height:920,deviceScaleFactor:1,mobile:false});
  await capture('review');
  const width = () => c.evaluate("root.querySelector('.diary-history').offsetWidth");
  const drag = async dx => {
    const {x,y} = await c.evaluate(`(()=>{
      const r = root.querySelector('.diary-divider').getBoundingClientRect();
      return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+25)};
    })()`);
    await c.send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,buttons:1,button:'left',clickCount:1});
    await c.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:x+dx,y,button:'left',buttons:1});
    await c.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:x+dx,y,button:'left',clickCount:1});
  };
  const initial = await width();
  await drag(-70);
  assert.equal(await width(),initial+70);
  await click('目录视图');
  assert.equal(await width(),initial+70);
  await drag(-35);
  const chosen = initial+35;
  assert.equal(await width(),chosen);
  await click('时间线视图');
  assert.equal(await width(),chosen);
  await click('单篇阅读');
  await c.evaluate("app.plugins.plugins.diary.lock()");
  assert.equal(await width(),chosen);
  await waitFor(ready,{timeout:4000});
  await c.evaluate("root.style.width='480px'");
  assert.equal(await c.evaluate("root.querySelector('.diary-divider').getClientRects().length"),0);
  await c.evaluate("root.style.removeProperty('width')");
  assert.equal(await width(),chosen);
  console.log({initial,chosen});
  const checks = await c.evaluate(`(async()=>{
    const checked = [];
    const check = (ok,label) => { if (!ok) throw Error(label); checked.push(label); };
    const button = label => root.querySelector('button[aria-label="'+label+'"]');
    const grid = () => root.querySelector('.diary-grid');
    const pressed = () => root.querySelector('.diary-row[aria-pressed=true]');
    const nextFrame = () => new Promise(resolve=>setTimeout(resolve,100));
    const older = root.querySelector('details[data-month="2024-02"]');
    older.open = true;
    await nextFrame();
    check(older.querySelectorAll('.diary-row').length===29,'leap month loads on expand');
    older.open = false;
    await nextFrame();
    check(!older.querySelector('.diary-row'),'collapsed month releases rows');
    const count = app.vault.getFiles().length;
    grid().querySelector('[data-day="2026-12-01"]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));
    check(document.activeElement?.dataset.day==='2026-11-30' && count===app.vault.getFiles().length,'calendar arrows cross a month without creating files');
    panel.go('2016-01','2016-01-03');
    await nextFrame();
    const index = root.querySelector('.diary-index').getBoundingClientRect();
    const row = pressed().getBoundingClientRect();
    check(row.top>=index.top && row.bottom<=index.bottom,'directory follows selected day across ten years');
    panel.go('2026-12');
    button('收起月历').click();
    check(getComputedStyle(grid()).display==='none','calendar collapses');
    button('上一篇').click();
    check(pressed().dataset.day==='2026-12-21' && grid().hidden,'keep reading mode across entries');
    button('下一篇').click();
    for (const width of [320,480,664,820,1100]) {
      root.style.width=width+'px';
      check(root.scrollWidth<=root.clientWidth+1,'fits width '+width);
    }
    root.style.removeProperty('width');
    return checked;
  })()`);
  console.log(checks);
  await capture('reading');
  await click('目录视图');
  await capture('directory');
  await click('时间线视图');
  await capture('timeline');
  const streamChecks = await c.evaluate(`(async()=>{
    const errors = [];
    const onError = e => errors.push(e.message);
    window.addEventListener('error',onError);
    const next = () => new Promise((resolve,reject)=>{
      const timeout = setTimeout(()=>reject(Error('No layout frame, hidden='+document.hidden)),5000);
      requestAnimationFrame(()=>requestAnimationFrame(()=>{clearTimeout(timeout);setTimeout(resolve,180);}));
    });
    const click = label => root.querySelector('button[aria-label="'+label+'"]').click();
    const check = (ok,label) => { if (!ok) throw Error(label+' '+JSON.stringify([errors,periods(),month(),body().scrollTop,body().clientHeight,body().scrollHeight,root.querySelector('.diary-layout').dataset.mode,root.querySelector('.diary-timeline').offsetHeight])); };
    const month = () => root.querySelector('input[type=month]').value;
    const body = () => root.querySelector('.diary-main');
    const periods = () => [...root.querySelectorAll('[data-period]')].map(b=>b.dataset.period);
    for (const mode of ['目录视图','时间线视图']) {
      click(mode);
      panel.go('2024-06');
      await next();
      const main = body();
      const bounds = main.getBoundingClientRect();
      check(periods().includes('2024-07') && periods().includes('2024-06'),mode+' preload newer month');
      check(periods().length < 12,mode+' avoid loading whole archive');
      check(main.scrollHeight>main.clientHeight && bounds.bottom>=root.getBoundingClientRect().bottom-parseFloat(getComputedStyle(root).paddingBottom)-1,mode+' full pane');
      check(month()==='2024-06',mode+' retain initial month '+month());
      main.scrollTop=0;
      await next();
      check(month()==='2024-07' && periods().includes('2024-08'),mode+' upward continuation '+month());
      main.scrollTop=main.scrollHeight;
      await next();
      check(periods().includes('2024-05'),mode+' downward continuation');
      const row=root.querySelector('[data-entry-day="2024-05-25"]');
      row.scrollIntoView({block:'start'});
      await next();
      check(month()==='2024-05',mode+' sync visible month '+month());
      check(new Set(periods()).size===periods().length && !root.querySelector('.diary-more'),mode+' no duplicates or buttons');
      const before=row.getBoundingClientRect().top;
      click('全文');
      const instant = row.getBoundingClientRect().top;
      await next();
      check(Math.abs(row.getBoundingClientRect().top-before)<5,mode+' keep anchor on density change '+[before,instant,row.getBoundingClientRect().top]);
      const input=root.querySelector('.diary-search input');
      input.value='2024-05-25';
      input.dispatchEvent(new Event('input'));
      await next();
      check(root.querySelectorAll('.diary-result').length===1,mode+' search visible month');
      input.value='';
      input.dispatchEvent(new Event('input'));
      await next();
      check(Math.abs(row.getBoundingClientRect().top-before)<5,mode+' keep anchor after search');
      click('摘要');
    }
    panel.go('2026-12');
    await next();
    window.removeEventListener('error',onError);
    return periods();
  })()`);
  console.log('Bidirectional continuous review passed',streamChecks);
  await click('单篇阅读');
  await c.evaluate(`(()=>{
    window.addedTabs = 0;
    window.tabWatcher = new MutationObserver(changes => {
      for (const change of changes) for (const n of change.addedNodes)
        if(n.matches?.('.workspace-tab-header')) window.addedTabs++;
    });
    tabWatcher.observe(document.body,{childList:true,subtree:true});
  })()`);
  const edit = async (selector,offset,insert) => {
    const point = await c.evaluate(`(()=>{
      const el=root.querySelector(${JSON.stringify(selector)});
      el.scrollIntoView({block:'center'});
      if (!el.textContent) {
        const rect=el.getBoundingClientRect();
        return {x:rect.left+40,y:rect.bottom-20};
      }
      const range=document.createRange();
      range.setStart(el.firstChild,${offset});
      range.setEnd(el.firstChild,${offset+1});
      const rect=range.getBoundingClientRect();
      return {x:rect.left+1,y:rect.top+rect.height/2};
    })()`);
    for (const type of ['mousePressed','mouseReleased'])
      await c.send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
    await waitFor(()=>c.evaluate("!!root.querySelector('.diary-inline:not(:read-only),.diary-native .cm-content')"),{timeout:3000,message:'click to edit '+selector});
    const body = selector.endsWith('.diary-body');
    assert.deepEqual(await c.evaluate(`(()=>{
      const ed = app.workspace.activeEditor?.editor;
      return [!!document.activeElement.closest('.diary-native'),ed?.hasFocus() ? ed.posToOffset(ed.getCursor()) : document.activeElement.selectionStart,app.workspace.activeLeaf.view===panel];
    })()`),[body,offset,true]);
    if (selector==='.diary-entry[open] .diary-body') {
      assert.ok(await c.evaluate(`document.activeElement.clientHeight >= document.activeElement.parentElement.clientHeight - 10`),
        'the editor fills the available writing area');
    }
    await c.send('Input.insertText',{text:insert});
    assert.ok(await c.evaluate('document.activeElement.scrollHeight <= document.activeElement.clientHeight + 1'),
      'grow the inline editor without clipping text');
    await c.evaluate("document.activeElement.blur()");
    await waitFor(()=>c.evaluate(`!root.querySelector('.diary-native') && !app.workspace.getLeavesOfType('markdown').some(l=>
      l.view.file?.basename===root.querySelector(${JSON.stringify(selector)}).closest('details').dataset.entryDay)`),{timeout:4000});
  };
  await edit('.diary-entry[open] .diary-body',3,'临时\n\n');
  const readDay = () => c.evaluate("app.vault.read(app.vault.getFileByPath('History/2026-12-23.md'))");
  assert.ok((await readDay()).startsWith('# 忘带的耳机\n\n傍晚沿临时\n\n着河边'));

  for (const mode of ['目录视图','时间线视图']) {
    await click(mode);
    await click('2026-12-21');
    assert.equal(await c.evaluate(`root.querySelector('.diary-segment [aria-pressed=true]').textContent`),mode);
    assert.ok(await c.evaluate(`root.querySelector('[data-entry-day="2026-12-21"]').open`));
    for (const option of ['仅标题','全文','摘要']) {
      await click(option);
      const result = await c.evaluate(`(()=>{
        const entry = root.querySelector('.diary-entry');
        if (entry.querySelectorAll('button').length!==1 || entry.querySelector('summary button')?.textContent!=='原文')
          throw Error('Expected only the original link on the heading');
        const excerpt = getComputedStyle(entry.querySelector('.diary-excerpt')).display !== 'none';
        const fits = [320,460,730,960].every(width=>{
          root.style.width=width+'px';
          return root.scrollWidth<=root.clientWidth+1;
        });
        root.style.removeProperty('width');
        return {open:entry.open,excerpt,fits};
      })()`);
      assert.deepEqual(result,{open:option==='全文',excerpt:option==='摘要',fits:true});
    }
  }
  await click('目录视图');
  await click('全文');
  await edit('.diary-entry .diary-body',1,'早');
  assert.ok((await readDay()).includes('傍早晚沿临时'));
  await click('时间线视图');
  await edit('.diary-entry .diary-title',2,'了');
  assert.ok((await readDay()).startsWith('# 忘带了的耳机\n\n傍早晚沿临时'));
  assert.equal(await c.evaluate("!!root.querySelector('.diary-more')"),false);
  await waitFor(()=>c.evaluate(`root.querySelector('[data-period="2025-12"]')?.textContent.includes('历史记录 2025-12-01')`),{timeout:5000});
  await click('全文');
  assert.ok(await c.evaluate("root.querySelectorAll('.diary-entry[open]').length>=39"));
  await c.evaluate(`root.querySelector('details[data-month="2025-12"]').open=true`);
  await waitFor(()=>c.evaluate(`!!root.querySelector('button[aria-label="2025-12-31"]')`),{timeout:3000});
  await click('2025-12-31');
  assert.ok(await c.evaluate("root.querySelectorAll('.diary-entry[open]').length>=39"));
  await edit('[data-period="2025-12"] .diary-body',2,'更早的');
  assert.ok(await c.evaluate(`root.querySelector('[data-period="2025-12"] .diary-body').textContent==='测试更早的正文'`));
  await c.evaluate("root.querySelector('.diary-main').scrollTop=0");
  await waitFor(()=>c.evaluate("root.querySelector('input[type=month]').value==='2026-12'"),{timeout:3000});
  await c.evaluate("root.querySelector('.diary-entry summary').dispatchEvent(new MouseEvent('contextmenu',{view:window,button:2,cancelable:true,bubbles:true,clientX:350,clientY:200}))");
  await waitFor(()=>c.evaluate("[...document.querySelectorAll('.menu-item')].some(i=>i.textContent.includes('删除日记'))"),{timeout:3000});
  await c.evaluate("[...document.querySelectorAll('.menu-item')].find(i=>i.textContent.includes('删除日记')).click()");
  await waitFor(()=>c.evaluate("!!activeDocument.querySelector('.diary-trash')"),{timeout:3000});
  await c.evaluate("activeDocument.querySelector('.diary-trash button').click()");
  assert.equal(await c.evaluate("tabWatcher.disconnect(); addedTabs"),0,'no temporary tabs during plain review and editing');
  await c.evaluate("root.querySelector('.diary-entry .diary-original').click()");
  await waitFor(()=>c.evaluate("app.workspace.getActiveFile()?.basename==='2026-12-23'"),{timeout:3000});
  assert.equal(await c.evaluate("root.querySelector('.diary-entry').open"),true);
  await waitFor(()=>c.evaluate("app.workspace.activeLeaf.view.editor?.getValue().includes('忘带了的耳机')"),{timeout:3000});
  await c.evaluate('app.workspace.activeLeaf.detach()');
  await c.evaluate('app.workspace.revealLeaf(panel.leaf)');
  await c.evaluate('app.workspace.setActiveLeaf(panel.leaf)');
  await click('单篇阅读');
  assert.equal(await c.evaluate("root.querySelectorAll('.diary-entry:not([hidden])').length"),1);
  await click('删除日记');
  await waitFor(()=>c.evaluate("!!activeDocument.querySelector('.diary-trash')"),{timeout:4000});
  await c.evaluate("activeDocument.querySelector('.diary-trash button').click()");

  await c.evaluate(`root.querySelector('button[aria-label="全年"]').click()`);
  await capture('year');
  const matched = await c.evaluate(`(async()=>{
    const button = label => root.querySelector('button[aria-label="'+label+'"]');
    button('返回月历').click();
    button('展开月历').click();
    root.style.width='320px';
    if (root.scrollWidth>root.clientWidth+1) throw Error('Expanded calendar overflow');
    root.style.removeProperty('width');
    button('跨月搜索').click();
    const fields = root.querySelectorAll('.diary-range input[type="month"]');
    fields[0].value='2016-01';
    fields[0].dispatchEvent(new Event('input'));
    const input = root.querySelector('.diary-range input[type="search"]');
    input.value='历史记录 2024-02';
    input.dispatchEvent(new Event('input'));
    root.querySelector('.diary-range .mod-cta').click();
    for (let i=0;i<300;i++) {
      if(root.querySelector('.diary-range-status').textContent.includes('点击结果')) break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    return {status:root.querySelector('.diary-range-status').textContent, count:root.querySelectorAll('.diary-result').length};
  })()`);
  console.log(matched);
  assert.equal(matched.count,29);
  assert.match(matched.status,/3661/);

  await c.evaluate(`(async()=>{
    await app.vault.modify(app.vault.getFileByPath('History/2026-12-02.md'),'# ');
    panel.go('2026-12','2026-12-02');
  })()`);
  await waitFor(()=>c.evaluate("!!root.querySelector('.diary-entry[open][data-ready] .diary-body:empty')"),{timeout:4000});
  await capture('blank');
  await waitFor(()=>c.evaluate("root.querySelector('.diary-entry[open] .diary-body')?.clientHeight>200"),{timeout:3000,message:'room to write in an empty entry'});
  const longNote = '今天的记录。\n'.repeat(50)+'最后一行';
  await edit('.diary-entry[open] .diary-body',0,longNote);
  assert.ok((await c.evaluate("app.vault.read(app.vault.getFileByPath('History/2026-12-02.md'))")).endsWith(longNote));
  await c.evaluate("root.querySelector('.diary-entry[open] .diary-body').scrollIntoView({block:'end',behavior:'instant'})");
  await capture('long');
  const scroll = await c.evaluate(`(()=>{
    const body = root.querySelector('.diary-entry[open] .diary-body');
    return {scrollTop:root.scrollTop,height:root.scrollHeight,bodyHeight:body.offsetHeight,last:body.getBoundingClientRect().bottom,limit:root.getBoundingClientRect().bottom};
  })()`);
  console.log(scroll);
  assert.ok(scroll.scrollTop > 0 && scroll.last <= scroll.limit+1,'the last line of a long note is reachable');
  // Use Obsidian's real slash-command core plugin in this disposable profile.
  await c.evaluate(`(async()=>{
    await app.internalPlugins.plugins['slash-command'].enable();
    root.querySelector('.diary-entry[open] .diary-body').click();
  })()`);
  await waitFor(()=>c.evaluate("!!document.activeElement.closest('.diary-native')"),{timeout:4000});
  const enter = async () => {
    for (const type of ['keyDown','keyUp'])
      await c.send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  };
  const value = () => c.evaluate('app.workspace.activeEditor.editor.getValue()');
  await c.send('Input.insertText',{text:'\n- 一行'});
  await enter();
  assert.equal(await value(),longNote+'\n- 一行\n- ');
  await enter();
  const name = await c.evaluate("app.commands.commands['editor:toggle-checklist-status'].name");
  await c.send('Input.insertText',{text:'/'});
  await waitFor(()=>c.evaluate("!!document.querySelector('.suggestion-item')"),{timeout:3000,message:'slash menu'});
  await c.send('Input.insertText',{text:name});
  await waitFor(()=>c.evaluate(`document.querySelector('.suggestion-item')?.textContent.includes(${JSON.stringify(name)})`),{timeout:3000,message:'slash task command'});
  await enter();
  const expected = longNote+'\n- 一行\n- [ ] ';
  assert.equal(await value(),expected);
  await c.evaluate('document.activeElement.blur()');
  await waitFor(()=>c.evaluate(`app.vault.read(app.vault.getFileByPath('History/2026-12-02.md')).then(text=>text.endsWith(${JSON.stringify(expected)}))`),{timeout:4000});
  console.log('Native list continuation and slash command saved',name);
  await click('时间线视图');
  await click('摘要');
  await waitFor(()=>c.evaluate("!!root.querySelector('[data-entry-day=\"2026-12-02\"] .diary-excerpt.is-long')"),{timeout:4000});
  const checksLong = await c.evaluate(`(async()=>{
    const next = () => new Promise(resolve=>setTimeout(resolve,120));
    const item = day => root.querySelector('[data-entry-day="2026-12-'+day+'"]');
    const main = root.querySelector('.diary-main');
    const long = item('02');
    const excerpt = long.querySelector('.diary-excerpt');
    const line = parseFloat(getComputedStyle(excerpt).lineHeight);
    const six = Math.abs(excerpt.clientHeight - 6*line)<1;
    const short = item('06').querySelector('.diary-excerpt > span');
    short.setText(Array(6).fill('短行').join('\\n'));
    await next();
    const fits = !short.parentElement.hasClass('is-long') && short.clientHeight===short.parentElement.clientHeight;
    short.append('\\n第七行');
    await next();
    const folds = short.parentElement.hasClass('is-long');
    const date = root.querySelector('.diary-mini-days [data-day="2026-12-06"]');
    const navigatorVisible = date.offsetWidth > 0 && root.querySelector('.diary-divider').offsetWidth > 0;
    date.click();
    await next();
    long.querySelector('.diary-expand').click();
    await next();
    const both = long.open && item('06').open;
    main.scrollTop += long.getBoundingClientRect().top-main.getBoundingClientRect().top+300;
    await next();
    const stamp = long.previousElementSibling;
    const offset = el => el.getBoundingClientRect().top-main.getBoundingClientRect().top;
    const pinned = offset(stamp)>=34 && offset(stamp)<65 && offset(long)<-200;
    const follows = root.querySelector('.diary-row[aria-pressed=true]')?.dataset.day==='2026-12-02';
    stamp.click();
    await next();
    const returned = !long.open && item('06').open && offset(long)>=30 && offset(long)<50;
    return {six,fits,folds,navigatorVisible,both,pinned,follows,returned};
  })()`);
  console.log('Timeline excerpts and dates',checksLong);
  assert.ok(Object.values(checksLong).every(Boolean));
  return chosen;
}
