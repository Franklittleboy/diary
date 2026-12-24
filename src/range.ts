import type { TFile } from 'obsidian';
import type Diary from './main.ts';
import { firstTitle, preview } from './note.ts';
import { isDate, searchPlan, shift } from './dates.ts';
import { addMatch, searchBox } from './search.ts';

export function rangeSearch(el: HTMLElement, diary: Diary, month: string, initial: string,
  field: string, signal: AbortSignal, hide: () => void, choose: (day: string) => void) {
  const panel = el.createDiv('diary-range');
  const dates = panel.createDiv('diary-range-dates');
  const picker = (label: string,value: string) => {
    const owner = dates.createEl('label',{text:label});
    return owner.createEl('input',{type:'month',value,attr:{'aria-label':label}});
  };
  const from = picker('起始月份',shift(month,-2));
  const to = picker('结束月份',month);
  const controls = panel.createDiv('diary-range-actions');
  const {scope,input} = searchBox(controls,'跨月关键词');
  input.placeholder = '输入关键词';
  input.value = initial;
  scope.value = field;
  const start = controls.createEl('button',{text:'开始搜索',cls:'mod-cta'});
  const reset = controls.createEl('button',{text:'清空'});
  const info = panel.createDiv('diary-muted');
  const status = panel.createDiv({cls:'diary-range-status',attr:{role:'status'}});
  const list = panel.createDiv('diary-range-results');
  let task: AbortController | undefined;
  let available = false;
  const busy = (running: boolean) => {
    from.disabled = to.disabled = input.disabled = scope.disabled = start.disabled = running;
    list.inert = running;
    reset.setText(running ? '取消搜索' : '清空');
  };
  const clear = () => {
    task?.abort();
    task = undefined;
    list.empty();
    status.empty();
    busy(false);
  };
  const plan = () => {
    if (!isDate(from.value+'-01') || !isDate(to.value+'-01') || from.value > to.value) {
      info.setText('请选择有效的月份，起始月份不能晚于结束月份。');
      return;
    }
    const {files,duplicates,blocked} = searchPlan(diary.scan().days,from.value,to.value,diary.config.encrypted);
    const notes = [files.length ? '可搜索 ' + files.length + ' 篇' : '这段时间没有可搜索的日记'];
    if (duplicates) notes.push('跳过 ' + duplicates + ' 个重复日期');
    if (blocked) notes.push('跳过 ' + blocked + ' 篇未加密日记');
    if (files.some(f => f.extension !== 'md')) notes.push('加密日记由 Meld 解锁');
    info.setText(notes.join(' · '));
    return files;
  };
  const update = () => {
    clear();
    available = !!plan()?.length;
    start.disabled = !available || !input.value.trim();
  };
  const cancel = () => {
    input.value = '';
    update();
    input.focus();
  };
  signal.addEventListener('abort',() => { input.value = ''; clear(); },{once:true});
  reset.onclick = cancel;
  from.oninput = to.oninput = scope.onchange = update;
  input.oninput = () => {
    if (task) clear();
    start.disabled = !input.value.trim() || !available;
  };
  panel.onkeydown = e => {
    if (e.isComposing) return;
    if (e.key === 'Escape') cancel();
    if (e.target === input && e.key === 'Enter') start.click();
  };
  start.onclick = () => diary.run(async () => {
    const term = input.value.trim().toLowerCase();
    const files = plan();
    if (!term || !files?.length || signal.aborted) return;
    clear();
    const run = task = new AbortController();
    busy(true);
    let scanned = 0, hits = 0;
    const groups = new Map<string,HTMLDetailsElement>();
    const progress = () => status.setText('已读取 ' + scanned + '/' + files.length + ' 篇 · 找到 ' + hits + ' 篇');
    const display = (file: TFile, text: string, title: string) => {
      if (run.signal.aborted) return;
      const day = file.basename;
      addMatch(() => {
        hits++;
        const key = day.slice(0,7);
        let group = groups.get(key);
        if (!group) {
          group = list.createEl('details');
          group.open = true;
          group.createEl('summary',{text:key.replace('-',' 年 ') + ' 月'});
          groups.set(key,group);
        }
        return group;
      },day,title,preview(text),scope.value,term,() => {
        if (!run.signal.aborted) choose(day);
      });
      scanned++;
      progress();
    };
    progress();
    try {
      const encrypted = files.filter(f => f.extension !== 'md');
      if (encrypted.length) await diary.api().review(el,encrypted,run.signal,display,hide,false);
      for (const file of files) {
        if (run.signal.aborted) return;
        if (file.extension !== 'md') continue;
        const text = await diary.app.vault.read(file);
        if (run.signal.aborted) return;
        display(file,text,firstTitle(text));
      }
      if (run.signal.aborted) return;
      // Mixed folders can contain both ordinary and encrypted entries.
      for (const key of [...groups.keys()].sort().reverse()) {
        const group = groups.get(key)!;
        list.append(group);
        const rows = [...group.querySelectorAll('button')];
        group.append(...rows.sort((a,b) => b.dataset.date!.localeCompare(a.dataset.date!)));
      }
      if (!hits) status.setText('已读取 ' + scanned + ' 篇 · 没有匹配的日记');
      else status.setText(status.textContent + ' · 点击结果在回顾中阅读');
      busy(false);
    } catch (error) {
      if (run.signal.aborted) return;
      clear();
      status.setText('搜索中断，请检查文件和加密插件后重试。');
      throw error;
    }
  });
  update();
  input.focus();
}
