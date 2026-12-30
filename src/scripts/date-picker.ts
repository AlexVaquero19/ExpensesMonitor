type PickerMode = 'date' | 'month';
type PickerView = 'days' | 'months';

type DatePicker = {
	input: HTMLInputElement;
	trigger: HTMLButtonElement;
	popover: HTMLDivElement;
	mode: PickerMode;
	view: PickerView;
	viewDate: Date;
};

const pickers = new WeakMap<HTMLInputElement, DatePicker>();
let activePicker: DatePicker | undefined;

const monthFormat = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' });
const monthNameFormat = new Intl.DateTimeFormat('es-ES', { month: 'long' });
const dateFormat = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
const weekdayNames = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

function dateKey(date: Date) {
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function parseValue(value: string, mode: PickerMode) {
	const parts = value.split('-').map(Number);
	if (parts.length < 2 || parts.some((part) => !Number.isInteger(part) || part < 1)) return new Date();
	return new Date(parts[0], parts[1] - 1, mode === 'date' ? parts[2] || 1 : 1);
}

function updateTrigger(picker: DatePicker) {
	const value = picker.input.value;
	const label = picker.input.dataset.datePickerLabel ?? 'Fecha';
	const displayedValue = value
		? (picker.mode === 'date' ? dateFormat.format(parseValue(value, picker.mode)) : monthFormat.format(parseValue(value, picker.mode)))
		: (picker.input.dataset.datePickerEmptyLabel ?? (picker.mode === 'date' ? 'Seleccionar fecha' : 'Seleccionar periodo'));
	picker.trigger.querySelector('.date-picker-value')!.textContent = displayedValue;
	picker.trigger.setAttribute('aria-label', `${label}: ${value ? displayedValue : 'sin seleccionar'}`);
}

function renderPicker(picker: DatePicker) {
	const title = picker.popover.querySelector<HTMLButtonElement>('[data-calendar-title]')!;
	const weekdays = picker.popover.querySelector<HTMLDivElement>('.calendar-weekdays')!;
	const grid = picker.popover.querySelector<HTMLDivElement>('.calendar-grid')!;
	const year = picker.viewDate.getFullYear();
	const isMonthView = picker.mode === 'month' || picker.view === 'months';

	title.textContent = isMonthView ? String(year) : monthFormat.format(picker.viewDate);
	title.disabled = isMonthView || picker.mode === 'month';
	title.setAttribute('aria-label', picker.mode === 'date' && !isMonthView ? `Elegir mes, ${title.textContent}` : title.textContent);
	picker.popover.querySelector<HTMLButtonElement>('[data-calendar-action="previous"]')!
		.setAttribute('aria-label', isMonthView ? 'Año anterior' : 'Mes anterior');
	picker.popover.querySelector<HTMLButtonElement>('[data-calendar-action="next"]')!
		.setAttribute('aria-label', isMonthView ? 'Año siguiente' : 'Mes siguiente');
	weekdays.hidden = isMonthView;
	weekdays.replaceChildren();
	grid.classList.toggle('calendar-month-grid', isMonthView);
	grid.replaceChildren();

	if (isMonthView) {
		const selectedMonth = picker.input.value ? parseValue(picker.input.value, picker.mode).getMonth() : new Date().getMonth();
		for (let month = 0; month < 12; month += 1) {
			const option = document.createElement('button');
			option.type = 'button';
			option.className = 'calendar-month';
			option.textContent = monthNameFormat.format(new Date(year, month, 1));
			option.dataset.month = String(month);
			option.setAttribute('aria-pressed', String(month === selectedMonth && year === parseValue(picker.input.value, picker.mode).getFullYear()));
			option.tabIndex = month === selectedMonth ? 0 : -1;
			grid.append(option);
		}
		return;
	}

	const today = dateKey(new Date());
	const selected = picker.input.value || today;
	const firstDay = new Date(year, picker.viewDate.getMonth(), 1);
	const startOffset = (firstDay.getDay() + 6) % 7;
	const focusDate = [selected, today].find((value) => {
		const date = parseValue(value, 'date');
		return date.getFullYear() === year && date.getMonth() === picker.viewDate.getMonth();
	}) ?? dateKey(firstDay);
	for (const weekday of weekdayNames) {
		const heading = document.createElement('span');
		heading.className = 'calendar-weekday';
		heading.textContent = weekday;
		weekdays.append(heading);
	}
	const firstCell = new Date(year, picker.viewDate.getMonth(), 1 - startOffset);
	const daysInMonth = new Date(year, picker.viewDate.getMonth() + 1, 0).getDate();
	const cellCount = Math.ceil((startOffset + daysInMonth) / 7) * 7;
	for (let index = 0; index < cellCount; index += 1) {
		const day = new Date(firstCell.getFullYear(), firstCell.getMonth(), firstCell.getDate() + index);
		const inMonth = day.getMonth() === picker.viewDate.getMonth();
		const key = dateKey(day);
		const option = document.createElement('button');
		option.type = 'button';
		option.className = 'calendar-day';
		option.textContent = String(day.getDate());
		option.dataset.date = key;
		option.disabled = !inMonth;
		option.setAttribute('aria-label', dateFormat.format(day));
		option.setAttribute('aria-pressed', String(key === selected));
		option.tabIndex = key === focusDate ? 0 : -1;
		if (!inMonth) option.classList.add('calendar-day-outside');
		if (key === today) option.classList.add('calendar-day-today');
		grid.append(option);
	}
}

function positionPicker(picker: DatePicker) {
	const anchor = picker.trigger.getBoundingClientRect();
	const popover = picker.popover;
	const width = Math.min(320, window.innerWidth - 24);
	popover.style.width = `${width}px`;
	const spaceAbove = anchor.top - 20;
	const spaceBelow = window.innerHeight - anchor.bottom - 20;
	popover.style.maxHeight = `${Math.max(120, Math.min(420, Math.max(spaceAbove, spaceBelow)))}px`;
	const height = popover.offsetHeight;
	const openAbove = spaceBelow < height + 8 && spaceAbove >= height;
	const top = openAbove
		? anchor.top - height - 8
		: anchor.bottom + 8;
	const left = Math.max(12, Math.min(anchor.left, window.innerWidth - width - 12));
	popover.style.left = `${left}px`;
	popover.style.top = `${top}px`;
}

function closePicker(picker: DatePicker, restoreFocus = false) {
	if (picker.popover.matches(':popover-open')) picker.popover.hidePopover();
	picker.popover.hidden = true;
	picker.trigger.setAttribute('aria-expanded', 'false');
	if (activePicker === picker) activePicker = undefined;
	if (restoreFocus) picker.trigger.focus();
}

function openPicker(picker: DatePicker) {
	if (activePicker && activePicker !== picker) closePicker(activePicker);
	picker.viewDate = parseValue(picker.input.value, picker.mode);
	picker.view = picker.mode === 'month' ? 'months' : 'days';
	renderPicker(picker);
	picker.popover.hidden = false;
	if (typeof picker.popover.showPopover === 'function') picker.popover.showPopover();
	picker.trigger.setAttribute('aria-expanded', 'true');
	activePicker = picker;
	positionPicker(picker);
	const focusTarget = picker.popover.querySelector<HTMLButtonElement>('[aria-pressed="true"]:not(:disabled)')
		?? picker.popover.querySelector<HTMLButtonElement>('[tabindex="0"]:not(:disabled)');
	focusTarget?.focus();
}

function setValue(picker: DatePicker, value: string) {
	picker.input.value = value;
	picker.input.dispatchEvent(new Event('input', { bubbles: true }));
	picker.input.dispatchEvent(new Event('change', { bubbles: true }));
	closePicker(picker, true);
}

function enhanceDatePicker(input: HTMLInputElement) {
	if (pickers.has(input)) return;
	const mode = input.dataset.datePicker as PickerMode;
	if (mode !== 'date' && mode !== 'month') return;

	const wrapper = document.createElement('div');
	wrapper.className = `date-picker${input.classList.contains('month-select') ? ' date-picker-month' : ''}`;
	const trigger = document.createElement('button');
	trigger.type = 'button';
	trigger.id = `${input.id}-trigger`;
	trigger.className = 'date-picker-trigger';
	trigger.setAttribute('aria-haspopup', 'dialog');
	trigger.setAttribute('aria-expanded', 'false');
	trigger.innerHTML = '<span class="date-picker-value"></span><svg class="date-picker-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5.5" width="17" height="15" rx="2.5"/><path d="M7.5 3.5v4M16.5 3.5v4M3.5 10h17"/></svg>';

	const popover = document.createElement('div');
	popover.className = 'date-picker-popover';
	popover.id = `${input.id}-calendar`;
	popover.setAttribute('popover', 'manual');
	popover.setAttribute('role', 'dialog');
	popover.setAttribute('aria-label', input.dataset.datePickerLabel ?? 'Selector de fecha');
	trigger.setAttribute('aria-controls', popover.id);
	popover.hidden = true;
	popover.innerHTML = `
		<div class="calendar-header">
			<button class="calendar-nav" type="button" data-calendar-action="previous" aria-label="Anterior">‹</button>
			<button class="calendar-title" type="button" data-calendar-title></button>
			<button class="calendar-nav" type="button" data-calendar-action="next" aria-label="Siguiente">›</button>
		</div>
		<div class="calendar-weekdays" aria-hidden="true"></div>
		<div class="calendar-grid" role="group"></div>
		<div class="calendar-footer">
			<button class="calendar-footer-button" type="button" data-calendar-action="today">Hoy</button>
			<button class="calendar-footer-button" type="button" data-calendar-action="close">Cerrar</button>
		</div>`;
	popover.querySelector<HTMLButtonElement>('[data-calendar-action="today"]')!.textContent = mode === 'month' ? 'Este mes' : 'Hoy';

	const picker: DatePicker = { input, trigger, popover, mode, view: mode === 'month' ? 'months' : 'days', viewDate: new Date() };
	const parent = input.parentElement;
	if (!parent) return;
	parent.insertBefore(wrapper, input);
	wrapper.append(input, trigger);
	const label = input.closest('label');
	if (label?.htmlFor === input.id) label.htmlFor = trigger.id;
	(input.closest('dialog') ?? document.body).append(popover);
	input.classList.add('date-picker-input');
	pickers.set(input, picker);
	updateTrigger(picker);
	renderPicker(picker);

	input.addEventListener('change', () => {
		updateTrigger(picker);
		picker.viewDate = parseValue(input.value, picker.mode);
		renderPicker(picker);
	});
	trigger.addEventListener('click', () => {
		if (picker.popover.matches(':popover-open')) closePicker(picker);
		else openPicker(picker);
	});
	popover.addEventListener('click', (event) => {
		const target = event.target;
		if (!(target instanceof HTMLElement)) return;
		const action = target.closest<HTMLButtonElement>('[data-calendar-action]')?.dataset.calendarAction;
		if (action === 'previous' || action === 'next') {
			const direction = action === 'previous' ? -1 : 1;
			picker.viewDate = picker.mode === 'month' || picker.view === 'months'
				? new Date(picker.viewDate.getFullYear() + direction, picker.viewDate.getMonth(), 1)
				: new Date(picker.viewDate.getFullYear(), picker.viewDate.getMonth() + direction, 1);
			renderPicker(picker);
			positionPicker(picker);
			return;
		}
		if (action === 'today') {
			const now = new Date();
			setValue(picker, picker.mode === 'month' ? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}` : dateKey(now));
			return;
		}
		if (action === 'close') {
			closePicker(picker, true);
			return;
		}
		if (target.closest('[data-calendar-title]') && picker.mode === 'date') {
			picker.view = 'months';
			renderPicker(picker);
			return;
		}
		const month = target.closest<HTMLButtonElement>('[data-month]');
		if (month) {
			const monthNumber = Number(month.dataset.month);
			if (picker.mode === 'month') {
				setValue(picker, `${picker.viewDate.getFullYear()}-${String(monthNumber + 1).padStart(2, '0')}`);
			} else {
				picker.viewDate = new Date(picker.viewDate.getFullYear(), monthNumber, 1);
				picker.view = 'days';
				renderPicker(picker);
				picker.popover.querySelector<HTMLButtonElement>('.calendar-day[tabindex="0"]')?.focus();
			}
			return;
		}
		const day = target.closest<HTMLButtonElement>('[data-date]');
		if (day && !day.disabled) setValue(picker, day.dataset.date ?? '');
	});
	popover.addEventListener('keydown', (event) => {
		if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
		const focusedDay = event.target instanceof HTMLButtonElement ? event.target.dataset.date : undefined;
		if (!focusedDay || picker.view !== 'days') return;
		event.preventDefault();
		const shift = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' ? -7 : 7;
		const targetDate = parseValue(focusedDay, 'date');
		targetDate.setDate(targetDate.getDate() + shift);
		if (targetDate.getMonth() !== picker.viewDate.getMonth()) {
			picker.viewDate = new Date(targetDate.getFullYear(), targetDate.getMonth(), 1);
			renderPicker(picker);
		}
		picker.popover.querySelector<HTMLButtonElement>(`[data-date="${dateKey(targetDate)}"]`)?.focus();
	});
}

export function enhanceDatePickers() {
	document.querySelectorAll<HTMLInputElement>('input[data-date-picker]').forEach(enhanceDatePicker);
}

export function syncDatePicker(input: HTMLInputElement) {
	const picker = pickers.get(input);
	if (!picker) return;
	updateTrigger(picker);
	picker.viewDate = parseValue(input.value, picker.mode);
	renderPicker(picker);
}

document.addEventListener('click', (event) => {
	if (!activePicker || !(event.target instanceof Element)) return;
	if (event.target.closest('.date-picker') || event.target.closest('.date-picker-popover')) return;
	closePicker(activePicker);
});

document.addEventListener('keydown', (event) => {
	if (event.key === 'Escape' && activePicker) {
		event.preventDefault();
		closePicker(activePicker, true);
	}
});

window.addEventListener('resize', () => {
	if (activePicker) closePicker(activePicker);
});

document.addEventListener('scroll', (event) => {
	if (activePicker && !(event.target instanceof Element && event.target.closest('.date-picker-popover'))) closePicker(activePicker);
}, true);
