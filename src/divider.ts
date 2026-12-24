import type { App } from 'obsidian';

const key = 'diary:directory-width';

export function directoryDivider(app: App, layout: HTMLElement, history: HTMLElement) {
  const handle = history.createDiv({cls:'diary-divider',attr:{
    role:'separator',tabindex:'0','aria-label':'调整日记目录宽度','aria-orientation':'vertical'
  }});
  const apply = (width: number) => layout.style.setProperty('--diary-preferred-width',width + 'px');
  const saved = app.loadLocalStorage(key);
  if (Number.isFinite(saved) && saved > 0) apply(saved);

  // Keep the preferred width when a smaller window temporarily constrains it.
  const direction = () => layout.dataset.mode === 'directory' ? 1 : -1;
  const save = () => {
    const width = history.offsetWidth;
    apply(width);
    app.saveLocalStorage(key,width);
  };
  let drag: {id:number; x:number; width:number} | undefined;
  handle.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    drag = {id:e.pointerId,x:e.clientX,width:history.offsetWidth};
    handle.addClass('is-dragging');
  };
  handle.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    apply(drag.width + direction() * (e.clientX - drag.x));
  };
  handle.onlostpointercapture = e => {
    if (drag?.id !== e.pointerId) return;
    if (history.offsetWidth && history.offsetWidth !== drag.width) save();
    drag = undefined;
    handle.removeClass('is-dragging');
  };
  handle.onkeydown = e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    apply(history.offsetWidth + direction() * (e.key === 'ArrowLeft' ? -10 : 10));
    save();
  };
}
