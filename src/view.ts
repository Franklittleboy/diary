import { ItemView, Menu, setIcon, TFile, WorkspaceLeaf } from 'obsidian';
import type Diary from './main.ts';
import { firstTitle, preview } from './note.ts';
import { monthStream } from './stream.ts';
import { directoryDivider } from './divider.ts';
import { editInline } from './inline.ts';
import { monthGrid, moveDay, pad, shift, today } from './dates.ts';
import { monthSearch } from './search.ts';
import { rangeSearch } from './range.ts';
import { yearCalendar } from './year.ts';
import { pickDate } from './archive.ts';

export const CALENDAR = 'diary-calendar';
export const REVIEW = 'diary-review';

function button(parent: HTMLElement, label: string, fn: () => void, icon?: string) {
  const b = parent.createEl('button', {attr:{'aria-label':label}, cls:'diary-button'});
  if (icon) setIcon(b, icon);
  else b.setText(label);
  b.onclick = fn;
  return b;
}

function prefixIcon(button: HTMLElement, name: string) {
  const icon = button.createSpan();
  setIcon(icon,name);
  button.prepend(icon);
}

export class DiaryView extends ItemView {
  private month = today().slice(0, 7);
  private year?: number;
  private session?: AbortController;
  private resumeRead?: () => void;
  private resumeHistory?: () => void;
  private titleSlots = new Map<TFile, HTMLElement[]>();
  private selected = '';
  private mode: 'single' | 'directory' | 'timeline' = 'single';
  private density: 'titles' | 'excerpt' | 'full' = 'excerpt';
  private compact = false;
  private concealed = false;
  private expanded = new Set<string>([this.month]);

  constructor(leaf: WorkspaceLeaf, private diary: Diary, private kind: string) { super(leaf); }
  getViewType() { return this.kind; }
  getDisplayText() { return this.kind === CALENDAR ? '日记月历' : '日记回顾'; }
  getIcon() { return this.kind === CALENDAR ? 'calendar-days' : 'book-open'; }
  async onOpen() {
    const events = new AbortController();
    this.register(() => events.abort());
    this.diary.observeDiary(this.contentEl,events.signal);
    this.render();
  }
  async onClose() {
    this.session?.abort();
    this.resumeRead = undefined;
    this.resumeHistory = undefined;
    this.titleSlots.clear();
    this.contentEl.empty();
  }

  resume() {
    if (!this.concealed && this.diary.canResume) {
      this.resumeRead?.();
      this.resumeShared();
    }
  }

  resumeShared() {
    if (!this.concealed && this.diary.canResume) this.resumeHistory?.();
  }

  showTitle(file: TFile, title: string) {
    for (const slot of this.titleSlots.get(file) ?? []) slot.setText(title || '无标题');
  }

  go(month: string, selected = '') {
    this.contentEl.scrollTop = 0;
    this.year = undefined;
    this.month = month;
    this.selected = selected;
    this.expanded = new Set([month]);
    this.render(!this.concealed && this.diary.canResume,!!selected);
  }

  private showYear(year: number) {
    this.year = year;
    this.render(this.diary.canResume);
  }

  private showRange(hasEncrypted: boolean) {
    const el = this.contentEl;
    const term = el.querySelector<HTMLInputElement>('.diary-search input')?.value ?? '';
    const scope = el.querySelector<HTMLSelectElement>('.diary-search select')?.value ?? 'all';
    this.resumeRead = undefined;
    this.resumeHistory = undefined;
    this.titleSlots.clear();
    this.session?.abort();
    const session = this.session = new AbortController();
    el.empty();
    el.scrollTop = 0;
    const top = el.createDiv('diary-top diary-range-top');
    top.createEl('strong',{text:'跨月搜索'});
    button(top,'返回月历',() => this.go(this.month,this.selected)).addClass('diary-link');
    if (hasEncrypted) {
      button(top,'锁定回顾和所有 Meld 加密笔记',() => this.diary.run(async () => this.diary.lock()),'lock');
      // Clear a typed query on idle even before a search has been submitted.
      void this.diary.run(() => this.diary.api().review(el,[],session.signal,() => {},() => this.render(),false));
    }
    if (session.signal.aborted) return;
    rangeSearch(el,this.diary,this.month,term,scope,session.signal,() => this.render(),day => {
      this.go(day.slice(0,7),day);
    });
  }

