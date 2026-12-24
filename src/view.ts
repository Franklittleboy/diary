import { ItemView, Menu, setIcon, TFile, WorkspaceLeaf } from 'obsidian';
import type Diary from './main.ts';
import { firstTitle, preview } from './note.ts';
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

export class DiaryView extends ItemView {
  private month = today().slice(0, 7);
  private year?: number;
  private session?: AbortController;
  private resumeRead?: () => void;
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
    this.titleSlots.clear();
    this.contentEl.empty();
  }

  resume() {
    if (!this.concealed && this.diary.canResume) this.resumeRead?.();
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
    this.render(!this.concealed && this.diary.canResume);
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
      this.mode = 'single';
      this.go(day.slice(0,7),day);
    });
  }

  render(resume = false) {
    this.resumeRead = undefined;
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
        this.mode = 'single';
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
    const choose = (day: string) => {
      if (!review) return open(day);
      search?.clear();
      this.mode = 'single';
      const key = day.slice(0,7);
      if (key !== month) this.go(key, day);
      else {
        this.selected = day;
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
    button(navigation, '上个月', () => this.go(shift(month, -1)), 'chevron-left').disabled = month === '1000-01';
    const select = navigation.createEl('input', {type:'month',value:month,attr:{
      min:'1000-01',max:'9999-12','aria-label':'跳转到月份'
    }});
    select.onchange = () => { if (/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(select.value)) this.go(select.value); else select.value = month; };
    button(navigation, '下个月', () => this.go(shift(month, 1)), 'chevron-right').disabled = month === '9999-12';
    button(navigation, '今天', () => review ? choose(today()) : this.go(today().slice(0, 7)));
    if (review) button(navigation,'全年',() => this.showYear(Number(month.slice(0,4)))).addClass('diary-link');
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
    tools.createSpan({text:'本月 ' + dates.length + ' 天'});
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
    const createEntry = (parent: HTMLElement,file: TFile) => {
      const day = file.basename;
      const entry = parent.createEl('details',{cls:'diary-entry'});
      entry.dataset.entryDay = day;
      const heading = entry.createEl('summary');
      const weekday = '日一二三四五六'[new Date(day + 'T12:00:00').getDay()];
      const original = button(heading,'原文',() => d.run(() => d.openFile(file)));
      original.addClass('diary-link','diary-original');
      heading.createSpan({cls:'diary-date',text:day + ' · 周' + weekday});
      heading.createSpan({cls:'diary-title',text:file.extension === 'md' ? '无标题' : '加密日记'});
      heading.createSpan('diary-excerpt');
      fileMenu(heading,day);
      entry.createDiv({cls:'diary-body',text:file.extension === 'md' ? '正在读取…' : '点击上方「解锁日记」后可在这里阅读。'});
      return entry;
    };
    const fill = (entry: HTMLDetailsElement, file: TFile, text: string, title: string) => {
      const body = preview(text);
      entry.querySelector('.diary-title')!.setText(title || '无标题');
      entry.querySelector('.diary-body')!.setText(body);
      const snippet = body.trim().replace(/\s+/g,' ');
      entry.querySelector('.diary-excerpt')!.setText(snippet.length > 110 ? snippet.slice(0,110) + '…' : snippet);
      entry.setAttribute('data-ready','');
      for (const field of entry.querySelectorAll<HTMLElement>('.diary-title,.diary-body')) {
        field.onclick = event => {
          if (!entry.open || session.signal.aborted || event.target !== field) return;
          event.preventDefault();
          void d.run(() => editInline(d,file,field,event,text.replace(/\r\n/g,'\n'),session.signal,updated => {
            const name = firstTitle(updated);
            if (entries.get(file.basename) === entry) display(file,updated,name);
            else fill(entry,file,updated,name);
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
      search?.refresh();
    };
    const history = layout.createDiv('diary-history');
    if (review) directoryDivider(this.app,layout,history);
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
    if (review && groups.size) {
      const jump = history.createEl('select',{cls:'dropdown diary-jump',attr:{'aria-label':'跳到有日记的月份'}});
      jump.createEl('option',{value:'',text:'按年月跳转'}).disabled = true;
      let year: HTMLOptGroupElement | undefined;
      for (const [key,list] of groups) {
        const label = key.slice(0,4) + ' 年';
        if (year?.label !== label) year = jump.createEl('optgroup',{attr:{label}});
        year.createEl('option',{value:key,text:key + ' · ' + list.length + ' 天'});
      }
      jump.value = groups.has(month) ? month : '';
      jump.onchange = () => this.go(jump.value);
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
    for (const [key, list] of groups) {
      const group = directory.createEl('details');
      if (key === month) monthGroup = group;
      group.open = this.expanded.has(key);
      group.dataset.month = key;
      group.createEl('summary',{text:key.replace('-', ' 年 ') + ' 月 · ' + list.length + ' 天'});
      const addRow = (day: string, label: string) => {
        const row = button(group,day,() => {
          if (!review || this.mode === 'single') return choose(day);
          search?.clear();
          const selector = 'details[data-entry-day="' + day + '"]';
          if (key !== month && !el.querySelector(selector)) this.go(key,day);
          const entry = el.querySelector<HTMLDetailsElement>(selector);
          if (!entry) return;
          if (key === month) this.selected = day;
          entry.open = true;
          entry.querySelector('summary')?.scrollIntoView({block:'center'});
        });
        row.dataset.day = day;
        fileMenu(row,day);
        row.addClass('diary-row');
        row.empty();
        row.createSpan({text:day.slice(-2) + ' 日'});
        addTitle(row,day,label);
      };
      if (key !== month) {
        // Collapsed history needs only a summary, regardless of the number of days.
        const populate = () => {
          if (session.signal.aborted) return;
          if (!group.open) {
            if (group.childElementCount > 1) {
              group.replaceChildren(group.firstElementChild!);
              for (const day of list) titles.delete(day);
            }
            return;
          }
          if (group.childElementCount > 1) return;
          button(group,'查看这个月',() => this.go(key)).addClass('diary-link');
          for (const day of list) {
            const files = days.get(day)!;
            const file = files[0];
            const label = files.length > 1 ? files.length + ' 份日记' : this.concealed ? '已隐藏' :
              file.extension !== 'md' ? '加密日记' : d.config.encrypted ? '未加密' :
              this.app.metadataCache.getFileCache(file)?.headings?.find(h => h.level === 1)?.heading || '无标题';
            addRow(day,label);
          }
        };
        group.addEventListener('toggle',populate);
        populate();
        continue;
      }
      for (const day of list) {
        const groupFiles = days.get(day)!;
        const file = groupFiles[0];
        const plainFile = file.extension === 'md';
        const conflict = groupFiles.length > 1;
        const blocked = d.config.encrypted && plainFile;
        const fallback = conflict ? groupFiles.length + ' 份日记' : blocked ? '未加密' : this.concealed ? '已隐藏' : plainFile ? '无标题' : '加密日记';
        addRow(day,fallback);
        if (this.concealed) continue;
        if (conflict) {
          if (timeline) {
            const entry = timeline.createEl('details');
            entries.set(day,entry);
            entry.dataset.entryDay = day;
            entry.createEl('summary',{text:day + ' · ' + fallback});
            entry.createEl('p',{text:'同一天有多份文件，请逐篇核对。'});
            button(entry,'查看这 ' + groupFiles.length + ' 份日记',() => open(day)).addClass('diary-link');
          }
          continue;
        }
        if (blocked) continue;
        if (timeline) {
          const entry = createEntry(timeline,file);
          entries.set(day,entry);
          bodies.set(day,entry.querySelector<HTMLElement>('.diary-body')!);
        }
        if (!review) this.titleSlots.set(file,titles.get(day)!);
        if (plainFile) {
          const title = this.app.metadataCache.getFileCache(file)?.headings?.find(h => h.level === 1)?.heading;
          for (const span of titles.get(day)!) span.setText(title || '无标题');
          if (timeline) void this.app.vault.read(file).then(text => {
            display(file,text,firstTitle(text));
          }).catch(() => bodies.get(day)?.setText('读取失败，请检查文件权限。'));
        } else {
          encrypted.push(file);
        }
      }
    }
    const search = bodies.size ? monthSearch(top,main,entries,choose,session.signal) : null;
    if (review && !this.concealed)
      button(top,'跨月搜索',() => this.showRange(all.some(day => days.get(day)!.some(f => f.extension !== 'md')))).addClass('diary-link');
    if (review) button(top, '写今天', () => open(today())).addClass('diary-primary');
    if (timeline && anniversaries) timeline.append(anniversaries);
    const sections = Array.from(directory.querySelectorAll('details'));
    const fold = button(heading, '全部收起', () => {
      const expand = !sections.some(group => group.open);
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

    let olderTask: AbortController | undefined;
    const earlier = timeline?.createDiv('diary-earlier');
    session.signal.addEventListener('abort',() => olderTask?.abort(),{once:true});
    const more = (before: string) => {
      if (!earlier || this.concealed) return;
      const key = [...groups.keys()].find(k => k < before);
      if (!key) return;
      const load = button(earlier,'加载更早的日记 · ' + key,() => d.run(async () => {
        if (session.signal.aborted || this.mode !== 'timeline') return;
        load.disabled = true;
        load.setText('正在读取 ' + key + '…');
        olderTask?.abort();
        const task = olderTask = new AbortController();
        const block = earlier.createDiv('diary-older-month');
        block.createEl('h3',{text:key.replace('-',' 年 ') + ' 月'});
        const pending = new Map<TFile,HTMLDetailsElement>();
        const secured: TFile[] = [];
        for (const day of groups.get(key)!) {
          const files = days.get(day)!;
          const file = files[0];
          if (files.length > 1 || (d.config.encrypted && file.extension === 'md')) {
            button(block,day + (files.length > 1 ? ' · 查看重复日记' : ' · 未加密'),() => choose(day));
            continue;
          }
          const entry = createEntry(block,file);
          entry.open = this.density === 'full';
          pending.set(file,entry);
          if (file.extension !== 'md') secured.push(file);
        }
        try {
          if (secured.length) await d.api().review(el,secured,task.signal,(file,text,title) => {
            if (!task.signal.aborted) fill(pending.get(file)!,file,text,title);
          },() => this.render(),false);
          for (const [file,entry] of pending) {
            if (task.signal.aborted) return;
            if (file.extension !== 'md') continue;
            const text = await this.app.vault.read(file);
            if (!task.signal.aborted) fill(entry,file,text,firstTitle(text));
          }
          if (task.signal.aborted) return;
          load.remove();
          more(key);
        } catch (error) {
          if (task.signal.aborted) return;
          task.abort();
          block.remove();
          load.disabled = false;
          load.setText('重试读取 ' + key);
          throw error;
        }
      }));
      load.addClass('diary-link','diary-more');
    };

    const updatePage = () => {
      if (!timeline || !nav || !anniversaries) return;
      const day = this.selected;
      const single = this.mode === 'single';
      layout.dataset.mode = this.mode;
      grid.hidden = !single || this.compact;
      for (const b of modes!.querySelectorAll('button'))
        b.setAttribute('aria-pressed',String(b.dataset.mode === this.mode));
      density!.hidden = single;
      syncDensity();
      if (this.mode !== 'timeline') {
        olderTask?.abort();
        earlier?.empty();
      } else if (!earlier?.childElementCount) more(month);
      for (const b of el.querySelectorAll<HTMLElement>('.diary-grid [data-day],.diary-history [data-month="'+month+'"] [data-day]'))
        b.setAttribute('aria-pressed', String(single && b.dataset.day === day));
      const active = monthGroup?.querySelector<HTMLElement>('[aria-pressed=true]') ?? monthGroup?.firstElementChild;
      if (active && directory.scrollHeight > directory.clientHeight) {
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
      if (!single) nav.createEl('strong',{text:month.replace('-',' 年 ') + ' 月'});
      if (!single && entries.size) {
        button(nav,'展开本月',() => { for (const entry of entries.values()) entry.open = true; });
        button(nav,'收起本月',() => { for (const entry of entries.values()) entry.open = false; });
      }
      if (this.concealed || (single ? !entries.has(day) : !entries.size)) {
        const empty = timeline.createDiv('diary-empty');
        if (earlier) earlier.before(empty);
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
      for (const entry of earlier!.querySelectorAll('details')) entry.open = this.density === 'full';
    };
    reference ??= undated.find(f => f.extension !== 'md');
    if (review && modes && density) {
      for (const [mode,label] of [['single','单篇阅读'],['directory','目录视图'],['timeline','时间线视图']] as const) {
        button(modes,label,() => {
          search?.clear();
          this.mode = mode;
          updatePage();
        }).dataset.mode = mode;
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
      button(tools, this.concealed ? '显示内容' : '隐藏内容', () => {
        this.concealed = !this.concealed;
        this.render(!this.concealed && d.canResume);
      });
    }
    if (this.concealed) {
      if (reference || d.canResume)
        button(tools, '锁定回顾和所有 Meld 加密笔记', () => d.run(async () => d.lock()), 'lock');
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
        unlock.setAttribute('aria-label',unlock.textContent!);
      } catch (e) {
        if (!session.signal.aborted) this.render();
        throw e;
      }
    });
    const unlock = button(tools, '解锁日记', read);
    unlock.addClass('diary-unlock');
    button(tools, '锁定回顾和所有 Meld 加密笔记', () => d.run(async () => d.lock()), 'lock');
    if (resume) void read();
    else this.resumeRead = read;
  }
}
