import { DiaryAutoLock, lockSettings, type LockSettings } from './autolock.ts';
import { firstTitle } from './note.ts';
import { App, MarkdownView, Modal, Notice, Plugin, PluginSettingTab, Setting, TFile, TFolder, Vault } from 'obsidian';
import { DiaryApi, DiarySession, checkEncrypted, editing, personal, saveEditor, unlocked } from './api.ts';
import { folderName, indexDays, isDate, today } from './dates.ts';
import { DiaryView, CALENDAR, REVIEW } from './view.ts';
import { chooseDuplicate } from './archive.ts';

type Config = {folder: string; encrypted: boolean};
export default class Diary extends Plugin {
  config: Config = {folder: 'Diary', encrypted: true};
  locks = lockSettings();
  autoLock = new DiaryAutoLock(() => { void this.run(async () => this.lock(true)); });
  private session = new DiarySession(this.app, () => this.config.folder, () => { if (this.active) this.refresh(); }, this.autoLock, () => {
    if (!this.active) return;
    for (const type of [CALENDAR, REVIEW]) {
      for (const {view} of this.app.workspace.getLeavesOfType(type))
        if (view instanceof DiaryView) view.resumeShared();
    }
  });
  private busy = false;
  private active = false;

  async onload() {
    const saved = await this.loadData();
    if (saved) this.config = {folder: folderName(saved.folder), encrypted: saved.encrypted !== false};
    this.locks = lockSettings(saved);
    this.autoLock.configure(this.locks);
    this.registerDomEvent(window,'focus',this.autoLock.check);
    this.registerDomEvent(window,'pageshow',this.autoLock.check);
    this.registerDomEvent(document,'visibilitychange',this.autoLock.check);
    this.active = true;
    this.registerView(CALENDAR, leaf => new DiaryView(leaf, this, CALENDAR));
    this.registerView(REVIEW, leaf => new DiaryView(leaf, this, REVIEW));
    this.addRibbonIcon('book-heart', '日记月历', () => this.run(() => this.show(CALENDAR)));
    this.addCommand({id:'calendar', name:'打开日记月历', callback: () => this.run(() => this.show(CALENDAR))});
    this.addCommand({id:'review', name:'回顾日记', callback: () => this.run(() => this.show(REVIEW))});
    this.addCommand({id:'today', name:'写今天的日记', callback: () => this.run(() => this.openDay(today()))});
    this.addCommand({id:'lock', name:'锁定回顾和所有 Meld 加密笔记', callback: () => this.run(async () => this.lock())});
    this.addCommand({id:'trash',name:'删除当前日记',checkCallback: checking => {
      const file = this.app.workspace.getActiveFile();
      if (!file || !this.isDiary(file)) return false;
      if (!checking) this.requestDelete(file);
      return true;
    }});
    this.addSettingTab(new Options(this.app, this));
    const changed = (...paths: string[]) => {
      const folder = this.config.folder;
      if (paths.some(path => path.startsWith(folder + '/') || path === folder || folder.startsWith(path + '/'))) this.refresh();
    };
    const { vault, workspace } = this.app;
    this.registerEvent(workspace.on('file-open', file => {
      this.updateTitles();
      const leaf = workspace.activeLeaf;
      if (file && leaf && leaf.view instanceof MarkdownView &&
          file.path.startsWith(this.config.folder + '/') && unlocked(leaf,file)) {
        this.api().remember(leaf,file);
        this.calendarTitle(file,firstTitle(leaf.view.editor.getValue()));
      }
    }));
    this.registerEvent(workspace.on('active-leaf-change', leaf => {
      this.updateTitles();
      if (leaf?.view instanceof DiaryView) window.requestAnimationFrame(() => {
        if (leaf === workspace.activeLeaf && leaf.view instanceof DiaryView) leaf.view.resume();
      });
    }));
    this.registerEvent(workspace.on('layout-change', () => this.updateTitles()));
    this.registerEvent(vault.on('create', f => {
      if (!workspace.layoutReady) return;
      changed(f.path);
      if (f instanceof TFile && f.extension === 'md' && this.config.encrypted && f.path.startsWith(this.config.folder + '/'))
        new Notice('日记目录出现明文文件，请在 diary 设置中检查。');
    }));
    this.registerEvent(vault.on('delete', f => changed(f.path)));
    this.registerEvent(vault.on('rename', (f, old) => {
      this.updateTitles();
      changed(old,f.path);
      if (this.config.encrypted && f.path.startsWith(this.config.folder + '/') &&
        (f instanceof TFolder || (f instanceof TFile && f.extension === 'md')) && this.scan().plain.length)
        new Notice('日记目录中有明文文件，请在 diary 设置中检查。');
      if (f instanceof TFile && ['md','mdenc','encrypted'].includes(f.extension)
        && old.startsWith(this.config.folder + '/') && f.path.startsWith(this.config.folder + '/')
        && isDate(old.slice(old.lastIndexOf('/') + 1, old.lastIndexOf('.'))) && !isDate(f.basename))
        new Notice('改名后的笔记在「日记目录 → 未归档」。点「归档」选回原日期，标题写在正文第一行。', 8000);
    }));
    this.registerEvent(vault.on('modify', f => {
      if (!(f instanceof TFile && editing.has(f))) changed(f.path);
    }));
    workspace.onLayoutReady(() => {
      this.observeOpenDiaries();
      this.updateTitles();
      if (this.active && this.config.encrypted && this.scan().plain.length)
        new Notice('日记目录中有未加密的 Markdown 文件，请在 diary 设置中检查。');
    });
  }

