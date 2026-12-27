import { App, MarkdownView, TFile, TFolder, WorkspaceLeaf } from 'obsidian';
import type { DiaryAutoLock } from './autolock.ts';
import { firstTitle } from './note.ts';
import { convert } from './convert.ts';
import { CryptoHelperV3, validateEnvelopeV3 } from './meld/CryptoHelperV3.ts';

const ID = 'meld-encrypt-personal';
const VIEW = 'meld-encrypted-view';

// Personal 3.1.1-r2 has no public API. Keep all runtime shape checks here.
export interface LockTarget {
  containerEl: HTMLElement;
  register(cleanup: () => void): void;
  autoLockAndClose(): void;
}
interface WholeNotes {
  processCreateNewEncryptedNoteCommand(folder: TFolder): Promise<void>;
  settings?: {rememberPassword: boolean; rememberPasswordLevel: string; rememberPasswordTimeout: number};
  showDecryptedTextIfPasswordKnown?(path: string): Promise<boolean>;
  autoLock: { track(target: LockTarget): void; requiresPassword: boolean; enabled: boolean };
}
type Personal = {enabledFeatures?: WholeNotes[]; register(cleanup: () => void): void};
type Host = App & {
  plugins: {plugins: Record<string, Personal | undefined>};
  commands: {executeCommandById(id: string): boolean};
};

export function personal(app: App) {
  const installed = (app as Host).plugins.plugins;
  if (installed['meld-encrypt']) throw new Error('请先停用原版 Meld Encrypt，只启用个人版。');
  const plugin = installed[ID];
  if (!plugin) throw new Error('请启用 Meld Encrypt 个人版。未创建明文文件。');
  return plugin;
}

function wholeNotes(app: App) {
  const feature = personal(app).enabledFeatures?.find(f =>
    typeof f.processCreateNewEncryptedNoteCommand === 'function' && typeof f.autoLock?.track === 'function');
  if (!feature) throw new Error('当前个人版接口不兼容，已停止操作。请检查 Meld Encrypt Personal 版本。');
  return feature;
}

type Editor = MarkdownView & { isSavingInProgress: boolean; saveInProgress?: Promise<void>; isSavingEnabled: boolean; autoLocked: boolean; isUnlocking: boolean; autoLockAndClose(): void;
  passwordAndHint?: {password:string} | null; encryptedData?: {encodedData:string} | null };

export function checkEncrypted(file: TFile) {
  if (!['mdenc','encrypted'].includes(file.extension))
    throw new Error('日记类型已改变，请重新打开目录。');
  if (file.stat.size === 0)
    throw new Error(file.name + ' 是空文件，无法验证密码。请等待同步完成或检查备份。');
}

export function unlocked(leaf: WorkspaceLeaf, file: TFile) {
  const view = leaf.view as Editor;
  return view instanceof MarkdownView && view.getViewType() === VIEW && view.file === file
    && view.isSavingEnabled && !view.autoLocked && !view.isUnlocking && !view.contentEl.inert;
}

// Obsidian's runtime constructor takes the app. Never insert these leaves into
// a tab group, record them as closed tabs, or change the user's active leaf.
const background = new Set<WorkspaceLeaf>();
export function backgroundLeaf(app: App) {
  const Leaf = WorkspaceLeaf as unknown as new (app: App) => WorkspaceLeaf;
  const leaf = new Leaf(app);
  const empty = leaf.view;
  if (!empty || leaf.parent || typeof leaf.open !== 'function')
    throw new Error('当前 Obsidian 无法创建独立编辑器，请使用「原文」。');
  background.add(leaf);
  // Personal also calls detach on cancellation and on automatic lock.
  leaf.detach = () => {
    if (background.delete(leaf) && leaf.view !== empty) void leaf.open(empty);
  };
  return leaf;
}

export async function loadBackground(leaf: WorkspaceLeaf, file: TFile) {
  const state = {type:file.extension === 'md' ? 'markdown' : VIEW,
    state:{file:file.path,mode:'source'},active:false,popstate:true};
  await leaf.setViewState(state);
  if (leaf.isDeferred) await leaf.loadIfDeferred();
}

export type InlineEdit = {leaf: WorkspaceLeaf; saving?: Promise<void>};
export const editing = new WeakMap<TFile,InlineEdit>();

export function releaseBackground(leaf: WorkspaceLeaf) {
  // A lock in progress owns the final write and detach, even if the pane is gone.
  if (background.has(leaf) && !(leaf.view as Editor).autoLocked) leaf.detach();
}

