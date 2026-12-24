import { pad, today, yearSummary } from './dates.ts';

export function yearCalendar(parent: HTMLElement, year: number, days: Set<string>, selected: string,
  visit: (month: string, day?: string) => void) {
  const current = today();
  const {months,total,active,longest} = yearSummary(year,days);
  const stats = parent.createDiv('diary-year-stats');
  stats.createEl('strong',{text:'记录 ' + total + ' 天'});
  stats.createSpan({text:'共 ' + active + ' 个月'});
  stats.createSpan({text:'最长连续 ' + longest + ' 天'});
  const grid = parent.createDiv('diary-year-grid');
  const cells: HTMLButtonElement[] = [];
  for (const {key,offset,count,recorded} of months) {
    const section = grid.createEl('section');
    const header = section.createEl('button',{cls:'diary-month-name',attr:{'aria-label':'查看 ' + key}});
    header.createEl('strong',{text:Number(key.slice(5)) + ' 月'});
    header.createSpan({text:recorded + ' 天'});
    header.onclick = () => visit(key);
    const calendar = section.createDiv('diary-month-days');
    for (const name of '一二三四五六日') calendar.createSpan({text:name});
    for (let i=0; i<offset; i++) calendar.createSpan();
    const focusDay = [selected,current].find(d => d.startsWith(key)) ?? key + '-01';
    for (let n=1; n<=count; n++) {
      const day = key + '-' + pad(n);
      const has = days.has(day);
      const label = day + (has ? ' 有日记' : ' 无日记');
      const cell = calendar.createEl('button',{text:String(n),attr:{'aria-label':label, title:label}});
      cell.dataset.day = day;
      cell.tabIndex = day === focusDay ? 0 : -1;
      if (has) cell.addClass('diary-recorded');
      if (day === current) cell.setAttribute('aria-current','date');
      if (day === selected) cell.setAttribute('aria-pressed','true');
      cell.onclick = () => visit(key,day);
      cells.push(cell);
    }
  }
  // One tab stop per month, with arrow navigation across month boundaries.
  grid.onkeydown = event => {
    const step = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[event.key];
    const index = cells.indexOf(event.target as HTMLButtonElement);
    if (!step || index < 0 || event.altKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    cells[index+step]?.focus();
  };
}