  render(resume = false, focusDay = false) {
    this.resumeRead = undefined;
    this.resumeHistory = undefined;
    this.titleSlots.clear();
    this.session?.abort();
    const session = this.session = new AbortController();
    const {contentEl: el, diary: d, month} = this;
    const {days, plain, undated} = d.scan();
    const all = [...days.keys()].sort().reverse();
    el.empty();
    el.addClass('diary-shell');
    const top = el.createDiv('diary-top');
    if (this.year !== undefined) {
      const year = this.year;
      const currentYear = new Date().getFullYear();
      const years = new Set([year, currentYear, ...all.map(day => Number(day.slice(0,4)))]);
      top.addClass('diary-year-top');
      button(top,'上一年',() => this.showYear(year-1),'chevron-left').disabled = year <= 1000;
      const select = top.createEl('select',{cls:'dropdown',attr:{'aria-label':'跳转到年份'}});
      for (const y of [...years].sort((a,b) => b-a))
        select.createEl('option',{value:String(y),text:y + ' 年'});
      select.value = String(year);
      select.onchange = () => this.showYear(Number(select.value));
      button(top,'下一年',() => this.showYear(year+1),'chevron-right').disabled = year >= 9999;
      button(top,'今年',() => this.showYear(currentYear));
      button(top,'返回月历',() => this.go(month,this.selected)).addClass('diary-back');
      if (all.some(day => days.get(day)!.some(f => f.extension !== 'md')))
        button(top,'锁定回顾和所有 Meld 加密笔记',() => d.run(async () => d.lock()),'lock');
      yearCalendar(el,year,new Set(all),this.selected,(key,day) => {
        if (day && !days.has(day)) this.mode = 'single';
        this.go(key,day);
      });
      el.scrollTop = 0;
      if (resume) void d.run(async () => {
        // Stay on Meld's idle timer without opening any files.
        const api = d.api();
        await api.review(el,[],session.signal,() => {},() => this.render(),true);
      });
      return;
    }
    const months = [...new Set(all.map(day => day.slice(0,7)))];
    if (this.mode !== 'single' && months.length && !months.includes(month)) {
      this.go(months.find(key => key < month) ?? months[months.length-1]);
      return;
    }
    const dates = all.filter(day => day.startsWith(month));
    const review = this.kind === REVIEW;
    const current = today();
    if (!this.selected) this.selected = dates[0] ?? (current.startsWith(month) ? current : month + '-01');
    const onArchived = (day: string) => {
      if (this.leaf.view !== this) return;
      this.mode = 'single';
      this.go(day.slice(0,7),day);
    };
    const open = (day: string) => d.run(() => d.openDay(day,onArchived));
    const locate = (day: string) => {
      search?.clear();
      const key = day.slice(0,7);
      const entry = entries.get(day);
      if (this.mode === 'single' || !days.has(day)) return choose(day);
      if (!entry || (key !== month && entry.hasAttribute('data-unavailable'))) return this.go(key,day);
      this.selected = day;
      entry.open = true;
      focusMonth(key);
      entry.querySelector('summary')?.scrollIntoView({block:'start'});
      markDay();
    };
    const choose = (day: string) => {
      if (!review) return open(day);
      search?.clear();
      this.mode = 'single';
      const key = day.slice(0,7);
      if (key !== month) this.go(key, day);
      else {
        this.selected = day;
        this.month = month;
        if (days.has(day) && monthGroup) monthGroup.open = true;
        updatePage();
      }
      const bar = el.querySelector('.diary-timeline');
      if (bar) {
        const top = bar.getBoundingClientRect().top - el.getBoundingClientRect().top;
        if (top < 0 || top > el.clientHeight - 150) bar.scrollIntoView({block:'start'});
      }
    };
    top.addClass('diary-month-top');
    const navigation = top.createDiv('diary-month-nav');
    const step = (delta: number) => {
      if (this.mode === 'single' || !months.length) return this.go(shift(this.month,delta));
      const key = months[months.indexOf(this.month)-delta];
      if (key) jumpMonth(key);
    };
    const prevMonth = button(navigation, '上个月', () => step(-1), 'chevron-left');
    const select = navigation.createEl('input', {type:'month',value:month,attr:{
      min:'1000-01',max:'9999-12','aria-label':'跳转到月份'
    }});
    select.onchange = () => { if (/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(select.value)) jumpMonth(select.value); else select.value = this.month; };
    const nextMonth = button(navigation, '下个月', () => step(1), 'chevron-right');
    const syncMonth = () => {
      const continuous = this.mode !== 'single' && months.length > 0;
      prevMonth.disabled = this.month === (continuous ? months[months.length-1] : '1000-01');
      nextMonth.disabled = this.month === (continuous ? months[0] : '9999-12');
      select.value = this.month;
    };
    syncMonth();
    button(navigation, '今天', () => review ? locate(today()) : this.go(today().slice(0, 7)));
    if (review) button(navigation,'全年',() => this.showYear(Number(this.month.slice(0,4)))).addClass('diary-link');
    const switches = review ? el.createDiv('diary-switches') : null;
    const modes = switches?.createDiv({cls:'diary-segment',attr:{role:'group','aria-label':'回顾视图'}});
    const density = switches?.createDiv('diary-density');
    const layout = el.createDiv('diary-layout');
    const main = layout.createDiv('diary-main');
    const grid = main.createDiv('diary-grid');
    grid.hidden = this.compact || this.mode !== 'single';
    grid.onkeydown = event => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return;
      const next = moveDay((event.target as HTMLElement).dataset.day ?? '',event.key);
      if (!next) return;
      event.preventDefault();
      if (!next.startsWith(month)) this.go(next.slice(0,7));
      el.querySelector<HTMLButtonElement>('.diary-grid [data-day="'+next+'"]')?.focus();
    };
    grid.addEventListener('focusin',event => {
      const target = event.target as HTMLElement;
      if (!target.dataset.day) return;
      const previous = grid.querySelector<HTMLButtonElement>('[tabindex="0"]');
      if (previous && previous !== target) previous.tabIndex = -1;
      target.tabIndex = 0;
    });
    for (const w of '一二三四五六日') grid.createSpan({text:w});
    const {offset,count} = monthGrid(month);
    for (let i = 0; i < offset; i++) grid.createSpan();
    const titles = new Map<string, HTMLElement[]>();
    const bodies = new Map<string, HTMLElement>();
    const entries = new Map<string, HTMLDetailsElement>();
    const addTitle = (parent: HTMLElement, day: string, fallback: string) => {
      const spans = titles.get(day) ?? [];
      spans.push(parent.createSpan({text:fallback, cls:'diary-title'}));
      titles.set(day, spans);
    };
    const fileMenu = (target: HTMLElement, day: string) => {
      const files = days.get(day);
      if (!files || this.concealed) return;
      target.oncontextmenu = event => {
        event.preventDefault();
        if (session.signal.aborted) return;
        const menu = new Menu();
        if (files.length === 1) {
          menu.addItem(item => item.setIcon('file-text').setTitle('打开原文')
            .onClick(() => d.run(() => d.openFile(files[0]))));
          menu.addItem(item => item.setIcon('trash-2').setTitle('删除日记')
            .onClick(() => { if (!session.signal.aborted) d.requestDelete(files[0]); }));
        } else menu.addItem(item => item.setTitle('查看这 ' + files.length + ' 份日记').onClick(() => open(day)));
        menu.showAtMouseEvent(event);
      };
    };
    for (let n=1; n<=count; n++) {
      const day = month + '-' + pad(n);
      const countForDay = days.get(day)?.length ?? 0;
      const has = countForDay > 0;
      const action = review ? (has ? ' 回顾日记' : ' 无日记') : (has ? ' 打开日记' : ' 新建日记');
      const cell = button(grid, day + action, () => choose(day));
      cell.dataset.day = day;
      cell.tabIndex = day === this.selected ? 0 : -1;
      cell.empty();
      cell.createSpan({text:String(n)});
      if (day === current) cell.setAttribute('aria-current','date');
      if (has) {
        fileMenu(cell,day);
        cell.addClass('diary-has');
        if (countForDay > 1) {
          cell.addClass('diary-conflict');
          cell.setAttribute('aria-label',day + ' · ' + countForDay + ' 份日记');
          cell.createSpan({cls:'diary-title',text:countForDay + ' 份'});
        } else addTitle(cell, day, '');
      }
    }
    const tools = (switches ?? main).createDiv('diary-tools');
    const countLabel = tools.createSpan({text:'本月 ' + dates.length + ' 天'});
    if (review) {
      const toggle = button(tools,'收起月历',() => {
        this.compact = !this.compact;
        syncGrid();
      });
      const syncGrid = () => {
        grid.hidden = this.compact || this.mode !== 'single';
        const label = this.compact ? '展开月历' : '收起月历';
        toggle.setText(label);
        toggle.setAttribute('aria-label',label);
        toggle.setAttribute('aria-expanded',String(!this.compact));
      };
      toggle.addClass('diary-calendar-toggle');
      syncGrid();
    }
    if (!review) button(tools, '写今天', () => open(today())).addClass('diary-primary');
    if (this.kind === CALENDAR)
      button(tools, '回顾', () => d.run(() => d.show(REVIEW, month)));
    if (d.config.encrypted && plain.length) main.createDiv({cls:'diary-warning',text:'目录中有 ' + plain.length + ' 个明文文件，请在 diary 设置中检查。'});