  onunload() {
    this.active = false;
    this.autoLock.dispose();
    this.session.forget();
    this.updateTitles();
    this.refresh();
  }

  private observeOpenDiaries() {
    if (!this.active) return;
    for (const leaf of this.app.workspace.getLeavesOfType('meld-encrypted-view')) {
      const {view} = leaf;
      if (view instanceof MarkdownView && view.file && this.isDiary(view.file) && unlocked(leaf,view.file))
        this.api().remember(leaf,view.file);
    }
  }

  private updateTitles() {
    this.app.workspace.iterateAllLeaves(({view}) => {
      const file = view instanceof MarkdownView && view.file;
      view.containerEl.toggleClass('diary-dated-note', !!(this.active && file &&
        file.path.startsWith(this.config.folder + '/') && isDate(file.basename) &&
        ['md','mdenc','encrypted'].includes(file.extension)));
    });
  }

  private async startTitle(file: TFile) {
    const {workspace} = this.app;
    const leaf = workspace.getLeavesOfType(file.extension === 'md' ? 'markdown' : 'meld-encrypted-view')
      .find(l => l.view instanceof MarkdownView && l.view.file === file);
    const view = leaf?.view;
    if (!leaf || !(view instanceof MarkdownView) || view.file !== file) return;
    if (file.extension !== 'md') this.api().remember(leaf,file);
    workspace.setActiveLeaf(leaf);
    this.updateTitles();
    if (view.getMode() === 'preview') {
      const state = leaf.getViewState();
      await leaf.setViewState({...state, state:{...state.state, mode:'source'}});
    }
    if (!this.active || leaf.view !== view || view.file !== file ||
        (file.extension !== 'md' && !unlocked(leaf,file)) || view.editor.getValue()) return;
    view.editor.setValue('# ');
    view.editor.setCursor({line:0, ch:2});
    if (this.app.workspace.activeLeaf === leaf) view.editor.focus();
    await view.save();
  }

  async run(task: () => Promise<unknown>) {
    try { await task(); }
    catch (e) { new Notice('diary · ' + (e instanceof Error ? e.message : '操作失败，请检查插件和目录权限。'), 8000); }
  }

  scan() {
    const folder = this.app.vault.getFolderByPath(this.config.folder);
    const files: TFile[] = [];
    if (folder) Vault.recurseChildren(folder, item => {
      if (item instanceof TFile) files.push(item);
    });
    return indexDays(files,this.config.folder);
  }

  observeDiary(container: HTMLElement, signal: AbortSignal) {
    this.session.observe(container,signal);
  }

  api() { return new DiaryApi(this.app,this.session); }

  get canResume() {
    try { return this.active && this.api().canResume; }
    catch { return false; }
  }

  lock(automatic = false) {
    this.session.forget();
    this.refresh();
    this.api().lock(automatic ? this.config.folder : undefined);
  }

  calendarTitle(file: TFile, title: string) {
    if (file.extension !== 'md' && !this.canResume) return;
    for (const {view} of this.app.workspace.getLeavesOfType(CALENDAR))
      if (view instanceof DiaryView) view.showTitle(file,title);
  }

  refresh() {
    for (const type of [CALENDAR, REVIEW]) {
      for (const {view} of this.app.workspace.getLeavesOfType(type)) {
        if (view instanceof DiaryView) view.render();
      }
    }
    if (!this.canResume) return;
    for (const leaf of this.app.workspace.getLeavesOfType('meld-encrypted-view')) {
      const view = leaf.view;
      if (view instanceof MarkdownView && view.file && unlocked(leaf,view.file))
        this.calendarTitle(view.file,firstTitle(view.editor.getValue()));
    }
  }

