import { App, FileView, Modal, Setting, TFile } from 'obsidian';
import { CryptoHelperV3 } from './meld/CryptoHelperV3.ts';
import type { LockTarget } from './api.ts';

type Timer = {track(target: LockTarget): void};

// Personal's conversion command renames the original before writing. For a batch,
// keep each original until its own ciphertext has been read back and verified.
export async function convert(app: App, files: TFile[], current: () => boolean, timer: Timer) {
  const {vault, workspace} = app;
  const tasks = files.map(file => ({file, path: file.path, target: file.path + 'enc'}));
  if (!tasks.length || !current()) return 0;
  function isOpen(file: TFile) {
    let open = false;
    workspace.iterateAllLeaves(({view}) => {
      if (view instanceof FileView && view.file === file) open = true;
    });
    return open;
  }
  for (const {file,path,target} of tasks) {
    if (!path.endsWith('.md') || isOpen(file) || vault.getAbstractFileByPath(target))
      throw new Error('请关闭待转换笔记并排除同名密文后重试。');
  }
  const modal = new Modal(app);
  modal.setTitle('本批日记的加密密码');
  modal.contentEl.createEl('p', {text:'仅用于本次转换，不读取或保存个人版密码。可使用与现有日记相同的密码。'});
  const input = (label: string) => {
    const row = modal.contentEl.createEl('label', {text:label});
    return row.createEl('input',{type:'password',attr:{autocomplete:'new-password'}});
  };
  const first = input('密码');
  const again = input('确认密码');
  const warning = modal.contentEl.createEl('p');
  let locked = false;
  let unregister = () => {};
  let count = 0;
  let password = '';
  const helper = new CryptoHelperV3();
  try {
    await new Promise<void>(resolve => {
      new Setting(modal.contentEl).addButton(b => b.setButtonText('取消').onClick(() => modal.close()))
        .addButton(b => b.setButtonText('开始转换').setCta().onClick(() => {
          if (!first.value || first.value !== again.value) {
            warning.setText('密码不能为空，两次输入需一致。');
            return;
          }
          password = first.value;
          modal.close();
        }));
      modal.onClose = () => { first.value = again.value = ''; resolve(); };
      modal.open();
      timer.track({containerEl: modal.containerEl, register: fn => {unregister = fn;},
        autoLockAndClose: () => { locked = true; password = ''; modal.close(); }});
    });
    if (!password) return 0;
    for (const {file,path,target} of tasks) {
      const unchanged = () => !locked && current() && file.path === path && vault.getAbstractFileByPath(path) === file && !isOpen(file);
      if (!unchanged()) break;
      const text = await vault.read(file);
      const encoded = JSON.stringify({...await helper.encryptEnvelope(text, password), hint:''}, null, 2);
      if (!unchanged()) break;
      const copy = await vault.create(target, encoded);
      const stored = await vault.read(copy);
      if (stored !== encoded || await helper.decryptEnvelope(JSON.parse(stored), password) !== text
        || await vault.read(copy) !== encoded || await vault.read(file) !== text || !unchanged()
        || copy.path !== target || vault.getAbstractFileByPath(target) !== copy) {
        throw new Error('转换中断，已保留原文。请检查文件变化或重新扫描。');
      }
      await vault.trash(file, false);
      count++;
    }
    return count;
  } finally {
    password = '';
    unregister();
  }
}