// Personal can return early from save() during a previous write.
export async function saveEditor(leaf: WorkspaceLeaf, file: TFile) {
  const view = leaf.view as Editor;
  if (file.extension !== 'md' && view.isSavingInProgress) await view.saveInProgress;
  if (leaf.view !== view || view.file !== file || (file.extension !== 'md' && !unlocked(leaf,file)))
    throw new Error('编辑器已切换或上锁，请重新打开日记核对内容。');
  await view.save();
  if (file.extension !== 'md' && view.isSavingInProgress) await view.saveInProgress;
}

// An invitation to resume through Personal, never a second password cache.
export class DiarySession {
  private feature?: WholeNotes;
  private owner?: Personal;
  private unregister?: () => void;
  private revision = 0;
  private lastLookup = 0;
  private source?: TFile;
  private watched = new WeakSet<Editor>();
  private listeners = new AbortController();

  constructor(private app: App, private folder: () => string, private hide: () => void,
    private autoLock: DiaryAutoLock, private sharedUnlock: () => void) {}

  watchPersonal() {
    const owner = personal(this.app);
    if (owner === this.owner) return;
    this.owner = owner;
    // A sidebar may still contain titles after the last editor was closed.
    // Do not keep an unloaded diary plugin alive through Personal's lifecycle.
    const ref = new WeakRef(this);
    owner.register(() => {
      const session = ref.deref();
      if (session?.owner !== owner) return;
      session.forget();
      session.hide();
      session.owner = undefined;
    });
  }

  forget() {
    this.autoLock.reset();
    this.revision++;
    this.listeners.abort();
    this.listeners = new AbortController();
    this.unregister?.();
    this.unregister = undefined;
    this.feature = undefined;
    this.source = undefined;
    this.lastLookup = 0;
    this.watched = new WeakSet();
  }

  get generation() { return this.revision; }

  active(feature: WholeNotes) {
    return this.feature === feature && !feature.autoLock.requiresPassword;
  }

  // Personal has separate sliding password and idle timeouts. Only real
  // activity in a diary may refresh a still-live cache, never an idle timer.
  observe(container: HTMLElement, signal: AbortSignal) {
    const activity = (event: Event) => {
      if (event.isTrusted) this.activity();
    };
    for (const type of ['keydown','pointerdown','wheel','touchmove','input'])
      container.addEventListener(type,activity,{capture:true,passive:true,signal});
  }

  private activity() {
    this.autoLock.activity();
    const app = this.app;
    const feature = this.feature;
    const settings = feature?.settings;
    const file = this.source;
    const now = Date.now();
    if (!feature || !file || !feature.autoLock.enabled || feature.autoLock.requiresPassword ||
        !settings?.rememberPassword || !settings.rememberPasswordTimeout ||
        !['vault','parentPath'].includes(settings.rememberPasswordLevel) ||
        now - this.lastLookup < 60000 || !file.path.startsWith(this.folder() + '/') ||
        app.vault.getFileByPath(file.path) !== file) return;
    const features = (app as Host).plugins.plugins[ID]?.enabledFeatures;
    if (!features?.includes(feature)) return;
    const lookup = features.find(f => typeof f.showDecryptedTextIfPasswordKnown === 'function')
      ?.showDecryptedTextIfPasswordKnown;
    if (!lookup) return;
    this.lastLookup = now;
    // In Personal 3.1.1-r2 this performs getByPathAsync, then invokes the
    // renderer. Discard the result locally. No prompt, decrypt or cache write.
    void lookup.call({showDecryptedResultForPassword: () => false},file.path)
      .catch(() => { /* Leave expiry to Personal if the interface changes. */ });
  }

  remember(feature: WholeNotes, view: Editor, file: TFile, shared: boolean) {
    if (feature.autoLock.requiresPassword) return;
    this.autoLock.arm();
    if (!background.has(view.leaf) && !this.watched.has(view)) {
      this.watched.add(view);
      this.observe(view.containerEl,this.listeners.signal);
      view.register(() => {
        // Personal disables saving before Lock & Close, unlike normal tab closure.
        if (!this.watched.has(view) || view.isSavingEnabled || view.autoLocked) return;
        this.forget();
        this.hide();
      });
    }
    if (!shared) return;
    this.source = file;
    if (this.active(feature)) return;
    this.unregister?.();
    this.feature = feature;
    queueMicrotask(() => {
      if (this.active(feature)) this.sharedUnlock();
    });
    // Keep Personal's timeout running even with every diary tab closed.
    // Only real editors and review panes should report user activity.
    feature.autoLock.track({
      containerEl: document.createElement('div'),
      register: fn => { this.unregister = fn; },
      autoLockAndClose: () => {
        if (this.feature !== feature) return;
        this.forget();
        this.hide();
      }
    });
  }
}