    const encrypted: TFile[] = [];
    const timeline = review ? main.createDiv('diary-timeline') : null;
    const nav = timeline?.createDiv('diary-page-bar');
    const anniversaries = timeline?.createDiv('diary-anniversaries');
    const blocks = new Map<string,HTMLElement>();
    const jumpMonth = (key: string) => {
      const block = blocks.get(key);
      if (!block || this.mode === 'single') return this.go(key);
      search?.clear();
      this.selected = groups.get(key)![0];
      block.scrollIntoView({block:'start'});
      focusMonth(key);
      markDay();
    };
    // Measure the uncut text against its six-line viewport, including after a divider drag.
    const excerpts = new ResizeObserver(changes => {
      if (session.signal.aborted || this.mode !== 'timeline') return;
      for (const {target,contentRect} of changes) {
        if (!contentRect.height) continue;
        const clip = target.parentElement!;
        clip.toggleClass('is-long',contentRect.height > clip.clientHeight + 1);
      }
    });
    session.signal.addEventListener('abort',() => excerpts.disconnect(),{once:true});
    const createEntry = (parent: HTMLElement,file: TFile) => {
      const day = file.basename;
      const stop = parent.createDiv('diary-stop');
      const weekday = '周' + '日一二三四五六'[new Date(day + 'T12:00:00').getDay()];
      const stamp = button(stop,day + ' ' + weekday + ' 展开或收起',() => {
        const returnToHeading = entry.open && entry.getBoundingClientRect().top < main.getBoundingClientRect().top + 34;
        entry.open = !entry.open;
        if (returnToHeading) stop.scrollIntoView({block:'start'});
      });
      stamp.addClass('diary-stamp');
      stamp.empty();
      stamp.createSpan({text:day.slice(-2)});
      stamp.createSpan({text:weekday});
      fileMenu(stamp,day);
      const entry = stop.createEl('details',{cls:'diary-entry'});
      entry.dataset.entryDay = day;
      const heading = entry.createEl('summary');
      const original = button(heading,'原文',() => d.run(() => d.openFile(file)));
      original.addClass('diary-link','diary-original');
      heading.createSpan({cls:'diary-date',text:day.slice(-2) + ' 日 · ' + weekday,attr:{'aria-label':day + ' ' + weekday}});
      heading.createSpan({cls:'diary-title',text:file.extension === 'md' ? '无标题' : '加密日记'});
      const excerpt = heading.createSpan('diary-excerpt');
      excerpts.observe(excerpt.createSpan());
      heading.createSpan({cls:'diary-expand',text:'展开全文'});
      fileMenu(heading,day);
      entry.createDiv({cls:'diary-body',text:file.extension === 'md' ? '正在读取…' : '点击上方「解锁日记」后可在这里阅读。'});
      return entry;
    };
    const fill = (entry: HTMLDetailsElement, file: TFile, text: string, title: string) => {
      const body = preview(text);
      entry.querySelector('.diary-title')!.setText(title || '无标题');
      entry.querySelector('.diary-body')!.setText(body);
      const excerpt = entry.querySelector<HTMLElement>('.diary-excerpt')!;
      excerpt.removeClass('is-long');
      excerpt.firstElementChild!.setText(body.trimEnd());
      entry.removeAttribute('data-unavailable');
      entry.setAttribute('data-ready','');
      for (const field of entry.querySelectorAll<HTMLElement>('.diary-title,.diary-body')) {
        field.onclick = event => {
          if (!entry.open || session.signal.aborted || event.target !== field) return;
          event.preventDefault();
          void d.run(() => editInline(d,file,field,event,text.replace(/\r\n/g,'\n'),session.signal,updated => {
            const name = firstTitle(updated);
            display(file,updated,name);
          }));
        };
      }
    };
    const display = (file: TFile, text: string, title: string) => {
      if (session.signal.aborted) return;
      const day = file.basename;
      if (review) d.calendarTitle(file,title);
      for (const span of titles.get(day) ?? []) span.setText(title || '无标题');
      const entry = entries.get(day);
      if (entry) fill(entry,file,text,title);
      if (day.startsWith(this.month)) search?.refresh();
    };
    const history = layout.createDiv('diary-history');
    if (review) directoryDivider(this.app,layout,history);
    const mini = review ? history.createDiv('diary-mini') : null;
    const syncMini = () => {
      if (!mini || this.mode !== 'timeline' || mini.dataset.periodKey === this.month) return;
      const key = this.month;
      mini.dataset.periodKey = key;
      mini.empty();
      const bar = mini.createDiv('diary-mini-nav');
      button(bar,'上一个有日记的月份',() => step(-1),'chevron-left').disabled = prevMonth.disabled;
      bar.createEl('strong',{text:key.replace('-','年') + '月'});
      button(bar,'下一个有日记的月份',() => step(1),'chevron-right').disabled = nextMonth.disabled;
      const calendar = mini.createDiv('diary-mini-days');
      for (const w of '一二三四五六日') calendar.createSpan({text:w});
      const {offset,count} = monthGrid(key);
      for (let i=0; i<offset; i++) calendar.createSpan();
      for (let n=1; n<=count; n++) {
        const day = key + '-' + pad(n);
        const cell = button(calendar,'定位到 ' + day,() => locate(day));
        cell.setText(String(n));
        cell.dataset.day = day;
        cell.disabled = !days.has(day);
        if (day === current) cell.setAttribute('aria-current','date');
        if (!cell.disabled) fileMenu(cell,day);
      }
    };
    let reference: TFile | undefined;
    const heading = history.createDiv('diary-directory-bar');
    heading.createEl('h4',{text:'日记目录'});
    let monthGroup: HTMLDetailsElement | undefined;
    const groups = new Map<string, string[]>();
    for (const day of all) {
      const key = day.slice(0, 7);
      const files = days.get(day)!;
      if (!reference && files.length === 1 && files[0].extension !== 'md') reference = files[0];
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(day);
    }
    let jump: HTMLSelectElement | undefined;
    if (review && groups.size) {
      jump = history.createEl('select',{cls:'dropdown diary-jump',attr:{'aria-label':'跳到有日记的月份'}});
      jump.createEl('option',{value:'',text:'按年月跳转'}).disabled = true;
      let year: HTMLOptGroupElement | undefined;
      for (const [key,list] of groups) {
        const label = key.slice(0,4) + ' 年';
        if (year?.label !== label) year = jump.createEl('optgroup',{attr:{label}});
        year.createEl('option',{value:key,text:key + ' · ' + list.length + ' 天'});
      }
      jump.value = groups.has(month) ? month : '';
      jump.onchange = () => jumpMonth(jump!.value);
    }
    const directory = history.createDiv('diary-index');
    if (undated.length && !this.concealed) {
      const group = directory.createEl('details', {cls:'diary-undated'});
      group.createEl('summary',{text:'未归档 · ' + undated.length + ' 篇'});
      group.createDiv({cls:'diary-muted',text:'点文件名查看原文，点「归档」选择日记日期。'});
      for (const file of undated) {
        const name = file.path.slice(d.config.folder.length + 1);
        const item = group.createDiv('diary-undated-item');
        const row = button(item, name, () => d.run(() => d.openFile(file)));
        row.addClass('diary-row');
        row.title = name;
        row.empty();
        row.createSpan({text:name, cls:'diary-title'});
        const archive = button(item,'归档',() => pickDate(d,file,onArchived));
        archive.addClass('diary-link');
        archive.setAttribute('aria-label','归档 ' + name);
        button(item,'删除 ' + name,() => { if (!session.signal.aborted) d.requestDelete(file); },'trash-2').addClass('diary-delete');
      }
    }
    if (!groups.size && !undated.length) history.createDiv({cls:'diary-muted',text:'点选日期开始写日记。'});
    const labelFor = (day: string) => {
      const files = days.get(day)!;
      if (files.length > 1) return files.length + ' 份日记';
      if (this.concealed) return '已隐藏';
      const file = files[0];
      if (file.extension !== 'md') return '加密日记';
      if (d.config.encrypted) return '未加密';
      return this.app.metadataCache.getFileCache(file)?.headings?.find(h => h.level === 1)?.heading || '无标题';
    };

