import type { Upstream } from './runtime';

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const tabStops = 'button:enabled:not([tabindex="-1"]),input:enabled:not([tabindex="-1"]),textarea:enabled,select:enabled,a[href],summary,[tabindex="0"]';
const fields = 'input:not([type="hidden"]):not([type="search"]):not([readonly]),textarea:not([readonly]),select';
const tableActions = 'tr[data-act],th[data-act],td[data-act]';
const value = (field: Field) => field instanceof HTMLInputElement && ['checkbox','radio'].includes(field.type)
  ? String(field.checked) : field.value;

export function installDialogBoundary(ui: Upstream) {
  const original = ui.modal;
  const showLightbox = ui.lightbox;
  let formulaOpener: HTMLElement | null = null;
  let editor: HTMLElement | null = null;
  let saved = new Map<Field,string>();
  let questionDraft: string | undefined;
  let warning: HTMLElement | undefined;
  let editFocus: HTMLElement | null = null;
  let opener: HTMLElement | null = null;
  const controller = new AbortController();
  const { signal } = controller;
  const dismissWarning = () => {
    warning?.remove(); warning = undefined;
    if (editFocus?.isConnected) editFocus.focus({preventScroll:true});
    else editor?.focus();
    editFocus = null;
  };
  ui.modal = function (options: Upstream) {
    const active = document.activeElement;
    const previous = active instanceof HTMLElement && !active.closest('#modalHost') ? active : opener;
    const result = original.call(this, { ...options, onClose() {
      warning = undefined; editor = null; saved.clear();
      options.onClose?.();
      if (previous?.isConnected && !document.querySelector('#modalHost .modal')) previous.focus({preventScroll:true});
    }});
    opener = previous;
    editor = document.querySelector('#modalHost .modal');
    if (!editor) return result;
    const title = editor.querySelector<HTMLElement>('.modal-title');
    if (title && !editor.hasAttribute('aria-label') && !editor.hasAttribute('aria-labelledby')) {
      title.id ||= 'cm-workstation-dialog-title'; editor.setAttribute('aria-labelledby', title.id);
    }
    editor.tabIndex = -1;
    if (!editor.contains(document.activeElement)) editor.focus({preventScroll:true});
    const activeEditor = editor;
    const snapshot = () => new Map(Array.from(activeEditor.querySelectorAll<Field>(fields)).map(field => [field,value(field)] as const));
    saved = snapshot();
    questionDraft = editor.querySelector('#qeBody') ? JSON.stringify((window as unknown as Upstream).QE?.q) : undefined;
    // Several editors insert their actual fields immediately after opening an empty dialog shell.
    queueMicrotask(() => { if (editor === activeEditor) for (const [field,initial] of snapshot()) if (!saved.has(field)) saved.set(field,initial); });
    return result;
  };
  ui.lightbox = function (url: string, title?: string) {
    const trigger = document.activeElement;
    const result = showLightbox.call(this, url, title);
    const preview = Array.from(document.querySelectorAll<HTMLElement>('.lightbox')).at(-1);
    if (!preview) return result;
    preview.setAttribute('role','dialog'); preview.setAttribute('aria-modal','true');
    preview.setAttribute('aria-label',title || '图片预览');
    preview.querySelector('button')?.focus();
    preview.addEventListener('click', () => {
      if (!preview.isConnected && trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({preventScroll:true});
    },{signal});
    return result;
  };
  function trapTab(event: KeyboardEvent, scope: HTMLElement) {
    const stops = Array.from(scope.querySelectorAll<HTMLElement>(tabStops)).filter(el => el.getClientRects().length);
    const active = document.activeElement, edge = event.shiftKey ? stops[0] : stops.at(-1);
    if (active === edge || !scope.contains(active) || (event.shiftKey && active === scope)) {
      event.preventDefault(); (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
    }
  }
  function dirty() {
    if (!editor?.isConnected) return false;
    if (typeof ui.modalCtx?.hasUnsavedChanges === 'function') return ui.modalCtx.hasUnsavedChanges();
    if (!Array.from(editor.querySelectorAll('button')).some(button =>
      /^(保存|创建班级|布置$|导入$)/.test(button.textContent?.trim() || ''))) return false;
    if (questionDraft !== undefined && questionDraft !== JSON.stringify((window as unknown as Upstream).QE?.q)) return true;
    return [...saved].some(([field, initial]) => field.isConnected && editor!.contains(field) && !field.disabled && value(field) !== initial);
  }
  function requestDiscard() {
    if (warning?.isConnected) { warning.querySelector('button')?.focus(); return; }
    editFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    warning = document.createElement('div');
    warning.setAttribute('role', 'alertdialog'); warning.setAttribute('aria-label','放弃未保存的修改？');
    warning.className = 'cm-discard-warning';
    warning.innerHTML = '<strong>放弃未保存的修改？</strong><div class="button-group"><button type="button" class="btn btn-dark">继续编辑</button><button type="button" class="btn btn-light">放弃修改</button></div>';
    const [keep, discard] = warning.querySelectorAll('button');
    keep.onclick = dismissWarning; discard.onclick = () => ui.closeModal();
    editor!.prepend(warning); keep.focus({preventScroll:true});
  }
  document.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const formula = event.target.closest<HTMLElement>('[data-act="mx-open"]');
    if (formula) formulaOpener = formula;
    if (!editor?.isConnected || !dirty()) return;
    const exit = event.target.closest('[data-act="modal-mask"],[data-act="modal-close"]');
    if (!exit || !document.getElementById('modalHost')?.contains(exit)) return;
    event.preventDefault(); event.stopImmediatePropagation(); requestDiscard();
  }, {capture:true,signal});
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
    const preview = document.querySelector<HTMLElement>('.lightbox');
    const formula = document.querySelector<HTMLElement>('#mxe .mxe');
    const overlay = preview || formula;
    if (overlay) {
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopImmediatePropagation();
        overlay.querySelector<HTMLButtonElement>('.modal-x')?.click();
        if (!preview && formulaOpener?.isConnected) formulaOpener.focus({preventScroll:true});
      } else if (event.key === 'Tab') {
        // Keep template slot navigation, while letting a completed formula tab through normally.
        if (formula && event.target instanceof HTMLTextAreaElement && event.target.id === 'mxeIn' &&
            (event.shiftKey || !/\{\}|\[\]/.test(event.target.value))) event.stopImmediatePropagation();
        trapTab(event, overlay);
      }
      return;
    }
    if (editor?.isConnected && !document.querySelector(':popover-open,#pop') &&
        !event.composedPath().some(node => node instanceof ShadowRoot || (node instanceof HTMLSelectElement && node.matches(':open')))) {
      if (event.key === 'Escape' && (warning || dirty())) {
        event.preventDefault(); event.stopImmediatePropagation();
        if (warning) dismissWarning(); else requestDiscard();
        return;
      }
      if (event.key === 'Tab') trapTab(event, warning || editor);
    }
    if (!(event.target instanceof HTMLElement) || !event.target.matches(tableActions) ||
        !['Enter',' '].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
    event.preventDefault(); event.target.click();
  }, {capture:true,signal});
  const enableCells = (node: Element) => {
    if (node.matches(tableActions) && !node.hasAttribute('tabindex')) (node as HTMLElement).tabIndex = 0;
    for (const cell of node.querySelectorAll<HTMLElement>(tableActions)) if (!cell.hasAttribute('tabindex')) cell.tabIndex = 0;
  };
  const observer = new MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) if (node instanceof Element && node.isConnected) enableCells(node);
  });
  for (const id of ['main','modalHost','drawerHost','app']) {
    const root = document.getElementById(id);
    if (root && (id !== 'main' || !document.getElementById('app')?.contains(root))) {
      observer.observe(root, {childList:true, subtree:true}); enableCells(root);
    }
  }
  return () => { ui.modal = original; ui.lightbox = showLightbox; observer.disconnect(); controller.abort(); };
}
