// Only materialize months near the reading position. Months are newest first.
export function monthStream(main: HTMLElement, timeline: HTMLElement, months: string[], initial: string,
  add: (key: string, before: boolean) => void, visible: (key: string, day?: string) => void, signal: AbortSignal) {
  let first = months.indexOf(initial);
  let last = first;
  let frame = 0;
  let scrolled = false;
  const win = main.ownerDocument.defaultView!;
  const update = () => {
    frame = 0;
    const followDay = scrolled;
    scrolled = false;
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
    const edge = main.getBoundingClientRect().top + 38;
    for (const block of timeline.querySelectorAll<HTMLElement>('.diary-month-block')) {
      if (block.getBoundingClientRect().bottom > edge) {
        // A resize or switching density shouldn't change an explicitly selected date.
        const current = followDay
          ? Array.from(block.querySelectorAll<HTMLElement>('[data-entry-day]')).find(el =>
              el.getBoundingClientRect().bottom > edge)
          : undefined;
        visible(block.dataset.period!,current?.dataset.entryDay);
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
  main.addEventListener('scroll',() => {
    scrolled = true;
    schedule();
  },{passive:true,signal});
  signal.addEventListener('abort',() => {
    resize.disconnect();
    win.cancelAnimationFrame(frame);
  },{once:true});
  return schedule;
}
