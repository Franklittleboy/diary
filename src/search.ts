export function searchBox(top: HTMLElement, label: string) {
  const box = top.createDiv('diary-search');
  const scope = box.createEl('select',{cls:'dropdown',attr:{'aria-label':'搜索范围'}});
  for (const [value,text] of [['all','全部'],['title','标题'],['body','正文']])
    scope.createEl('option',{value,text});
  const input = box.createEl('input',{type:'search',attr:{
    'aria-label':label, autocomplete:'off', spellcheck:'false', autocorrect:'off'
  }});
  return {scope,input};
}

export function addMatch(parent: () => HTMLElement, day: string, title: string, body: string,
  scope: string, term: string, choose: (day: string) => void) {
  const titleAt = scope === 'body' ? -1 : title.toLowerCase().indexOf(term);
  const at = scope === 'title' ? -1 : body.toLowerCase().indexOf(term);
  if (titleAt < 0 && at < 0) return;
  const row = parent().createEl('button',{cls:'diary-result diary-button'});
  row.dataset.date = day;
  row.createSpan({text:day,cls:'diary-muted'});
  const heading = row.createEl('strong');
  if (titleAt >= 0) {
    heading.append(title.slice(0,titleAt));
    heading.createEl('mark',{text:title.slice(titleAt,titleAt+term.length)});
    heading.append(title.slice(titleAt+term.length));
  } else heading.setText(title || '无标题');
  if (at >= 0) {
    const snippet = row.createSpan({cls:'diary-snippet'});
    const end = at + term.length;
    snippet.append((at > 22 ? '…' : '') + body.slice(Math.max(0,at-22),at));
    snippet.createEl('mark',{text:body.slice(at,end)});
    snippet.append(body.slice(end,end+38) + (body.length > end+38 ? '…' : ''));
  }
  row.onclick = () => choose(day);
}

// Read only the current view's completed previews. No separate text index.
export function monthSearch(top: HTMLElement, main: HTMLElement, entries: Map<string, HTMLDetailsElement>,
  choose: (day: string) => void, signal: AbortSignal, month: () => string) {
  const {scope,input} = searchBox(top,'搜索本月日记');
  const results = main.createDiv('diary-results');
  const status = results.createDiv({cls:'diary-muted',attr:{role:'status'}});
  const list = results.createDiv();
  let savedTop = 0;
  const refresh = () => {
    if (signal.aborted) return;
    const term = input.value.trim().toLowerCase();
    const previews = [...entries].filter(([day,entry]) => day.startsWith(month()) && entry.querySelector('.diary-body'));
    const loaded = previews.filter(([,entry]) => entry.hasAttribute('data-ready'));
    input.disabled = scope.disabled = !loaded.length;
    input.placeholder = loaded.length ? '搜索本月日记' : '读取后可搜索本月';
    const searching = main.hasClass('diary-searching');
    if (term && !searching) savedTop = main.scrollTop;
    main.toggleClass('diary-searching', !!term);
    results.hidden = !term;
    list.empty();
    if (!term) {
      if (searching) main.scrollTop = savedTop;
      return;
    }
    for (const [day,entry] of loaded) {
      const title = entry.querySelector('.diary-title')?.textContent || '';
      const body = entry.querySelector('.diary-body')?.textContent || '';
      addMatch(() => list,day,title,body,scope.value,term,choose);
    }
    const count = list.childElementCount;
    status.setText('已读取 ' + loaded.length + '/' + previews.length + ' 篇 · ' +
      (count ? '找到 ' + count + ' 篇' : '没有匹配的日记'));
  };
  const clear = () => {
    input.value = '';
    list.empty();
    status.empty();
    results.hidden = true;
    if (main.hasClass('diary-searching')) {
      main.removeClass('diary-searching');
      if (!signal.aborted) main.scrollTop = savedTop;
    }
  };
  signal.addEventListener('abort', clear, {once:true});
  input.oninput = scope.onchange = refresh;
  input.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Enter') list.querySelector('button')?.click();
    if (event.key === 'Escape') clear();
  };
  refresh();
  return {refresh,clear};
}
