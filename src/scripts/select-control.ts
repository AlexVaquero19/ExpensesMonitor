const controls = new WeakMap<HTMLSelectElement, { trigger: HTMLButtonElement; menu: HTMLDivElement }>();

function closeControl(control: { trigger: HTMLButtonElement; menu: HTMLDivElement }, restoreFocus = false) {
	if (control.menu.matches(':popover-open')) control.menu.hidePopover();
	control.menu.hidden = true;
	control.trigger.setAttribute('aria-expanded', 'false');
	if (restoreFocus) control.trigger.focus();
}

function openControl(select: HTMLSelectElement, control: { trigger: HTMLButtonElement; menu: HTMLDivElement }) {
	closeOtherControls(select);
	control.menu.hidden = false;
	if (typeof control.menu.showPopover === 'function') control.menu.showPopover();
	const rect = control.trigger.getBoundingClientRect();
	const width = Math.min(Math.max(rect.width, 200), window.innerWidth - 24);
	control.menu.style.width = `${width}px`;
	const height = control.menu.getBoundingClientRect().height;
	const spaceAbove = rect.top - 8;
	const spaceBelow = window.innerHeight - rect.bottom - 8;
	const openAbove = spaceBelow < height + 6 && spaceAbove > spaceBelow;
	const top = openAbove ? Math.max(8, rect.top - height - 6) : Math.min(rect.bottom + 6, window.innerHeight - height - 8);
	control.menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
	control.menu.style.top = `${top}px`;
	control.trigger.setAttribute('aria-expanded', 'true');
	(control.menu.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]:not(:disabled)')
		?? control.menu.querySelector<HTMLButtonElement>('[role="option"]:not(:disabled)'))?.focus();
}

function closeOtherControls(active?: HTMLSelectElement) {
	document.querySelectorAll<HTMLSelectElement>('select[data-select-control]').forEach((select) => {
		if (select === active) return;
		const control = controls.get(select);
		if (control) closeControl(control);
	});
}

export function syncSelectControl(select: HTMLSelectElement) {
	const control = controls.get(select);
	if (!control) return;
	const selected = select.selectedOptions[0];
	control.trigger.querySelector('.select-value')!.textContent = selected?.textContent?.trim() ?? '';
	control.trigger.disabled = select.disabled;
	control.trigger.removeAttribute('aria-activedescendant');
	const items: HTMLElement[] = [];
	let lastGroup = '';
	Array.from(select.options).forEach((option, index) => {
		const group = option.parentElement instanceof HTMLOptGroupElement ? option.parentElement.label : '';
		if (group && group !== lastGroup) {
			const heading = document.createElement('div');
			heading.className = 'select-group-label';
			heading.setAttribute('aria-hidden', 'true');
			heading.textContent = group;
			items.push(heading);
		}
		lastGroup = group;
		const item = document.createElement('button');
		item.type = 'button';
		item.className = 'select-option';
		item.setAttribute('role', 'option');
		item.setAttribute('aria-selected', String(option.selected));
		item.textContent = option.textContent?.trim() ?? '';
		item.setAttribute('aria-label', group ? `${group}: ${item.textContent}` : item.textContent);
		item.disabled = option.disabled;
		item.dataset.value = option.value;
		item.id = `${select.id}-option-${index}`;
		if (option.selected) control.trigger.setAttribute('aria-activedescendant', item.id);
		items.push(item);
	});
	control.menu.replaceChildren(...items);
}

function enhanceSelect(select: HTMLSelectElement) {
	if (controls.has(select)) return;
	const parentLabel = select.closest('label');
	const labelText = parentLabel
		? Array.from(parentLabel.childNodes)
			.filter((node) => node.nodeType === Node.TEXT_NODE)
			.map((node) => node.textContent?.trim() ?? '')
			.filter(Boolean)
			.join(' ')
		: '';
	const label = select.getAttribute('aria-label') || labelText || 'Seleccionar opción';
	const wrapper = document.createElement('div');
	wrapper.className = `select-control${select.classList.contains('filter-select') ? ' filter-select' : ''}`;
	const trigger = document.createElement('button');
	trigger.type = 'button';
	trigger.className = 'select-trigger';
	trigger.setAttribute('role', 'combobox');
	trigger.setAttribute('aria-label', label);
	trigger.setAttribute('aria-haspopup', 'listbox');
	trigger.setAttribute('aria-expanded', 'false');
	trigger.setAttribute('aria-controls', `${select.id}-listbox`);
	trigger.innerHTML = '<span class="select-value"></span><svg class="select-chevron" width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m5 7.5 5 5 5-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
	const menu = document.createElement('div');
	menu.className = 'select-menu';
	menu.id = `${select.id}-listbox`;
	menu.setAttribute('popover', 'manual');
	menu.setAttribute('role', 'listbox');
	menu.setAttribute('aria-label', label);
	menu.hidden = true;
	select.classList.add('select-native');
	select.dataset.selectControl = 'true';
	select.setAttribute('aria-hidden', 'true');
	select.tabIndex = -1;
	select.parentNode?.insertBefore(wrapper, select);
	wrapper.append(select, trigger, menu);
	const control = { trigger, menu };
	controls.set(select, control);

	trigger.addEventListener('click', () => {
		const open = menu.hidden;
		if (open) openControl(select, control);
		else closeControl(control);
	});
	trigger.addEventListener('keydown', (event) => {
		if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
		event.preventDefault();
		if (menu.hidden) {
			openControl(select, control);
		}
	});
	menu.addEventListener('click', (event) => {
		const target = event.target;
		if (!(target instanceof HTMLElement)) return;
		const option = target.closest<HTMLButtonElement>('[role="option"]');
		if (!option || option.disabled) return;
		select.value = option.dataset.value ?? '';
		select.dispatchEvent(new Event('change', { bubbles: true }));
		closeControl(control, true);
	});
	menu.addEventListener('keydown', (event) => {
		const options = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)'));
		const currentIndex = options.indexOf(document.activeElement as HTMLButtonElement);
		if (event.key === 'Escape') {
			event.preventDefault();
			closeControl(control, true);
		} else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			const direction = event.key === 'ArrowDown' ? 1 : -1;
			options[(currentIndex + direction + options.length) % options.length]?.focus();
		} else if (event.key === 'Home') {
			event.preventDefault();
			options[0]?.focus();
		} else if (event.key === 'End') {
			event.preventDefault();
			options.at(-1)?.focus();
		}
	});
	select.addEventListener('change', () => syncSelectControl(select));
	syncSelectControl(select);
}

export function enhanceSelects() {
	document.querySelectorAll<HTMLSelectElement>('select:not([data-select-control])').forEach((select) => {
		enhanceSelect(select);
	});
}

document.addEventListener('click', (event) => {
	if (!(event.target instanceof Element) || event.target.closest('.select-control')) return;
	closeOtherControls();
});

document.addEventListener('keydown', (event) => {
	if (event.key !== 'Escape') return;
	document.querySelectorAll<HTMLSelectElement>('select[data-select-control]').forEach((select) => {
		const control = controls.get(select);
		if (control && !control.menu.hidden) closeControl(control, true);
	});
});

window.addEventListener('resize', () => closeOtherControls());
document.addEventListener('scroll', (event) => {
	if (!(event.target instanceof Element) || !event.target.closest('.select-menu')) closeOtherControls();
}, true);