  async show(type: string, month?: string) {
    const ws = this.app.workspace;
    const leaf = ws.getLeavesOfType(type)[0] ?? (type === CALENDAR ? ws.getLeftLeaf(false) : ws.getLeaf('tab'));
    if (!leaf) throw new Error('无法打开日记视图。');
    if (leaf.view.getViewType() !== type) await leaf.setViewState({type, active:true});
    await ws.revealLeaf(leaf);
    if (type === REVIEW) ws.setActiveLeaf(leaf);
    if (leaf.view instanceof DiaryView) {
      if (month) leaf.view.go(month);
      else leaf.view.resume();
    }
  }

  async openDay(day: string, onArchived?: (day: string) => void) {
    if (this.busy || !this.active || !isDate(day)) return;
    this.busy = true;
    try {
      const config = this.config;
      const {days,undated} = this.scan();
      const files = days.get(day) ?? [];
      if (files.length > 1) return chooseDuplicate(this,day,files,onArchived);
      let file = files[0] as TFile | undefined;
      const {vault} = this.app;
      if (!file) {
        const generation = this.session.generation;
        const api = config.encrypted ? this.api() : null;
        if (!vault.getAbstractFileByPath(config.folder)) await vault.createFolder(config.folder);
        if (!(vault.getAbstractFileByPath(config.folder) instanceof TFolder)) throw new Error('日记目录路径已被文件占用。');
        const valid = () => generation === this.session.generation && this.active && this.config === config && !this.scan().days.has(day);
        if (!valid()) return;
        const base = config.folder + '/' + day;
        if (api) {
          const sources = [...days.keys()].sort().reverse().flatMap(key => days.get(key)!);
          const created = await api.create(base + '.mdenc', [...sources,...undated], valid);
          if (created && this.active && this.config === config) await this.startTitle(created);
          return;
        }
        file = await vault.create(base + '.md', '');
        if (!file || !this.active || this.config !== config) return;
        await this.openFile(file);
        await this.startTitle(file);
        return;
      }
      await this.openFile(file);
    } finally {
      this.busy = false;
    }
  }

  private isDiary(file: TFile) {
    return this.active && file.path.startsWith(this.config.folder + '/') &&
      ['md','mdenc','encrypted'].includes(file.extension) && this.app.vault.getFileByPath(file.path) === file;
  }

  requestDelete(file: TFile) {
    if (!this.isDiary(file)) return new Notice('日记已移动或不存在，请重新选择。');
    const path = file.path;
    const generation = this.session.generation;
    const verify = () => {
      if (this.session.generation !== generation || file.path !== path || !this.isDiary(file))
        throw new Error('日记、目录或锁定状态已变化，请关闭窗口并重新选择。');
    };
    const type = file.extension === 'md' ? 'markdown' : 'meld-encrypted-view';
    const editors = this.app.workspace.getLeavesOfType(type)
      .filter(leaf => leaf.view instanceof MarkdownView && leaf.view.file === file);
    void this.run(async () => {
      const saving = editing.get(file)?.saving;
      if (saving) await saving;
      for (const leaf of editors) {
        verify();
        await saveEditor(leaf,file);
      }
      verify();
      this.confirmDelete(file,verify);
    });
  }

  private confirmDelete(file: TFile, verify: () => void) {
    const path = file.path;
    const {mtime,size} = file.stat;
    const modal = new Modal(this.app);
    modal.setTitle('删除日记');
    const el = modal.contentEl;
    el.addClass('diary-trash');
    el.createEl('code',{text:path});
    el.createEl('p',{text:'仅将这份' + (file.extension === 'md' ? '明文' : '加密') +
      '日记移到当前库的 .trash 回收站。可从那里恢复文件，附件和其他日记会保留。'});
    const warning = el.createDiv({cls:'diary-warning',attr:{role:'alert'}});
    const actions = new Setting(el).controlEl;
    const cancel = actions.createEl('button',{text:'取消'});
    cancel.onclick = () => modal.close();
    const confirm = actions.createEl('button',{text:'移到回收站',cls:'mod-warning'});
    confirm.onclick = async () => {
      if (this.busy) return warning.setText('请等待当前日记操作完成。');
      this.busy = true;
      confirm.disabled = cancel.disabled = true;
      try {
        verify();
        if (mtime !== file.stat.mtime || size !== file.stat.size)
          throw new Error('日记内容已变化，请重新核对后再删除。');
        await this.app.vault.trash(file,false);
        modal.close();
        new Notice('已将 ' + path + ' 移到库内回收站。');
        const active = this.app.workspace.activeLeaf?.view;
        if (active instanceof DiaryView) active.resume();
      } catch (error) {
        cancel.disabled = false;
        warning.setText(error instanceof Error ? error.message : '未能移到回收站，请检查文件权限和同步状态。');
      } finally {
        this.busy = false;
      }
    };
    modal.open();
    cancel.focus();
  }

