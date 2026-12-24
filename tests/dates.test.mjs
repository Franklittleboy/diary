import {test} from 'node:test';
import assert from 'node:assert/strict';
import {today, monthGrid, shift, isDate, moveDay, folderName, indexDays, yearSummary, searchPlan} from '../src/dates.ts';

test('range search includes boundary months, skips conflicts and respects encrypted mode', () => {
  const entry = (extension,basename) => ({extension,basename});
  const days = new Map([
    ['2025-11-30',[entry('mdenc','before')]],
    ['2025-12-01',[entry('encrypted','first')]],
    ['2025-12-02',[entry('md','plain')]],
    ['2026-01-01',[entry('mdenc','a'),entry('mdenc','b')]],
    ['2026-01-31',[entry('mdenc','last')]],
    ['2026-02-01',[entry('mdenc','after')]],
  ]);
  const secure = searchPlan(days,'2025-12','2026-01',true);
  assert.deepEqual(secure.files.map(f=>f.basename),['last','first']);
  assert.deepEqual([secure.duplicates,secure.blocked],[1,1]);
  assert.deepEqual(searchPlan(days,'2025-12','2025-12',false).files.map(f=>f.basename),['plain','first']);
  assert.deepEqual(searchPlan(days,'2024-10','2024-12',true).files,[]);
});

test('annual totals and consecutive dates include leap days and stop at year boundaries', () => {
  const dates = new Set(['2023-12-31','2024-01-01','2024-02-28','2024-02-29','2024-02-29',
    '2024-03-01','2024-03-03','2024-12-31','2025-01-01']);
  const {months,total,active,longest} = yearSummary(2024,dates);
  assert.equal(months.length,12);
  assert.equal(months[1].recorded,2);
  assert.equal(months.reduce((sum,m) => sum+m.count,0),366);
  assert.deepEqual([total,active,longest],[6,4,3]);
  assert.equal(yearSummary(2025,dates).longest,1);
  const empty = yearSummary(2026,dates);
  assert.equal(empty.months.reduce((sum,m) => sum+m.count,0),365);
  assert.deepEqual([empty.total,empty.active,empty.longest],[0,0,0]);
});

test('local day and Monday-first calendar include leap days', () => {
  assert.equal(today(new Date(2024,1,29,0,1)), '2024-02-29');
  assert.deepEqual(monthGrid('2024-02'), {count:29,offset:3});
  assert.deepEqual(monthGrid('2026-02'), {count:28,offset:6});
  assert.equal(shift('2025-12',1), '2026-01');
  assert.equal(shift('2026-01',-1), '2025-12');
  assert.equal(isDate('2024-02-29'), true);
  for (const name of ['2023-02-29','2026-04-31','2026-13-01','2026-01-00','x/2026-01-01'])
    assert.equal(isDate(name), false);
});

test('reject unsafe folders and the vault root', () => {
  for (const dir of ['', '/', '.', '..', '/notes', '../notes','notes/../test', '.obsidian', 'D:/vault', 'A//B'])
    assert.throws(() => folderName(dir));
  assert.equal(folderName(' 私人/日记/ '), '私人/日记');
});

test('scan only inside the chosen folder, report non-dates and preserve duplicate days', () => {
  const paths = ['Diary/a/2026-12-11.mdenc','Diary/2026-12-11.md','Diary/b/readme.md',
    'Diary/2024-02-29.encrypted','Diary/2026-12-12.png','Diary2/2026-12-13.md'];
  const files = paths.map(path => {
    const [basename,extension] = path.split('/').pop().split('.');
    return {path,basename,extension};
  });
  const {days,plain} = indexDays(files,'Diary');
  assert.equal(days.size, 2);
  assert.deepEqual(days.get('2026-12-11'),files.slice(0,2));
  assert.deepEqual(plain,files.slice(1,3));
});

test('keep non-date notes visible without guessing dates or including attachments', () => {
  const paths = ['Diary/2026-12-23.mdenc','Diary/1222.mdenc','Diary/2.mdenc','Diary/测试1.mdenc',
    'Diary/sub/2026-02-30.encrypted','Diary/sub/杂记.md','Diary/image.png','Other/笔记.md'];
  const files = paths.map(path => {
    const [basename,extension] = path.split('/').pop().split('.');
    return {path,basename,extension};
  });
  const {days,undated} = indexDays(files,'Diary');
  assert.deepEqual([...days.keys()], ['2026-12-23']);
  assert.deepEqual(undated,files.slice(1,6));
});

test('month keyboard navigation clamps the day and respects calendar limits', () => {
  assert.equal(moveDay('2024-03-31','PageUp'),'2024-02-29');
  assert.equal(moveDay('2025-01-31','PageDown'),'2025-02-28');
  assert.equal(moveDay('2025-01-01','ArrowLeft'),'2024-12-31');
  assert.equal(moveDay('2024-02-25','ArrowDown'),'2024-03-03');
  assert.equal(moveDay('2026-03-10','ArrowUp'),'2026-03-03');
  for (const [date,key] of [['1000-01-01','PageUp'],['9999-12-31','ArrowRight'],
    ['9999-12-31','PageDown'],['2024-03-01','Enter'],['2024-02-30','ArrowUp']])
    assert.equal(moveDay(date,key),undefined);
});
