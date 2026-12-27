// Only materialize months near the reading position. Months are newest first.
export function monthStream(main: HTMLElement, timeline: HTMLElement, months: string[], initial: string,
  add: (key: string, before: boolean) => void, visible: (key: string) => void, signal: AbortSignal) {
  let first = months.indexOf(initial);
  let last = first;
  let frame = 0;
  const win = main.ownerDocument.defaultView!;
  const update = () => {
    frame = 0;
    const height = main.clientHeight;
    if (signal.aborted || first < 0 || !height || !timeline.offsetHeight ||
        timeline.hasClass('diary-single')) return;
    // Fill a short window before prepending, so scrollTop can retain the anchor.
    while (last + 1 < months.length && main.scrollHeight - main.scrollTop < height * 2)
      add(months[++last],false);
    while (first > 0 && main.scrollTop < height) {
      const previous = main.scrollHeight;
      const top = main.scrollTop;
      add(months[--first],true);
      main.scrollTop = top + main.scrollHeight - previous;
    }
    if (main.scrollHeight <= height + 1) return;
    if (main.scrollTop + height >= main.scrollHeight - 1) {
      visible(months[last]);
      return;
    }
    const edge = main.getBoundingClientRect().top + 32;
    for (const block of timeline.querySelectorAll<HTMLElement>('.diary-month-block')) {
      if (block.getBoundingClientRect().bottom > edge) {
        visible(block.dataset.period!);
        break;
      }
    }
  };
  const schedule = () => {
    if (!frame && !signal.aborted) frame = win.requestAnimationFrame(update);
  };
  const resize = new ResizeObserver(schedule);
  resize.observe(main);
  resize.observe(timeline);
  main.addEventListener('scroll',schedule,{passive:true,signal});
  signal.addEventListener('abort',() => {
    resize.disconnect();
    win.cancelAnimationFrame(frame);
  },{once:true});
  return schedule;
}