    // Additional months only use an existing Meld session. Queue each file once,
    // even when its directory row and its reading pane appear together.
    const pending = new Set<TFile>();
    let reading = false;
    const drain = async () => {
      if (reading || !d.canResume || session.signal.aborted) return;
      reading = true;
      try {
        const api = d.api();
        while (pending.size && !session.signal.aborted && api.canResume) {
          const file = pending.values().next().value!;
          const day = file.basename;
          if (entries.has(day) || titles.has(day)) {
            let text: string | null = null;
            try { text = await api.cachedPreview(file,session.signal); }
            catch { /* One unavailable file must not interrupt other months. */ }
            if (session.signal.aborted || !api.canResume) return;
            if (text !== null) display(file,text,firstTitle(text));
            else {
              for (const span of titles.get(day) ?? []) span.setText('需单独打开');
              const entry = entries.get(day);
              entry?.setAttribute('data-unavailable','');
              entry?.querySelector('.diary-title')?.setText('需单独打开');
              entry?.querySelector('.diary-body')?.setText('未能读取，请点「原文」检查密码或文件。');
            }
          }
          pending.delete(file);
        }
      } finally { reading = false; }
    };
    const request = (file: TFile) => {
      if (this.concealed || session.signal.aborted || file.extension === 'md') return;
      pending.add(file);
      if (d.canResume) {
        for (const span of titles.get(file.basename) ?? []) span.setText('读取中…');
        const entry = entries.get(file.basename);
        entry?.querySelector('.diary-title')?.setText('读取中…');
        entry?.querySelector('.diary-body')?.setText('读取中…');
      }
      void d.run(drain);
    };
    session.signal.addEventListener('abort',() => pending.clear(),{once:true});

