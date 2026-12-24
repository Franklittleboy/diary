import { MarkdownView, Notice, type TFile } from 'obsidian';
import type Diary from './main.ts';
import { backgroundLeaf, editing, type InlineEdit, loadBackground, releaseBackground, saveEditor, unlocked } from './api.ts';
import { mountBody } from './native.ts';
import { editPart } from './note.ts';

export async function editInline(d: Diary, file: TFile, field: HTMLElement, event: MouseEvent,
  source: string, signal: AbortSignal, update: (text: string) => void) {
  const {workspace,vault} = d.app;
  const path = file.path;
  const plain = file.extension === 'md';
  const api = plain ? null : d.api();
  const type = plain ? 'markdown' : 'meld-encrypted-view';
  const title = field.hasClass('diary-title');
  const part = editPart(source,title);
  const range = field.ownerDocument.caretRangeFromPoint(event.clientX,event.clientY);
  const caret = range && range.startContainer === field.firstChild ? range.startOffset : part.value.length;
  // Mirror input into a native editor synchronously so Meld owns every save and lock.
  const existing = workspace.getLeavesOfType(type).find(l => l.view instanceof MarkdownView && l.view.file === file);
  const pending = editing.get(file);
  const leaf = existing ?? backgroundLeaf(d.app);
  const edit: InlineEdit = {leaf};
  const valid = () => leaf.view instanceof MarkdownView && leaf.view.file === file &&
    file.path === path && vault.getFileByPath(path) === file && (plain || unlocked(leaf,file));
  const input = field.createEl('textarea',{cls:'diary-inline',attr:{
    'aria-label':title ? '编辑标题' : '编辑正文',rows:'1',spellcheck:'false',autocomplete:'off'
  }});
  field.replaceChildren(input);
  input.readOnly = true;
  input.value = part.value;
  input.focus({preventScroll:true});
  input.setSelectionRange(caret,caret);
  let current = source;
  let dirty = false;
  let done = false;
  let ready = false;
  let dispose: (() => void) | undefined;
  const release = async () => {
    if (dirty && valid()) await saveEditor(leaf,file);
    if (editing.get(file) === edit) editing.delete(file);
    if (!existing) releaseBackground(leaf);
  };
  const save = () => {
    edit.saving = release();
    void edit.saving.catch(() => {
      if (!valid()) return;
      const notice = new Notice('日记保存失败，请检查权限和磁盘空间。',0);
      leaf.view.register(() => {
        notice.hide();
        if (editing.get(file) === edit) editing.delete(file);
      });
      notice.noticeEl.createEl('button',{text:'重试保存'}).onclick = () => {
        notice.hide();
        if (valid()) save();
      };
    });
  };
  const finish = () => {
    if (done) return;
    done = true;
    signal.removeEventListener('abort',finish);
    input.onblur = input.oninput = input.onkeydown = null;
    dispose?.();
    input.value = '';
    if (!signal.aborted && field.isConnected) update(current);
    if (ready) save();
  };
  signal.addEventListener('abort',finish,{once:true});
  input.onblur = finish;
  input.onkeydown = e => {
    if (e.isComposing) return;
    if (e.key === 'Escape' || (e.key === 'Enter' && (title || e.metaKey || e.ctrlKey))) {
      e.preventDefault();
      input.blur();
    }
  };
  try {
    if (!existing) {
      if (pending?.saving) await pending.saving;
      if (done || signal.aborted) return;
      await loadBackground(leaf,file);
    }
    if (done || signal.aborted) return;
    const view = leaf.view;
    if (!(view instanceof MarkdownView) || !valid()) throw Error('无法编辑，请打开原文检查文件和解锁状态。');
    if (view.editor.getValue() !== source) {
      current = view.editor.getValue();
      throw Error('原文已变化，请核对后重新点击编辑。');
    }
    api?.remember(leaf,file);
    editing.set(file,edit);
    input.readOnly = false;
    const change = (value: string) => {
      if (!valid() || view !== leaf.view || view.editor.getValue() !== current) {
        dirty = false;
        if (valid()) current = view.editor.getValue();
        finish();
        new Notice('原文已切换、修改或锁定，已停止编辑。请打开原文核对。');
        return;
      }
      const next = part.replace(title ? value.replace(/[\r\n]+/g,' ') : value);
      if (next === current) return;
      // Leave the original editor's cursor and unchanged paragraphs alone.
      let from = 0, tail = 0;
      const limit = Math.min(next.length,current.length);
      while (from < limit && next[from] === current[from]) from++;
      while (tail < limit-from && next[next.length-tail-1] === current[current.length-tail-1]) tail++;
      view.editor.replaceRange(next.slice(from,next.length-tail),
        view.editor.offsetToPos(from),view.editor.offsetToPos(current.length-tail));
      current = next;
      dirty = true;
    };
    input.oninput = () => change(input.value);
    if (!title) {
      input.onblur = null;
      const host = field.createDiv('diary-native');
      input.remove();
      try {
        dispose = mountBody(view,file,host,part.value,caret,change,finish);
      } catch (error) {
        console.warn('diary: native editor unavailable',error);
        field.replaceChildren(input);
        input.onblur = finish;
        input.focus({preventScroll:true});
        input.setSelectionRange(caret,caret);
        new Notice('当前 Obsidian 无法嵌入原生编辑器，已切回文本编辑。');
      }
    }
  } catch (error) {
    finish();
    throw error;
  } finally {
    ready = true;
    if (done) void release();
  }
}