  archiveTarget(file: TFile, original: string, day: string) {
    const {vault} = this.app;
    if (!this.active || file.path !== original || vault.getFileByPath(original) !== file ||
        !original.startsWith(this.config.folder + '/') || !['md','mdenc','encrypted'].includes(file.extension))
      throw new Error('文件或日记目录已变化，请关闭窗口并重新选择。');
    if (!isDate(day)) throw new Error('请选择有效的日记日期。');
    const {days} = this.scan();
    if (isDate(file.basename) && (days.get(file.basename)?.length ?? 0) < 2)
      throw new Error('原日期已没有重复文件，请关闭窗口并重新检查。');
    if (days.has(day)) throw new Error(day + ' 已有日记，请选择其他日期。');
    const target = original.slice(0,original.lastIndexOf('/')+1) + day + '.' + file.extension;
    if (vault.getAbstractFileByPath(target)) throw new Error('目标路径已被占用，请选择其他日期。');
    return target;
  }

  async archive(file: TFile, original: string, day: string) {
    if (this.busy) throw new Error('请等待当前日记操作完成后再试。');
    this.busy = true;
    try {
      const target = this.archiveTarget(file,original,day);
      if (await this.app.vault.adapter.exists(target))
        throw new Error('本地已有同名文件，请检查同步状态或更换日期。');
      // Sync may have moved the source or added a same-day note during the disk check.
      this.archiveTarget(file,original,day);
      await this.app.fileManager.renameFile(file,target);
    } finally {
      this.busy = false;
    }
  }

  async openFile(file: TFile) {
    const saving = editing.get(file)?.saving;
    if (saving) await saving;
    const {vault, workspace} = this.app;
    if (!this.active || !file.path.startsWith(this.config.folder + '/') || vault.getFileByPath(file.path) !== file)
      throw new Error('日记已移动或不存在，请重新打开目录。');
    if (file.extension !== 'md') {
      personal(this.app);
      checkEncrypted(file);
    }
    else if (this.config.encrypted) throw new Error('该日记仍是明文，请先在 diary 设置中加密。');
    const existing = workspace.getLeavesOfType(file.extension === 'md' ? 'markdown' : 'meld-encrypted-view')
      .find(leaf => leaf.getViewState().state?.file === file.path);
    if (existing) {
      await workspace.revealLeaf(existing);
      workspace.setActiveLeaf(existing);
    }
    else await workspace.getLeaf('tab').openFile(file);
    if (file.extension !== 'md' && this.active && file.path.startsWith(this.config.folder + '/')) {
      const leaf = workspace.getLeavesOfType('meld-encrypted-view').find(l => unlocked(l,file));
      if (leaf && leaf.view instanceof MarkdownView) {
        this.api().remember(leaf,file);
        this.calendarTitle(file,firstTitle(leaf.view.editor.getValue()));
      }
    }
  }

  async changeLocks(change: Partial<LockSettings>) {
    const locks = lockSettings({...this.locks,...change});
    await this.saveData({...this.config,...locks});
    this.locks = locks;
    this.autoLock.configure(locks);
  }

  async change(config: Config) {
    if (this.busy) throw new Error('请等待当前操作完成。');
    await this.saveData({...config,...this.locks});
    this.session.forget();
    this.config = config;
    this.observeOpenDiaries();
    this.updateTitles();
    this.refresh();
  }

  async convert(files: TFile[], config: Config) {
    if (this.busy || !config.encrypted || this.config !== config) return;
    this.busy = true;
    try {
      const generation = this.session.generation;
      if (files.some(f => !f.path.startsWith(config.folder + '/'))) throw new Error('请重新检查日记目录。');
      const valid = () => this.active && config === this.config && generation === this.session.generation;
      const count = await this.api().convert(files, valid);
      new Notice('已转换 ' + count + ' 篇，仍有 ' + this.scan().plain.length + ' 篇明文。');
    } finally {
      this.busy = false;
      this.refresh();
    }
  }
}