    const addMonth = (key: string, before: boolean) => {
      const list = groups.get(key)!;
      let block: HTMLElement | undefined;
      if (timeline) {
        block = timeline.createDiv('diary-month-block');
        block.dataset.period = key;
        blocks.set(key,block);
        if (before) timeline.prepend(block);
        const bar = block.createDiv('diary-page-bar');
        const label = bar.createEl('strong',{text:key.replace('-','年') + '月'});
        prefixIcon(label,'calendar-days');
        const toggle = (open: boolean) => {
          for (const day of list) {
            const entry = entries.get(day);
            if (entry) entry.open = open;
          }
        };
        button(bar,'展开本月',() => toggle(true));
        button(bar,'收起本月',() => toggle(false));
      }
      for (const day of list) {
        const files = days.get(day)!;
        const file = files[0];
        if (files.length > 1 || (d.config.encrypted && file.extension === 'md')) {
          if (block) {
            const entry = block.createEl('details');
            entries.set(day,entry);
            entry.dataset.entryDay = day;
            entry.createEl('summary',{text:day + ' · ' + labelFor(day)});
            if (files.length > 1) {
              entry.createEl('p',{text:'同一天有多份文件，请逐篇核对。'});
              button(entry,'查看这 ' + files.length + ' 份日记',() => open(day)).addClass('diary-link');
            } else entry.createEl('p',{text:'请先在 diary 设置中加密这篇日记。'});
          }
          continue;
        }
        if (block) {
          const entry = createEntry(block,file);
          entry.open = this.density === 'full';
          entries.set(day,entry);
          bodies.set(day,entry.querySelector<HTMLElement>('.diary-body')!);
        }
        if (file.extension === 'md') {
          if (block) void this.app.vault.read(file).then(text => {
            display(file,text,firstTitle(text));
          }).catch(() => bodies.get(day)?.setText('读取失败，请检查文件权限。'));
        } else if (key === month) encrypted.push(file);
        else request(file);
      }
    };
    // Expanding the whole index should not start decrypting years of offscreen notes.
    const observeRows = new IntersectionObserver(changes => {
      for (const change of changes) {
        if (!change.isIntersecting || session.signal.aborted) continue;
        const row = change.target as HTMLElement;
        if (!directory.contains(row)) continue;
        observeRows.unobserve(row);
        const day = row.dataset.day!;
        if (!entries.has(day)) request(days.get(day)![0]);
      }
    },{root:directory,rootMargin:'300px 0px'});
    session.signal.addEventListener('abort',() => observeRows.disconnect(),{once:true});
    let bulkExpand = false;
    const monthGroups = new Map<string,HTMLDetailsElement>();
    for (const [key,list] of groups) {
      const group = directory.createEl('details');
      monthGroups.set(key,group);
      if (key === month) monthGroup = group;
      group.open = this.expanded.has(key);
      group.dataset.month = key;
      group.createEl('summary',{text:key.replace('-', ' 年 ') + ' 月 · ' + list.length + ' 天'});
      const populate = () => {
        if (session.signal.aborted) return;
        if (key !== month && !group.open) {
          if (group.childElementCount > 1) {
            for (const row of group.querySelectorAll('.diary-row')) observeRows.unobserve(row);
            group.replaceChildren(group.firstElementChild!);
            for (const day of list) {
              titles.delete(day);
              this.titleSlots.delete(days.get(day)![0]);
            }
          }
          return;
        }
        if (group.childElementCount > 1) return;
        if (key !== month) button(group,'查看这个月',() => jumpMonth(key)).addClass('diary-link');
        for (const day of list) {
          const row = button(group,day,() => locate(day));
          row.dataset.day = day;
          fileMenu(row,day);
          row.addClass('diary-row');
          row.empty();
          row.createSpan({text:day.slice(-2) + ' 日'});
          const loaded = entries.get(day)?.querySelector('.diary-title')?.textContent;
          addTitle(row,day,loaded || labelFor(day));
          row.setAttribute('aria-pressed',String(this.selected === day));
          const files = days.get(day)!;
          if (files.length !== 1 || this.concealed) continue;
          if (!review) this.titleSlots.set(files[0],titles.get(day)!);
          if (key !== month && !entries.has(day) && files[0].extension !== 'md') {
            if (bulkExpand) observeRows.observe(row);
            else request(files[0]);
          }
        }
      };
      group.addEventListener('toggle',populate);
      populate();
    }
    if (!this.concealed && groups.has(month)) addMonth(month,false);
    if (timeline && anniversaries) timeline.append(anniversaries);
    const search = review && !this.concealed && (bodies.size || this.mode !== 'single') ?
      monthSearch(top,main,entries,locate,session.signal,() => this.month) : null;
    if (review && !this.concealed)
      button(top,'跨月搜索',() => this.showRange(all.some(day => days.get(day)!.some(f => f.extension !== 'md')))).addClass('diary-link');
    const privacy = review ? top.createDiv('diary-privacy') : tools;
    if (review) {
      const write = button(top, '写今天', () => open(today()));
      write.addClass('diary-primary');
      prefixIcon(write,'square-pen');
    }

