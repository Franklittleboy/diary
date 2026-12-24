// Keep the source offsets so editing a title never rebuilds the rest of the note.
function heading(text: string) {
  let fence = '';
  for (const match of text.matchAll(/^[^\r\n]*/gm)) {
    const line = match[0];
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = '';
    } else if (!fence) {
      const prefix = /^ {0,3}#\s+/.exec(line);
      if (!prefix) continue;
      const title = line.trim().slice(1).replace(/\s+#+\s*$/, '').trim();
      const start = match.index + prefix[0].length;
      return {title,start,end:start + title.length};
    }
  }
}

export function firstTitle(text: string) {
  return heading(text)?.title ?? '';
}

export function preview(text: string) {
  return text.replace(/^ {0,3}#[ \t]+[^\r\n]*(?:\r?\n)*/, '');
}

export function editPart(text: string, title: boolean) {
  if (title) {
    const h = heading(text);
    if (h) return {value:h.title, replace:(value: string) => text.slice(0,h.start) + value + text.slice(h.end)};
    const start = /^---\r?\n[\s\S]*?^---[ \t]*(?:\r?\n|$)/m.exec(text);
    const at = start?.index === 0 ? start[0].length : 0;
    const prefix = text.slice(0,at);
    const before = prefix && !prefix.endsWith('\n') ? prefix + '\n' : prefix;
    return {value:'', replace:(value: string) => value ? before + '# ' + value + '\n\n' + text.slice(at) : text};
  }
  const body = preview(text);
  const prefix = text.slice(0,text.length-body.length);
  return {value:body, replace:(value: string) =>
    prefix + (prefix && !prefix.endsWith('\n') && value ? '\n\n' : '') + value};
}
