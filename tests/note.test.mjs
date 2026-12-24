import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editPart, firstTitle, preview } from '../src/note.ts';

test('editing keeps heading syntax, blank lines and Markdown in the other field', () => {
  const raw = '  #   旧标题 ###  \r\n\r\n正文\r\n\r\n## 第二节';
  assert.equal(firstTitle(raw),'旧标题');
  assert.equal(editPart(raw,true).replace('新标题'),raw.replace('旧标题','新标题'));
  const body = editPart(raw,false);
  assert.equal(body.value,'正文\r\n\r\n## 第二节');
  assert.equal(body.replace('换行\n正文'),'  #   旧标题 ###  \r\n\r\n换行\n正文');
});

test('empty notes and title-only notes can receive either field first', () => {
  assert.equal(preview('# '),'');
  assert.equal(editPart('# ',true).replace('标题'),'# 标题');
  assert.equal(editPart('# 标题',false).replace('正文'),'# 标题\n\n正文');
  assert.equal(editPart('',false).replace('正文'),'正文');
  assert.equal(editPart('正文',true).replace('标题'),'# 标题\n\n正文');
});

test('a later heading is edited in place and code blocks stay intact', () => {
  const raw = '~~~\n# 示例\n~~~\n\n# 标题\n原文';
  assert.equal(preview(raw),raw);
  assert.equal(firstTitle(raw),'标题');
  assert.equal(editPart(raw,true).replace('新题'),raw.replace('标题','新题'));
  const meta = '---\ntags: [a]\n---\n';
  assert.equal(editPart(meta+'正文',true).replace('标题'),meta+'# 标题\n\n正文');
});