export class DiaryApi {
  private readonly feature: WholeNotes;
  constructor(private app: App, private session: DiarySession) {
    this.feature = wholeNotes(app);
    this.session.watchPersonal();
  }

  get sharedPassword() {
    const settings = this.feature.settings;
    return !!settings?.rememberPassword && ['vault','parentPath'].includes(settings.rememberPasswordLevel);
  }

  get canResume() {
    return this.sharedPassword && this.session.active(this.feature);
  }

  remember(leaf: WorkspaceLeaf, file: TFile) {
    if (unlocked(leaf,file) && wholeNotes(this.app) === this.feature)
      this.session.remember(this.feature,leaf.view as Editor,file,this.sharedPassword);
  }

  lock(folder?: string) {
    // A normal Lock & Close saves an already-open editor. In-flight decrypts
    // need Personal's cancellation path or they could refill its cache later.
    for (const leaf of [...background,...this.app.workspace.getLeavesOfType(VIEW)]) {
      const view = leaf.view as Editor;
      if (folder && !background.has(leaf) && !view.file?.path.startsWith(folder + '/')) continue;
      if (folder || background.has(leaf) || view.isUnlocking || (view.file && editing.get(view.file)?.leaf === leaf)) view.autoLockAndClose?.();
    }
    const {commands} = this.app as Host;
    if (!commands.executeCommandById(ID + ':clear-password-cache') && folder)
      throw new Error('未能清除密码缓存，请检查 Meld Encrypt 个人版。');
    if (folder) return;
    if (!commands.executeCommandById(ID + ':close-and-forget'))
      throw new Error('请用 Meld Encrypt 的锁定命令关闭加密笔记。');
  }

  private async blankFrom(source: TFile, current: () => boolean) {
    const task = new AbortController();
    const path = source.path;
    let blank: string | undefined;
    try {
      await this.review(document.createElement('div'), [source], task.signal, async (_, __, ___, leaf) => {
        if (task.signal.aborted || !current()) return;
        const view = leaf.view as Editor;
        if (!view.passwordAndHint?.password || !view.encryptedData?.encodedData)
          throw new Error('请先在 Meld 中打开并保存一篇有效的加密日记。');
        // Only use these credentials inside the lifetime of the unlocked editor.
        const envelope = await new CryptoHelperV3().encryptEnvelope('',view.passwordAndHint.password);
        if (task.signal.aborted || !current() || source.path !== path || !this.canResume ||
            !unlocked(leaf,source) || this.app.vault.getFileByPath(path) !== source) return;
        blank = JSON.stringify({...envelope,hint:''});
      }, () => task.abort(), false);
      return blank;
    } finally {
      task.abort();
    }
  }

  async create(path: string, candidates: TFile[], current: () => boolean): Promise<TFile | null> {
    const { vault } = this.app;
    const parentPath = path.slice(0, path.lastIndexOf('/'));
    const folder = vault.getFolderByPath(parentPath);
    if (!folder || !path.endsWith('.mdenc') || !current()) return null;
    const eligible = candidates.filter(f => f.extension !== 'md' &&
      (this.feature.settings?.rememberPasswordLevel === 'vault' || f.parent === folder));
    const open = this.app.workspace.getLeavesOfType(VIEW);
    const active = this.app.workspace.activeLeaf;
    const source = eligible.find(f => active && unlocked(active,f)) ??
      eligible.find(f => open.some(l => unlocked(l,f))) ?? eligible.find(f => f.stat.size > 0) ?? eligible[0];
    let created: TFile | null = null;
    // Only this invocation redirects the default Untitled filename. No changes to
    // the real plugin, app or vault. Personal still prompts, encrypts and opens.
    const create = async (_suggested: string, ciphertext: string) => {
      if (created || !current() || wholeNotes(this.app) !== this.feature ||
          vault.getFolderByPath(parentPath) !== folder || vault.getAbstractFileByPath(path))
        throw new Error('日期或目录已发生变化，请重新选择。');
      validateEnvelopeV3(JSON.parse(ciphertext));
      created = await vault.create(path, ciphertext);
      return created;
    };
    if (this.sharedPassword && source) {
      const blank = await this.blankFrom(source,current);
      if (!blank || !current() || !this.canResume) return null;
      // Let Personal handle the cache, password prompt and lock state exactly as
      // when opening an existing note. Its first save encrypts the heading afresh.
      const file = await create(path, blank);
      if (this.canResume && wholeNotes(this.app) === this.feature) {
        const leaf = this.app.workspace.getLeaf('tab');
        await leaf.openFile(file);
        if (unlocked(leaf, file)) return file;
      }
      // Personal detaches the tab on cancel. Remove only our unchanged blank.
      if (!this.app.workspace.getLeavesOfType(VIEW).some(l => l.getViewState().state?.file === path)
          && vault.getFileByPath(path) === file && await vault.read(file) === blank
          && file.path === path && vault.getFileByPath(path) === file)
        await vault.trash(file, false);
      return null;
    }
    const scopedApp = Object.create(this.app, {vault:{value: Object.create(vault, {create:{value:create}})}});
    const scopedFeature = Object.create(this.feature, {plugin:{value:{app:scopedApp}}});
    await this.feature.processCreateNewEncryptedNoteCommand.call(scopedFeature, folder);
    return created;
  }