    const sections = Array.from(directory.querySelectorAll('details'));
    const fold = button(heading, '全部收起', () => {
      const expand = !sections.some(group => group.open);
      bulkExpand = expand;
      for (const group of sections) group.open = expand;
      syncGroups();
    });
    const syncGroups = () => {
      if (session.signal.aborted) return;
      for (const group of sections) {
        const key = group.dataset.month;
        if (!key) continue;
        if (group.open) this.expanded.add(key);
        else this.expanded.delete(key);
      }
      const label = sections.some(group => group.open) ? '全部收起' : '全部展开';
      fold.setText(label);
      fold.setAttribute('aria-label',label);
    };
    if (!sections.length) fold.hide();
    for (const group of sections) group.ontoggle = () => {
      const key = group.dataset.month;
      if (!key || group.open !== this.expanded.has(key)) syncGroups();
    };
    syncGroups();

    let stream: (() => void) | undefined;
    let marked: HTMLDetailsElement | undefined;
    const markDay = () => {
      syncMini();
      marked?.removeClass('is-current');
      marked = entries.get(this.selected);
      marked?.addClass('is-current');
      for (const b of el.querySelectorAll<HTMLElement>('.diary-grid [data-day],.diary-mini [data-day],.diary-row[data-day]'))
        b.setAttribute('aria-pressed',String(b.dataset.day === this.selected));
    };
    const focusMonth = (key: string, day?: string) => {
      if (this.month === key && (!day || this.selected === day)) return;
      if (day) this.selected = day;
      if (this.month === key) {
        markDay();
        const active = monthGroups.get(key)?.querySelector<HTMLElement>('[aria-pressed=true]');
        if (active?.offsetHeight && directory.scrollHeight > directory.clientHeight)
          active.scrollIntoView({block:'nearest'});
        return;
      }
      this.month = key;
      if (!this.selected.startsWith(key)) this.selected = groups.get(key)![0];
      syncMonth();
      countLabel.setText('本月 ' + groups.get(key)!.length + ' 天');
      if (jump) jump.value = key;
      const group = monthGroups.get(key)!;
      group.open = true;
      const bounds = directory.getBoundingClientRect();
      const item = group.firstElementChild!.getBoundingClientRect();
      if (item.top < bounds.top || item.bottom > bounds.bottom)
        directory.scrollTop += item.top - bounds.top - bounds.height / 3;
      markDay();
      search?.refresh();
    };