class Options extends PluginSettingTab {
  constructor(app: App, private diary: Diary) { super(app, diary); }
  display() {
    const el = this.containerEl;
    el.empty();
    const d = this.diary;
    const config = d.config;
    let folder = config.folder;
    new Setting(el).setName('日记文件夹').setDesc('使用库内专用目录。更改目录不会移动原文件。')
      .addText(t => t.setValue(folder).onChange(v => {folder = v;}))
      .addButton(b => b.setButtonText('应用').onClick(() => d.run(async () => {
        await d.change({...config, folder: folderName(folder)});
        this.display();
      })));
    new Setting(el).setName('新日记整篇加密').setDesc('开启后使用 Meld Encrypt 个人版。关闭后新日记以明文保存，历史文件保持原样。')
      .addToggle(t => t.setValue(config.encrypted).onChange(async encrypted => {
        await d.run(() => d.change({...config, encrypted}));
        this.display();
      }));
    const apply = async (change: Partial<LockSettings>) => {
      await d.run(() => d.changeLocks(change));
      this.display();
    };
    new Setting(el).setName('日记空闲时自动锁定')
      .setDesc('在日记原文、月历或回顾页点击、输入或滚动会重新计时。与 Meld 的自动锁定独立，先到期的生效。')
      .addToggle(t => t.setValue(d.locks.idleLock).onChange(idleLock => apply({idleLock})));
    if (d.locks.idleLock) {
      let value = String(d.locks.idleMinutes);
      new Setting(el).setName('空闲时间（分钟）').setDesc('可设置 1 到 1440 分钟。')
        .addText(t => {
          t.inputEl.type = 'number';
          t.inputEl.min = '1';
          t.inputEl.max = '1440';
          t.setValue(value).onChange(v => { value = v; });
        })
        .addButton(b => b.setButtonText('应用').onClick(async () => {
          const idleMinutes = Number(value);
          if (!Number.isInteger(idleMinutes) || idleMinutes < 1 || idleMinutes > 1440) {
            new Notice('请输入 1 到 1440 之间的整数。');
            return;
          }
          await apply({idleMinutes});
        }));
    }
    const available = d.autoLock.supportsScreen;
    new Setting(el).setName('电脑锁屏时自动锁定')
      .setDesc(available ? '收到系统锁屏通知时立即锁定。切换应用不会触发。' : '当前环境无法监听电脑锁屏，可使用空闲锁定。')
      .addToggle(t => t.setValue(available && d.locks.screenLock).setDisabled(!available)
        .onChange(screenLock => apply({screenLock})));
    el.createEl('p',{text:'diary 自动锁定会清空回顾、关闭日记目录内的加密笔记并清除 Meld 的会话密码缓存。其他已打开的加密笔记保持打开。明文日记不受保护。'});
    const {plain} = d.scan();
    if (config.encrypted) {
      let status: string;
      try {
        status = d.api().sharedPassword
          ? '已连接 Meld 个人版。同一密码范围内，写日记、回顾和搜索共用解锁。手动锁定或 Meld 超时后需重新解锁。'
          : '已连接 Meld 个人版。要连续阅读同一密码的日记，请在 Meld 中启用密码记忆，范围选全库或同目录。';
      } catch (e) { status = (e as Error).message; }
      el.createEl('p', {text:status});
      new Setting(el).setName('目录检查 · ' + plain.length + ' 个明文文件')
        .setDesc('扫描所有子目录中的 .md 文件。图片等附件不会加密。')
        .addButton(b => b.setButtonText('重新扫描').onClick(() => this.display()))
        .addButton(b => b.setButtonText('检查并加密').setDisabled(!plain.length).onClick(() => d.run(async () => {
          d.api();
          const paths = plain.map(f => f.path);
          const dialog = new Modal(this.app);
          dialog.setTitle('加密 ' + plain.length + ' 个 Markdown 文件');
          dialog.contentEl.createEl('p', {text:'包括非日期文件。请先备份、暂停同步并关闭待转换笔记。另行输入一次本批密码，逐个加密并回读验证，成功后将原文移入库内 .trash。明文仍可能保留在回收站、同步历史和备份中。链接不会自动重写。'});
          const list = dialog.contentEl.createEl('ul', {cls:'diary-files'});
          for (const path of paths) list.createEl('li', {text:path});
          new Setting(dialog.contentEl).addButton(b => b.setButtonText('取消').onClick(() => dialog.close()))
            .addButton(b => b.setButtonText('已备份，继续加密').setWarning().onClick(() => d.run(async () => {
              dialog.close();
              if (plain.some((f,i) => f.path !== paths[i])) throw new Error('文件已移动，请重新扫描。');
              try { await d.convert(plain, config); } finally { this.display(); }
            })));
          dialog.open();
        })));
    }
  }
}
