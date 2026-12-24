import { Modal, Notice, Setting, TFile } from 'obsidian';
import type Diary from './main.ts';

export function pickDate(diary: Diary, file: TFile, onArchived?: (day: string) => void) {
  const original = file.path;
  const modal = new Modal(diary.app);
  modal.setTitle('按日期归档');
  const el = modal.contentEl;
  el.addClass('diary-archive');
  el.createDiv({cls:'diary-muted',text:'当前文件'});
  el.createEl('code',{text:original});
  const date = new Setting(el).setName('日记日期').controlEl.createEl('input',{
    type:'date',attr:{'aria-label':'日记日期',min:'1000-01-01',max:'9999-12-31'}
  });
  el.createDiv({cls:'diary-muted',text:'归档后'});
  const preview = el.createEl('code');
  el.createEl('p',{text:'仅更改文件名，保留原目录和加密状态。Obsidian 会按库设置处理链接。'});
  const warning = el.createDiv({cls:'diary-warning',attr:{role:'alert'}});
  const actions = new Setting(el);
  const cancel = actions.controlEl.createEl('button',{text:'取消'});
  cancel.onclick = () => modal.close();
  const confirm = actions.controlEl.createEl('button',{cls:'mod-cta',text:'确认归档'});
  const report = (error: unknown) => {
    warning.setText(error instanceof Error ? error.message : '归档失败，请检查文件权限和同步状态。');
    confirm.disabled = true;
  };
  date.oninput = () => {
    warning.empty();
    confirm.disabled = true;
    preview.setText('请选择日期');
    if (!date.value) return;
    try {
      preview.setText(diary.archiveTarget(file,original,date.value));
      confirm.disabled = false;
    } catch (e) {
      preview.setText('无法归档');
      report(e);
    }
  };
  confirm.disabled = true;
  preview.setText('请选择日期');
  confirm.onclick = async () => {
    const day = date.value;
    confirm.disabled = cancel.disabled = date.disabled = true;
    try {
      await diary.archive(file,original,day);
    } catch (e) {
      cancel.disabled = date.disabled = false;
      report(e);
      return;
    }
    modal.close();
    new Notice('已归档到 ' + day);
    onArchived?.(day);
  };
  modal.open();
}

export function chooseDuplicate(diary: Diary, day: string, files: TFile[], onArchived?: (day: string) => void) {
  const modal = new Modal(diary.app);
  modal.setTitle(day + ' · ' + files.length + ' 份日记');
  const el = modal.contentEl;
  el.addClass('diary-duplicates');
  el.createEl('p',{text:'可以逐篇打开核对，或为日期有误的文件选择其他日期。'});
  for (const file of files) {
    const path = file.path;
    const plain = file.extension === 'md';
    const blocked = plain && diary.config.encrypted;
    const row = new Setting(el).setName(path.slice(diary.config.folder.length + 1))
      .setDesc(blocked ? '明文 · 请先在 diary 设置中加密后再打开' : plain ? '明文' : '加密');
    const current = () => {
      if (file.path === path && diary.app.vault.getFileByPath(path) === file) return true;
      modal.close();
      new Notice('文件已移动或被替换，请重新选择日期。');
      return false;
    };
    row.addButton(b => b.setButtonText('打开').setDisabled(blocked).onClick(() => {
      if (!current()) return;
      modal.close();
      void diary.run(() => diary.openFile(file));
    }));
    row.addButton(b => b.setButtonText('改日期').onClick(() => {
      if (!current()) return;
      modal.close();
      pickDate(diary,file,onArchived);
    }));
    row.addButton(b => b.setButtonText('删除').onClick(() => {
      if (!current()) return;
      modal.close();
      diary.requestDelete(file);
    }));
  }
  modal.open();
}
