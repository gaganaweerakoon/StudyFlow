// Only isolated UI values use the numeric face. Keep prose and editors untouched.
const numberLabel = /^[+−-]?\d+(?:[.,:/–-]\d+)*(?:\s?(?:%|h|m|s|d|hrs?|mins?|pts?|×))?(?:\s+\d+[hms])?$/i;

function markValue(element: Element) {
  if (!(element instanceof HTMLElement)) return;
  const value = element.childElementCount ? '' : element.textContent?.trim();
  const isolated = !!value && numberLabel.test(value) &&
    !element.closest('script,style,textarea,pre,code,[contenteditable],.katex,.ProseMirror');
  element.toggleAttribute('data-numeric-label', isolated);
}

export function observeNumericLabels() {
  document.body.querySelectorAll("*").forEach(markValue);
  const observer = new MutationObserver(changes => {
    for (const change of changes) {
      const parent = change.target instanceof Element ? change.target : change.target.parentElement;
      if (parent) markValue(parent);
      for (const node of change.addedNodes) {
        if (!(node instanceof HTMLElement)) continue;
        markValue(node);
        node.querySelectorAll('*').forEach(markValue);
      }
    }
  });
  observer.observe(document.body, {childList:true, subtree:true, characterData:true});
  return () => observer.disconnect();
}