  convert(files: TFile[], current: () => boolean) {
    return convert(this.app, files, () => current() && wholeNotes(this.app) === this.feature,
      this.feature.autoLock);
  }

  // Never open a password dialog just because a month scrolled into view.
  // Personal supplies only the credential already remembered for this path.
  async cachedPreview(file: TFile, signal: AbortSignal) {
    const generation = this.session.generation;
    const path = file.path;
    const current = () => !signal.aborted && generation === this.session.generation &&
      this.canResume && file.path === path && this.app.vault.getFileByPath(path) === file;
    const saving = editing.get(file)?.saving;
    if (saving) await saving;
    if (!current()) return null;
    const open = this.app.workspace.getLeavesOfType(VIEW).find(l => unlocked(l,file));
    if (open && open.view instanceof MarkdownView) return open.view.editor.getValue();
    const lookup = personal(this.app).enabledFeatures?.find(f => f.showDecryptedTextIfPasswordKnown)
      ?.showDecryptedTextIfPasswordKnown;
    if (!lookup) return null;
    const envelope = JSON.parse(await this.app.vault.read(file));
    if (!current()) return null;
    let text: string | null = null;
    await lookup.call({showDecryptedResultForPassword: async (_: unknown, password: string) => {
      if (!password || !current()) return false;
      text = await new CryptoHelperV3().decryptEnvelope(envelope,password);
      return text !== null;
    }},path);
    return current() ? text : null;
  }

  async review(containerEl: HTMLElement, files: TFile[], signal: AbortSignal,
    display: (file: TFile, text: string, title: string, leaf: WorkspaceLeaf) => void | Promise<void>, hide: () => void, resume: boolean) {
    const {workspace} = this.app;
    const generation = this.session.generation;
    let reader: WorkspaceLeaf | undefined;
    const watched = new Map<MarkdownView,TFile>();
    const stop = () => { if (!signal.aborted) hide(); };
    // Closing or locking any editor used by this review invalidates its previews.
    const check = () => {
      const open = workspace.getLeavesOfType(VIEW);
      for (const [view, file] of watched) {
        if (view.leaf.view !== view || view.file !== file || !open.includes(view.leaf)) return stop();
      }
    };
    const layout = workspace.on('layout-change', check);
    signal.addEventListener('abort', () => {
      workspace.offref(layout);
      watched.clear();
    }, {once:true});
    this.feature.autoLock.track({
      containerEl, register: fn => signal.addEventListener('abort', fn, {once:true}),
      autoLockAndClose: stop
    });
    if (resume && !this.canResume) return stop();
    try {
      for (const file of files) {
        if (signal.aborted) return;
        checkEncrypted(file);
        if (wholeNotes(this.app) !== this.feature || this.app.vault.getFileByPath(file.path) !== file)
          throw new Error('加密插件或文件状态已变化，请重新打开回顾。');
        let leaf = workspace.getLeavesOfType(VIEW).find(l => unlocked(l,file));
        if (leaf) watched.set(leaf.view as MarkdownView,file);
        else {
          // Wait for an inline edit to reach disk before reading it back.
          const saving = editing.get(file)?.saving;
          if (saving) await saving;
          if (signal.aborted || generation !== this.session.generation) return;
          leaf = reader ??= backgroundLeaf(this.app);
          await loadBackground(leaf,file);
        }
        if (signal.aborted) return;
        if (generation !== this.session.generation || !unlocked(leaf,file) || wholeNotes(this.app) !== this.feature) return stop();
        this.remember(leaf,file);
        const text = (leaf.view as MarkdownView).editor.getValue();
        await display(file,text,firstTitle(text),leaf);
      }
    } finally {
      if (reader) releaseBackground(reader);
    }
  }
}
