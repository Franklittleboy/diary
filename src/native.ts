import type { Editor, MarkdownView, TFile } from 'obsidian';

interface NativeEditor {
  editor: Editor;
  parseFrontmatter: boolean;
  load(): void;
  set(text: string, clear: boolean): void;
  show(): void;
  unload(): void;
  destroy(): void;
}

// Obsidian's embedded Markdown editor is internal. Use the host's own
// implementation and let the caller retain the textarea on unsupported builds.
export function mountBody(view: MarkdownView, file: TFile, host: HTMLElement, text: string,
  caret: number, change: (value: string) => void, finish: () => void) {
  const {app} = view;
  const ws = app.workspace as typeof app.workspace & {unsetActiveEditor(owner: object): void};
  const mode = (view as MarkdownView & {editMode?: object}).editMode;
  if (!mode || typeof ws.unsetActiveEditor !== 'function') throw Error('Markdown editor unavailable');
  const Base = Object.getPrototypeOf(mode.constructor) as new
    (app: MarkdownView['app'], el: HTMLElement, owner: object) => NativeEditor;
  const owner = {
    app, file, hoverPopover: null, get editor(): Editor { return native.editor; },
    getMode() { return 'source'; }, syncScroll() {}, saveImmediately() { void view.save(); }
  };
  const native = new Base(app,host,owner);
  const doc = host.ownerDocument;
  const events = new AbortController();
  const dispose = () => {
    events.abort();
    ws.unsetActiveEditor(owner);
    native.unload();
    native.destroy();
    host.remove();
  };
  try {
    native.parseFrontmatter = false;
    native.load();
    native.set(text,true);
    native.show();
    const {editor} = native;
    const ref = ws.on('editor-change', ed => {
      if (ed === editor) change(ed.getValue());
    });
    const {signal} = events;
    signal.addEventListener('abort',()=>ws.offref(ref));
    editor.setCursor(editor.offsetToPos(caret));
    editor.focus();
    if (host.contains(doc.activeElement) && !ws.activeEditor) ws.activeEditor = owner;
    const popup = '.suggestion-container,.menu,.modal-container,.popover';
    host.addEventListener('focusout', () => {
      window.setTimeout(() => {
        if (!signal.aborted && !host.contains(doc.activeElement) && !doc.querySelector(popup)) finish();
      },0);
    },{signal});
    doc.addEventListener('pointerdown',e => {
      const target = e.target as HTMLElement;
      if (!host.contains(target) && !target.closest(popup)) finish();
    },{capture:true,signal});
    host.addEventListener('keydown',e => {
      if (e.isComposing || doc.querySelector(popup)) return;
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        finish();
      }
    },{signal});
    return dispose;
  } catch (e) {
    dispose();
    throw e;
  }
}
