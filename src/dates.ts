export const pad = (n: number) => String(n).padStart(2, '0');
export const today = (now = new Date()) =>
  now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());

export function monthGrid(month: string) {
  const [year, m] = month.split('-').map(Number);
  const count = new Date(year, m, 0).getDate();
  const offset = (new Date(year, m - 1, 1).getDay() + 6) % 7;
  return { count, offset };
}

export function yearSummary(year: number, days: ReadonlySet<string>) {
  let total = 0, active = 0, run = 0, longest = 0;
  const months = [];
  for (let m=1; m<=12; m++) {
    const key = year + '-' + pad(m);
    const {offset,count} = monthGrid(key);
    let recorded = 0;
    for (let n=1; n<=count; n++) {
      if (days.has(key + '-' + pad(n))) {
        recorded++;
        longest = Math.max(longest, ++run);
      } else run = 0;
    }
    if (recorded) active++;
    total += recorded;
    months.push({key,offset,count,recorded});
  }
  return {months,total,active,longest};
}

export function shift(month: string, step: number) {
  const [year, m] = month.split('-').map(Number);
  return today(new Date(year, m - 1 + step, 1)).slice(0, 7);
}

export function isDate(day: string) {
  return /^[1-9]\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(day)
    && Number(day.slice(8)) <= monthGrid(day.slice(0, 7)).count;
}

export function moveDay(day: string, key: string) {
  const step = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[key];
  if (!isDate(day)) return;
  const date = new Date(day + 'T12:00:00');
  if (step) date.setDate(date.getDate()+step);
  else if (key === 'PageUp' || key === 'PageDown') {
    const month = shift(day.slice(0,7),key === 'PageUp' ? -1 : 1);
    if (!isDate(month + '-01')) return;
    return month + '-' + pad(Math.min(date.getDate(),monthGrid(month).count));
  } else return;
  const next = today(date);
  if (isDate(next)) return next;
}

export function folderName(raw: string) {
  const name = raw.trim().replace(/\/+$/, '');
  if (name.split('/').some(part => !part || part.startsWith('.') || part !== part.trim()
      || /[\\:*?"<>|\x00-\x1f]/.test(part))) {
    throw new Error('请填写库内专用子文件夹，例如 Diary，不能使用根目录、隐藏目录或相对路径。');
  }
  return name;
}

export function indexDays<T extends {path: string; extension: string; basename: string}>(files: T[], folder: string) {
  const days = new Map<string, T[]>();
  const undated: T[] = [];
  const plain: T[] = [];
  for (const f of files) {
    if (!f.path.startsWith(folder + '/')) continue;
    if (f.extension === 'md') plain.push(f);
    else if (!['mdenc', 'encrypted'].includes(f.extension)) continue;
    if (!isDate(f.basename)) {
      undated.push(f);
      continue;
    }
    const group = days.get(f.basename) ?? [];
    group.push(f);
    days.set(f.basename, group);
  }
  return {days, plain, undated};
}

export function searchPlan<T extends {extension: string}>(days: Map<string,T[]>,
  from: string, to: string, encrypted: boolean) {
  const files: T[] = [];
  let duplicates = 0, blocked = 0;
  for (const day of [...days.keys()].sort().reverse()) {
    const month = day.slice(0,7);
    if (month < from || month > to) continue;
    const group = days.get(day)!;
    if (group.length !== 1) duplicates++;
    else if (encrypted && group[0].extension === 'md') blocked++;
    else files.push(group[0]);
  }
  return {files,duplicates,blocked};
}