    const updatePage = () => {
      if (!timeline || !nav || !anniversaries) return;
      const day = this.selected;
      const single = this.mode === 'single';
      const wasSingle = layout.dataset.mode === 'single';
      const top = main.getBoundingClientRect().top;
      const edge = top + (parseFloat(getComputedStyle(main).scrollPaddingTop) || 0);
      const anchor = !single && !wasSingle && stream && !main.hasClass('diary-searching')
        ? Array.from(timeline.querySelectorAll<HTMLDetailsElement>('[data-entry-day]')).find(item =>
            item.getBoundingClientRect().bottom > edge + 1)
        : undefined;
      const offset = anchor?.getBoundingClientRect().top ?? 0;
      layout.dataset.mode = this.mode;
      grid.hidden = !single || this.compact;
      for (const b of modes!.querySelectorAll('button'))
        b.setAttribute('aria-pressed',String(b.dataset.mode === this.mode));
      density!.hidden = single;
      syncDensity();
      syncMonth();
      markDay();
      const active = monthGroup?.querySelector<HTMLElement>('[aria-pressed=true]') ?? monthGroup?.firstElementChild;
      if ((single || !stream) && active && directory.scrollHeight > directory.clientHeight) {
        const bounds = directory.getBoundingClientRect();
        const item = active.getBoundingClientRect();
        if (item.top < bounds.top || item.bottom > bounds.bottom)
          directory.scrollTop += item.top - bounds.top - bounds.height / 3;
      }
      for (const [date,entry] of entries) {
        entry.hidden = single && date !== day;
        entry.open = single ? date === day : this.density === 'full';
      }
      timeline.toggleClass('diary-single', single);
      if (!single && !this.concealed) {
        if (!stream && !groups.has(month) && months.length) {
          this.go(months.find(key => key < month) ?? months[months.length-1]);
          return;
        }
        stream ??= monthStream(main,timeline,months,month,addMonth,focusMonth,session.signal);
        stream();
      } else main.scrollTop = 0;
      nav.hidden = !single;
      if (anchor) {
        // Collapsing a long body must leave its title within the viewport.
        const change = anchor.getBoundingClientRect().top - (offset < top && !anchor.open ? edge : offset);
        main.scrollTop += change;
      }
      else if (!single && wasSingle && blocks.size > 1) blocks.get(month)?.scrollIntoView({block:'start'});
      nav.empty();
      anniversaries.empty();
      timeline.querySelector('.diary-empty')?.remove();
      if (single) {
        const older = all.find(date => date < day);
        const newer = all.filter(date => date > day).pop();
        const previous = button(nav,'上一篇',() => { if (older) choose(older); });
        previous.disabled = !older;
        previous.title = older ?? '已是第一篇';
        const next = button(nav,'下一篇',() => { if (newer) choose(newer); });
        next.disabled = !newer;
        next.title = newer ?? '已是最后一篇';
        nav.createSpan({cls:'diary-reading-date',text:day + ' · 周' + '日一二三四五六'[new Date(day + 'T12:00:00').getDay()]});
        const sameDay = all.filter(date => date !== day && date.slice(5) === day.slice(5));
        if (sameDay.length) {
          anniversaries.createSpan({text:day === current ? '往年今日' : '历年同日'});
          for (const date of sameDay) {
            const link = button(anniversaries,'回顾 ' + date,() => choose(date));
            link.setText(date.slice(0,4) + ' 年');
            link.addClass('diary-link');
          }
        }
      }
      if (single && bodies.has(day))
        button(nav,'打开原文',() => d.run(() => d.openFile(days.get(day)![0]))).addClass('diary-edit');
      if (single && !this.concealed && days.get(day)?.length === 1)
        button(nav,'删除日记',() => { if (!session.signal.aborted) d.requestDelete(days.get(day)![0]); }).addClass('diary-delete');
      if (this.concealed || (single ? !entries.has(day) : !entries.size)) {
        const empty = timeline.createDiv('diary-empty');
        let message = day + ' 还没有日记';
        if (this.concealed) message = '本页内容已隐藏';
        else if (!single) message = dates.length ? '本月暂无可预览的日记' : '这个月还没有日记';
        else if (days.has(day)) message = '请先在 diary 设置中加密这篇日记';
        empty.createEl('p',{text:message});
        if (!this.concealed && single && !days.has(day))
          button(empty, d.config.encrypted ? '新建加密日记' : '新建日记', () => open(day)).addClass('diary-primary');
      }
    };
    const syncDensity = () => {
      timeline!.dataset.density = this.density;
      for (const b of density!.querySelectorAll('button'))
        b.setAttribute('aria-pressed',String(b.dataset.density === this.density));
    };
    reference ??= undated.find(f => f.extension !== 'md');
    if (review && modes && density) {
      for (const [mode,label,icon] of [['single','单篇阅读','book-open'],['directory','目录视图','list'],['timeline','时间线视图','git-commit-vertical']] as const) {
        const tab = button(modes,label,() => {
          search?.clear();
          this.mode = mode;
          if (mode === 'single' && this.month !== month) {
            this.go(this.month,this.selected);
            return;
          }
          updatePage();
        });
        tab.dataset.mode = mode;
        prefixIcon(tab,icon);
      }
      density.createSpan({text:'阅读密度'});
      const options = density.createDiv({cls:'diary-segment',attr:{role:'group','aria-label':'阅读密度'}});
      for (const [value,label] of [['titles','仅标题'],['excerpt','摘要'],['full','全文']] as const) {
        button(options,label,() => {
          this.density = value;
          updatePage();
        }).dataset.density = value;
      }
      updatePage();
      if (this.mode !== 'single' && !this.concealed && (focusDay || this.selected !== dates[0]) && entries.has(this.selected)) locate(this.selected);
      button(privacy, this.concealed ? '显示内容' : '隐藏内容', () => {
        this.concealed = !this.concealed;
        this.render(!this.concealed && d.canResume);
      },this.concealed ? 'eye-off' : 'eye');
    }
    if (this.concealed) {
      if (reference || d.canResume)
        button(privacy, '锁定回顾和所有 Meld 加密笔记', () => d.run(async () => d.lock()), 'lock');
      return;
    }
    if (!reference && !d.canResume) return;
    const read = () => d.run(async () => {
      this.resumeRead = undefined;
      const api = d.api();
      unlock.disabled = true;
      unlock.setText('读取中…');
      try {
        // On an empty month only an explicit unlock opens a reference entry.
        const verify = !encrypted.length && !api.canResume && reference;
        const selected = encrypted.findIndex(file => file.basename === this.selected);
        if (selected > 0) encrypted.unshift(...encrypted.splice(selected,1));
        let completed = 0;
        await api.review(el, verify ? [verify] : encrypted, session.signal, (file,text,title) => {
          if (verify || session.signal.aborted) return;
          display(file,text,title);
          unlock.setText('读取 ' + (++completed) + '/' + encrypted.length);
        },
          () => { if (!session.signal.aborted) this.render(); }, resume);
        if (session.signal.aborted) return;
        unlock.setText(api.canResume ? '已解锁' : '已读取');
        if (api.canResume) this.resumeHistory?.();
        unlock.setAttribute('aria-label',unlock.textContent!);
      } catch (e) {
        if (!session.signal.aborted) this.render();
        throw e;
      }
    });
    const unlock = button(privacy, '解锁日记', read);
    unlock.addClass('diary-unlock');
    button(privacy, '锁定回顾和所有 Meld 加密笔记', () => d.run(async () => d.lock()), 'lock');
    // A different pane may have performed the unlock. Populate this pane
    // silently as well, without launching another password prompt.
    this.resumeHistory = () => {
      if (this.resumeRead) {
        this.resumeRead = undefined;
        unlock.disabled = true;
        unlock.setText('已解锁');
        unlock.setAttribute('aria-label','已解锁');
        for (const file of encrypted) request(file);
      }
      if (!reading && pending.size) void d.run(drain);
    };
    if (resume) void read();
    else {
      this.resumeRead = read;
      this.resumeShared();
    }
  }
}
