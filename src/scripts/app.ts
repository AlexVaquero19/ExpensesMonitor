import { BarController, BarElement, CategoryScale, Chart, Legend, LinearScale, Tooltip } from 'chart.js';
import type { ChartOptions } from 'chart.js';
Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip, Legend);
import { filterMovements, formatCurrency, monthlyMovementTotals, movementsToCsv, newImportedMovements, paginateMovements, summarizeMovements, validateBackup } from '../lib/finance';
import type { Account, Category, FinanceData, Movement, MovementType, Preferences, Theme } from '../lib/finance';
import { parseBankStatementRows, type ParsedStatement } from '../lib/bank-statement';
import { categorizeStatementMovements, type StatementCategorization } from '../lib/statement-categorization';
import { createProfile, deleteProfile, exportBackup, importMovements, initializeData, removeRecord, restoreBackup, saveRecord, switchProfile } from '../lib/storage';
import { enhanceDatePickers, syncDatePicker } from './date-picker';
import { enhanceSelects, syncSelectControl } from './select-control';
import readXlsxFile from 'read-excel-file/browser';

const $ = <T extends HTMLElement>(selector: string) => {
	const element = document.querySelector<T>(selector);
	if (!element) throw new Error(`No se encontró el elemento requerido: ${selector}`);
	return element;
};
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
	'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character] ?? character);
const today = () => {
	const date = new Date();
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const COLORS = ['#366a7f', '#4c979b', '#2d5a6b', '#6c8cbd', '#df9d48', '#d76559', '#9a7abd'];
let movementPage = 0;
let movementPageCount = 1;
let summaryChart: Chart<'bar', number[], string> | undefined;
let data: FinanceData;
let toastTimer = 0;
let parsedStatement: ParsedStatement | undefined;
let parsedStatementFile = '';
let parsedStatementSheet = '';
let statementCategoryPlan: StatementCategorization | undefined;
let statementCategoryPlanSource: ParsedStatement | undefined;
let statementCategoryPlanCategories: Category[] | undefined;
let importingStatement = false;

function notify(message: string) {
	const toast = $('#toast');
	toast.textContent = message;
	toast.hidden = false;
	window.clearTimeout(toastTimer);
	toastTimer = window.setTimeout(() => { toast.hidden = true; }, 3600);
}

function applyTheme(theme: Theme) {
	document.documentElement.dataset.theme = theme;
	$('#theme-toggle').setAttribute('aria-label', theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro');
	$('#theme-icon').innerHTML = theme === 'dark'
		? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>'
		: '<path d="M20.2 15.6A8.4 8.4 0 0 1 8.4 3.8 8.5 8.5 0 1 0 20.2 15.6Z"/>';
	const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
	if (themeColor) themeColor.content = theme === 'dark' ? '#020617' : '#f3f7f7';
}

function updateSelect(select: HTMLSelectElement, items: { id: string; name: string }[], firstLabel: string) {
	const selected = select.value;
	select.innerHTML = `<option value="all">${firstLabel}</option>${items.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('')}`;
	if (items.some((item) => item.id === selected)) select.value = selected;
	syncSelectControl(select);
}

function refreshMovementOptions(selectedCategory = '', selectedAccount = '') {
	const typeSelect = $('#movement-type') as HTMLSelectElement;
	const type = typeSelect.value as MovementType;
	const categorySelect = $('#movement-category') as HTMLSelectElement;
	const categoryId = selectedCategory || categorySelect.value;
	categorySelect.innerHTML = (['income', 'expense'] as const).map((categoryType) => `
		<optgroup label="${categoryType === 'income' ? 'Ingresos' : 'Gastos'}">
			${data.categories.filter((category) => category.type === categoryType)
				.map((category) => `<option value="${escapeHtml(category.id)}">${escapeHtml(category.emoji)} ${escapeHtml(category.name)}</option>`)
				.join('')}
		</optgroup>`).join('');
	const matchingCategory = data.categories.find((category) => category.id === categoryId && category.type === type);
	const fallbackCategory = data.categories.find((category) => category.type === type);
	categorySelect.value = matchingCategory?.id ?? fallbackCategory?.id ?? '';
	const accountSelect = $('#movement-account') as HTMLSelectElement;
	accountSelect.innerHTML = data.accounts.map((account) => `<option value="${escapeHtml(account.id)}">${escapeHtml(account.name)}</option>`).join('');
	if (selectedAccount && data.accounts.some((account) => account.id === selectedAccount)) accountSelect.value = selectedAccount;
	syncSelectControl(categorySelect);
	syncSelectControl(accountSelect);
}

function renderProfiles() {
	const avatar = $('#profile-avatar');
	avatar.textContent = data.profile.name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0] ?? '').join('').toLocaleUpperCase('es-ES');
	avatar.setAttribute('style', `background:${escapeHtml(data.profile.color)}`);
	$('#header-profile-name').textContent = data.profile.name;
	const profileTrigger = $('#profile-trigger');
	profileTrigger.setAttribute('aria-label', `Cambiar perfil. Perfil activo: ${data.profile.name}`);
	profileTrigger.setAttribute('title', `Perfil activo: ${data.profile.name}`);
	$('#profile-menu').innerHTML = data.profiles.map((profile) => `
		<button class="profile-option" type="button" role="menuitem" data-switch-profile="${escapeHtml(profile.id)}" ${profile.id === data.profile.id ? 'aria-current="true"' : ''}>
			<span class="profile-avatar menu-avatar" style="background:${escapeHtml(profile.color)}">${escapeHtml(profile.name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0] ?? '').join('').toLocaleUpperCase('es-ES'))}</span>
			<span class="profile-option-name">${escapeHtml(profile.name)}${profile.id === data.profile.id ? '<small>Perfil actual</small>' : ''}</span>
			${profile.id === data.profile.id ? '<span class="profile-check" aria-hidden="true">✓</span>' : ''}
		</button>`).join('');
	$('#profile-count').textContent = String(data.profiles.length);
	$('#profile-list').innerHTML = data.profiles.map((profile) => `
		<article class="entity-row">
			<span class="entity-leading profile-leading" style="background:${escapeHtml(profile.color)}">${escapeHtml(profile.name.slice(0, 1).toLocaleUpperCase('es-ES'))}</span>
			<div class="entity-main"><strong>${escapeHtml(profile.name)}</strong><small>${profile.id === data.profile.id ? 'Perfil activo' : 'Espacio independiente'}</small></div>
			<div class="entity-actions">${profile.id === data.profile.id ? '<span class="active-pill">En uso</span>' : `<button class="text-button" type="button" data-activate-profile="${escapeHtml(profile.id)}">Usar perfil</button>`}
				<button class="text-button danger-text" type="button" data-delete-profile="${escapeHtml(profile.id)}" ${data.profiles.length <= 1 ? 'disabled' : ''}>Eliminar</button>
			</div>
		</article>`).join('');
}

function renderSummaryChart(month: string, movementCount: number, sourceMovements: Movement[] = data.movements) {
	let periods: Array<{ label: string; title: string; income: number; expenses: number }>;
	if (month) {
		const [year, monthNumber] = month.split('-').map(Number);
		const days = new Date(year, monthNumber, 0).getDate();
		const selectedMonth = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' }).format(new Date(`${month}-01T12:00:00`));
		periods = Array.from({ length: Math.ceil(days / 7) }, (_, index) => {
			const start = index * 7 + 1;
			const end = Math.min(days, start + 6);
			const weekMovements = sourceMovements.filter((item) => item.date.startsWith(month) && Number(item.date.slice(-2)) >= start && Number(item.date.slice(-2)) <= end);
			return {
				label: `${start}–${end}`,
				title: `${start}–${end} de ${selectedMonth}`,
				income: weekMovements.filter((movement) => movement.type === 'income').reduce((sum, movement) => sum + movement.amount, 0),
				expenses: weekMovements.filter((movement) => movement.type === 'expense').reduce((sum, movement) => sum + movement.amount, 0),
			};
		});
		$('#chart-subtitle').textContent = `Desglose semanal de ${selectedMonth}`;
		$('#monthly-chart').setAttribute('aria-label', `Gráfico de ingresos y gastos por semana de ${selectedMonth}`);
	} else {
		const yearSelect = $('#chart-year') as HTMLSelectElement;
		const currentYear = String(new Date().getFullYear());
		const previousYear = String(new Date().getFullYear() - 1);
		const years = [...new Set([currentYear, previousYear, ...sourceMovements.map((item) => item.date.slice(0, 4))])].sort((a, b) => b.localeCompare(a));
		const selectedYear = yearSelect.value && (yearSelect.value === 'all' || years.includes(yearSelect.value)) ? yearSelect.value : currentYear;
		yearSelect.innerHTML = `<option value="all">Todos los años</option>${years.map((year) => `<option value="${year}">${year}</option>`).join('')}`;
		yearSelect.value = selectedYear;
		syncSelectControl(yearSelect);
		const chartMovements = selectedYear === 'all'
			? sourceMovements
			: sourceMovements.filter((item) => item.date.startsWith(selectedYear));
		const monthlyTotals = monthlyMovementTotals(chartMovements);
		const hasMultipleYears = monthlyTotals.length > 0 && monthlyTotals[0].month.slice(0, 4) !== monthlyTotals[monthlyTotals.length - 1].month.slice(0, 4);
		const monthLabel = new Intl.DateTimeFormat('es-ES', hasMultipleYears ? { month: 'short', year: '2-digit' } : { month: 'short' });
		const monthTitle = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' });
		periods = monthlyTotals.map((total) => {
			const date = new Date(`${total.month}-01T12:00:00`);
			return {
				label: monthLabel.format(date),
				title: monthTitle.format(date),
				income: total.income,
				expenses: total.expenses,
			};
		});
		$('#chart-subtitle').textContent = 'Totales por mes';
		$('#monthly-chart').setAttribute('aria-label', 'Gráfico de ingresos y gastos por mes');
	}

	const canvas = $('#monthly-chart') as HTMLCanvasElement;
	const emptyState = $('#chart-empty');
	canvas.hidden = movementCount === 0;
	emptyState.hidden = movementCount !== 0;
	if (movementCount === 0) {
		if (summaryChart) {
			summaryChart.data.labels = [];
			for (const dataset of summaryChart.data.datasets) dataset.data = [];
			summaryChart.update();
		}
		return;
	}

	const chartData = {
		labels: periods.map((period) => period.label),
		datasets: [
			{ label: 'Ingresos', data: periods.map((period) => period.income), backgroundColor: '#4c979b', borderRadius: 6, maxBarThickness: 30 },
			{ label: 'Gastos', data: periods.map((period) => period.expenses), backgroundColor: '#e88b80', borderRadius: 6, maxBarThickness: 30 },
		],
	};
	const css = getComputedStyle(document.documentElement);
	const mutedColor = css.getPropertyValue('--muted').trim() || '#5f717a';
	const lineColor = css.getPropertyValue('--line').trim() || '#d9e4e4';
	const chartOptions: ChartOptions<'bar'> = {
		responsive: true,
		maintainAspectRatio: false,
		interaction: { mode: 'index', intersect: false },
		plugins: {
			legend: {
				display: true,
				position: 'top',
				align: 'end',
				labels: { color: mutedColor, usePointStyle: true, pointStyle: 'circle', boxWidth: 8, boxHeight: 8, padding: 14 },
			},
			tooltip: {
				callbacks: {
					title: (items) => items[0] ? periods[items[0].dataIndex]?.title ?? '' : '',
					label: (context) => `${context.dataset.label ?? ''}: ${formatCurrency(Number(context.raw))}`,
				},
			},
		},
		scales: {
			x: { grid: { display: false }, ticks: { color: mutedColor, autoSkip: true, maxRotation: 0, maxTicksLimit: 12 } },
			y: { beginAtZero: true, grid: { color: lineColor }, ticks: { color: mutedColor, callback: (value) => formatCurrency(Number(value)) } },
		},
	};
	if (!summaryChart) {
		summaryChart = new Chart<'bar', number[], string>(canvas, { type: 'bar', data: chartData, options: chartOptions });
		return;
	}
	summaryChart.data.labels = chartData.labels;
	summaryChart.data.datasets[0].data = chartData.datasets[0].data;
	summaryChart.data.datasets[1].data = chartData.datasets[1].data;
	summaryChart.options = chartOptions;
	summaryChart.resize();
	summaryChart.update();
}

function renderSummary() {
	const month = ($('#summary-month') as HTMLInputElement).value;
	const accountSelect = $('#summary-account') as HTMLSelectElement;
	updateSelect(accountSelect, data.accounts, 'Todas las cuentas');
	const accountId = accountSelect.value;
	const scopedMovements = accountId && accountId !== 'all'
		? data.movements.filter((item) => item.accountId === accountId)
		: data.movements;
	const summary = summarizeMovements(scopedMovements, month);
	$('#summary-income').textContent = formatCurrency(summary.income);
	$('#summary-expenses').textContent = formatCurrency(summary.expenses);
	$('#summary-balance').textContent = formatCurrency(summary.balance);
	const savingsRate = summary.income > 0 ? Math.round(((summary.income - summary.expenses) / summary.income) * 100) : 0;
	$('#summary-savings-rate').textContent = summary.income > 0 ? `${savingsRate} %` : '—';
	$('#summary-savings-foot').textContent = summary.income > 0
		? (savingsRate >= 0 ? 'Porcentaje ahorrado' : 'Gastas más de lo ingresado')
		: 'Sin ingresos en el periodo';
	$('#summary-count').textContent = `${summary.count} ${summary.count === 1 ? 'movimiento' : 'movimientos'} ${month ? 'en este mes' : 'en total'}`;
	$('#summary-description').textContent = month ? 'Así van tus finanzas en el mes seleccionado.' : 'Así van tus finanzas en todos los periodos.';
	$('#summary-category-subtitle').textContent = month ? 'Principales categorías del mes seleccionado' : 'Principales categorías de todos los periodos';
	$('#summary-clear-period').toggleAttribute('disabled', !month);

	renderSummaryChart(month, summary.count, scopedMovements);

	const categoryTotals = new Map<string, number>();
	for (const movement of scopedMovements.filter((item) => (!month || item.date.startsWith(month)) && item.type === 'expense')) {
		categoryTotals.set(movement.categoryId, (categoryTotals.get(movement.categoryId) ?? 0) + movement.amount);
	}
	const categoryMap = new Map(data.categories.map((category) => [category.id, category]));
	const totals = [...categoryTotals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
	const totalExpenses = summary.expenses || 1;
	$('#summary-categories').innerHTML = totals.length
		? totals.map(([id, amount]) => {
			const category = categoryMap.get(id);
			const percent = Math.max(2, Math.round((amount / totalExpenses) * 100));
			return `<div class="summary-category">
				<span class="category-emoji">${escapeHtml(category?.emoji ?? '🧾')}</span>
				<div class="summary-category-body">
					<div class="summary-category-top">
						<span class="summary-category-name">${escapeHtml(category?.name ?? 'Categoría')}</span>
						<strong>${escapeHtml(formatCurrency(amount))} <small>${percent}%</small></strong>
					</div>
					<div class="summary-category-bar" aria-hidden="true"><span style="width:${percent}%"></span></div>
				</div>
			</div>`;
		}).join('')
		: '<div class="empty-state compact-empty">Todavía no hay gastos en este periodo.</div>';

	const accountMap = new Map(data.accounts.map((account) => [account.id, account]));
	const recent = filterMovements(scopedMovements, { month, type: 'all', categoryId: 'all', accountId: 'all' }).slice(0, 5);
	$('#summary-recent-movements').innerHTML = recent.length
		? recent.map((movement) => {
			const category = categoryMap.get(movement.categoryId);
			const account = accountMap.get(movement.accountId);
			const isExpense = movement.type === 'expense';
			return `<div class="recent-movement-row">
				<span class="transaction-symbol ${isExpense ? 'expense' : ''}">${escapeHtml(category?.emoji ?? (isExpense ? '↘' : '↗'))}</span>
				<div class="recent-movement-main">
					<strong>${escapeHtml(movement.description)}</strong>
					<small>${escapeHtml(category?.name ?? 'Sin categoría')} · ${escapeHtml(account?.name ?? 'Sin cuenta')} · ${escapeHtml(movement.date)}</small>
				</div>
				<strong class="${isExpense ? 'amount-expense' : 'amount-income'}">${isExpense ? '-' : '+'}${escapeHtml(formatCurrency(movement.amount))}</strong>
			</div>`;
		}).join('')
		: '<div class="empty-state compact-empty">Aún no hay movimientos en este periodo.</div>';
}

function renderMovements(resetPage = false) {
	if (resetPage) movementPage = 0;
	const month = ($('#movement-month') as HTMLInputElement).value;
	const typeFilter = $('#type-filter') as HTMLSelectElement;
	const categoryFilter = $('#category-filter') as HTMLSelectElement;
	updateSelect(categoryFilter, typeFilter.value === 'all' ? data.categories : data.categories.filter((category) => category.type === typeFilter.value), 'Todas las categorías');
	updateSelect($('#account-filter') as HTMLSelectElement, data.accounts, 'Todas las cuentas');
	const filters = {
		month,
		type: typeFilter.value as 'all' | MovementType,
		categoryId: categoryFilter.value,
		accountId: ($('#account-filter') as HTMLSelectElement).value,
	};
	const searchQuery = ($('#movement-search') as HTMLInputElement).value.trim().toLocaleLowerCase('es');
	const activeFilterCount = [Boolean(searchQuery), typeFilter.value !== 'all', filters.categoryId !== 'all', filters.accountId !== 'all'].filter(Boolean).length;
	const filterCount = $('#movement-filter-count');
	filterCount.textContent = String(activeFilterCount);
	filterCount.hidden = activeFilterCount === 0;
	const accounts = new Map(data.accounts.map((account) => [account.id, account]));
	const categories = new Map(data.categories.map((category) => [category.id, category]));
	const movements = filterMovements(data.movements, filters).filter((movement) => {
		if (!searchQuery) return true;
		const categoryName = categories.get(movement.categoryId)?.name ?? '';
		const accountName = accounts.get(movement.accountId)?.name ?? '';
		const haystack = `${movement.description} ${categoryName} ${accountName} ${movement.amount.toFixed(2)} ${formatCurrency(movement.amount)}`.toLocaleLowerCase('es');
		return haystack.includes(searchQuery);
	});
	const pageSize = Number(($('#movement-page-size') as HTMLSelectElement).value);
	const page = paginateMovements(movements, movementPage, pageSize);
	movementPage = page.page;
	movementPageCount = page.pageCount;
	const periodDescription = month ? 'en este periodo' : 'en todos los periodos';
	$('#movement-count').textContent = `${movements.length} ${movements.length === 1 ? 'movimiento' : 'movimientos'} ${periodDescription}`;
	const filteredSummary = $('#movement-filtered-summary');
	if (movements.length > 0 && (activeFilterCount > 0 || Boolean(month))) {
		const fIncome = movements.filter((item) => item.type === 'income').reduce((sum, item) => sum + item.amount, 0);
		const fExpenses = movements.filter((item) => item.type === 'expense').reduce((sum, item) => sum + item.amount, 0);
		const fBalance = fIncome - fExpenses;
		$('#filtered-income').textContent = formatCurrency(fIncome);
		$('#filtered-expenses').textContent = formatCurrency(fExpenses);
		const balEl = $('#filtered-balance');
		balEl.textContent = formatCurrency(fBalance);
		balEl.className = fBalance >= 0 ? 'amount-income' : 'amount-expense';
		filteredSummary.hidden = false;
	} else {
		filteredSummary.hidden = true;
	}
	$('#movement-clear-period').toggleAttribute('disabled', !month);
	$('#movement-page-status').textContent = movements.length
		? `${page.start + 1}–${page.end} de ${movements.length} · Página ${page.page + 1} de ${page.pageCount}`
		: 'Sin movimientos';
	$('#movement-pagination').hidden = movements.length === 0;
	$('#movement-page-first').toggleAttribute('disabled', page.page === 0);
	$('#movement-page-previous').toggleAttribute('disabled', page.page === 0);
	$('#movement-page-next').toggleAttribute('disabled', page.page >= page.pageCount - 1);
	$('#movement-page-last').toggleAttribute('disabled', page.page >= page.pageCount - 1);
	$('#movement-table-wrap').scrollTop = 0;
	const renderedMovements = page.items.map((movement) => {
		const category = categories.get(movement.categoryId);
		const emoji = escapeHtml(category?.emoji ?? (movement.type === 'income' ? '💰' : '🧾'));
		const categoryName = escapeHtml(category?.name ?? 'Sin categoría');
		const accountName = escapeHtml(accounts.get(movement.accountId)?.name ?? 'Sin cuenta');
		const description = escapeHtml(movement.description);
		const date = escapeHtml(new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${movement.date}T12:00:00`)));
		const amount = `${movement.type === 'income' ? '+' : '−'}${escapeHtml(formatCurrency(movement.amount))}`;
		const amountClass = movement.type === 'income' ? 'amount-income' : 'amount-expense';
		const typeLabel = movement.type === 'income' ? 'Ingreso' : 'Gasto';
		const symbolClass = movement.type === 'expense' ? 'expense' : '';
		return {
			table: `<tr>
				<td><span class="transaction-name"><span class="transaction-symbol ${symbolClass}">${emoji}</span><span>${description}<span class="transaction-detail">${typeLabel}</span></span></span></td>
				<td>${date}</td>
				<td><span class="table-category">${emoji} ${categoryName}</span></td>
				<td>${accountName}</td>
				<td class="${amountClass}">${amount}</td>
				<td><div class="row-actions"><button class="row-icon-button" type="button" data-edit="${escapeHtml(movement.id)}" aria-label="Editar movimiento" title="Editar"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg></button><button class="row-icon-button row-icon-danger" type="button" data-delete="${escapeHtml(movement.id)}" aria-label="Eliminar movimiento" title="Eliminar"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/></svg></button></div></td>
			</tr>`,
			mobile: `<article class="movement-mobile-card" role="listitem">
				<div class="movement-mobile-main">
					<div class="movement-mobile-identity">
						<span class="transaction-symbol ${symbolClass}">${emoji}</span>
						<div class="movement-mobile-copy">
							<strong class="movement-mobile-description">${description}</strong>
							<span class="movement-mobile-category">${typeLabel} · ${emoji} ${categoryName}</span>
						</div>
					</div>
					<div class="movement-mobile-side">
						<strong class="movement-mobile-amount ${amountClass}">${amount}</strong>
						<details class="movement-row-actions">
							<summary aria-label="Acciones para ${description}"><span aria-hidden="true">⋯</span></summary>
							<div class="movement-row-menu" role="group" aria-label="Acciones del movimiento">
								<button class="text-button" type="button" data-edit="${escapeHtml(movement.id)}">Editar</button>
								<button class="text-button danger-text" type="button" data-delete="${escapeHtml(movement.id)}">Eliminar</button>
							</div>
						</details>
					</div>
				</div>
				<div class="movement-mobile-meta"><span>${date}</span><span>${accountName}</span></div>
			</article>`,
		};
	});
	$('#movement-rows').innerHTML = renderedMovements.map((item) => item.table).join('');
	$('#movement-mobile-list').innerHTML = renderedMovements.map((item) => item.mobile).join('');
	$('#empty-state').hidden = movements.length > 0;
}

function renderCategories() {
	const searchQuery = ($('#category-search') as HTMLInputElement).value.trim().toLocaleLowerCase('es');
	const filtered = searchQuery
		? data.categories.filter((category) => category.name.toLocaleLowerCase('es').includes(searchQuery) || (category.type === 'income' ? 'ingreso' : 'gasto').includes(searchQuery))
		: data.categories;
	$('#category-count').textContent = searchQuery ? `${filtered.length} / ${data.categories.length}` : String(data.categories.length);
	const usage = new Map<string, number>();
	for (const movement of data.movements) usage.set(movement.categoryId, (usage.get(movement.categoryId) ?? 0) + 1);
	$('#category-list').innerHTML = filtered.length
		? filtered.map((category) => `
		<article class="entity-row">
			<span class="entity-leading" style="background:${escapeHtml(category.color)}18;color:${escapeHtml(category.color)}">${escapeHtml(category.emoji)}</span>
			<div class="entity-main"><strong>${escapeHtml(category.name)}</strong><small>${category.type === 'income' ? 'Ingreso' : 'Gasto'} · ${usage.get(category.id) ?? 0} movimientos</small></div>
			<button class="row-icon-button" type="button" data-edit-category="${escapeHtml(category.id)}" aria-label="Editar categoría" title="Editar"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg></button>
			<button class="row-icon-button row-icon-danger" type="button" data-delete-category="${escapeHtml(category.id)}" aria-label="Eliminar categoría" title="${usage.has(category.id) ? 'Tiene movimientos asociados' : 'Eliminar'}" ${usage.has(category.id) ? 'disabled' : ''}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/></svg></button>
		</article>`).join('')
		: '<div class="empty-state compact-empty">No hay categorías que coincidan con tu búsqueda.</div>';
}

function renderAccounts() {
	$('#account-count').textContent = String(data.accounts.length);
	$('#account-list').innerHTML = data.accounts.map((account) => {
		const count = data.movements.filter((movement) => movement.accountId === account.id).length;
		return `<article class="entity-row">
			<span class="entity-leading account-leading" style="background:${escapeHtml(account.color)}18;color:${escapeHtml(account.color)}"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6H20v13H6.5A2.5 2.5 0 0 1 4 16.5v-8Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M4 9h16M15.5 14h.01M7 6V4.5A1.5 1.5 0 0 1 8.5 3H18" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></span>
			<div class="entity-main"><strong>${escapeHtml(account.name)}</strong><small>${count} ${count === 1 ? 'movimiento asociado' : 'movimientos asociados'}</small></div>
			<button class="text-button danger-text" type="button" data-delete-account="${escapeHtml(account.id)}" ${count > 0 || data.accounts.length <= 1 ? 'disabled title="No se puede eliminar una cuenta en uso o la última cuenta"' : ''}>Eliminar</button>
		</article>`;
	}).join('');
}

function statementMode(): 'append' | 'replace' {
	return (document.querySelector<HTMLInputElement>('input[name="statement-mode"]:checked')?.value ?? 'append') as 'append' | 'replace';
}

function buildStatementMovements(withIds: boolean): Movement[] {
	const categoryPlan = getStatementCategoryPlan();
	if (!parsedStatement || !categoryPlan) return [];
	const accountId = ($('#statement-account') as HTMLSelectElement).value;
	return categoryPlan.movements.map((movement, index) => ({
		id: withIds ? crypto.randomUUID() : `statement-preview-${index}`,
		profileId: data.profile.id,
		type: movement.type,
		description: movement.description,
		amount: movement.amount,
		date: movement.date,
		accountId,
		categoryId: movement.categoryId,
	}));
}

function getStatementCategoryPlan(): StatementCategorization | undefined {
	if (!parsedStatement) return undefined;
	if (
		statementCategoryPlanSource !== parsedStatement
		|| statementCategoryPlan?.profileId !== data.profile.id
		|| statementCategoryPlanCategories !== data.categories
	) {
		statementCategoryPlan = categorizeStatementMovements(parsedStatement.movements, data.categories, data.profile.id);
		statementCategoryPlanSource = parsedStatement;
		statementCategoryPlanCategories = data.categories;
	}
	return statementCategoryPlan;
}

function renderStatementOptions() {
	const renderOptions = (
		selector: string,
		options: { id: string; label: string }[],
		preferredId: string,
	) => {
		const select = $(selector) as HTMLSelectElement;
		const selected = select.value;
		select.innerHTML = options.map((option) => `<option value="${escapeHtml(option.id)}">${escapeHtml(option.label)}</option>`).join('');
		select.value = options.some((option) => option.id === selected)
			? selected
			: options.some((option) => option.id === preferredId) ? preferredId : options[0]?.id ?? '';
		syncSelectControl(select);
	};
	renderOptions('#statement-account', data.accounts.map((account) => ({ id: account.id, label: account.name })), data.accounts[0]?.id ?? '');
	renderStatementPreview();
}

function renderStatementPreview() {
	const preview = $('#statement-preview');
	const importButton = $('#statement-import-button') as HTMLButtonElement;
	const issueConfirmation = $('#statement-accept-issues') as HTMLInputElement;
	if (!parsedStatement) {
		preview.hidden = true;
		$('#statement-upload-panel').hidden = false;
		$('#page-import').classList.remove('has-statement-preview');
		importButton.disabled = true;
		return;
	}

	const categoryPlan = getStatementCategoryPlan();
	if (!categoryPlan) return;
	const rows = categoryPlan.movements;
	const incomes = rows.filter((movement) => movement.type === 'income').length;
	const expenses = rows.length - incomes;
	const dates = rows.map((movement) => movement.date).sort();
	const formatMonth = (date: string) => new Intl.DateTimeFormat('es-ES', { month: 'short' }).format(new Date(`${date}T12:00:00`));
	$('#statement-file-summary').textContent = `${parsedStatementFile} · ${parsedStatementSheet}`;
	$('#statement-rows-count').textContent = String(rows.length);
	$('#statement-incomes').textContent = String(incomes);
	$('#statement-expenses').textContent = String(expenses);
	if (dates.length) {
		const start = new Date(`${dates[0]}T12:00:00`);
		const end = new Date(`${dates[dates.length - 1]}T12:00:00`);
		const startYear = start.getFullYear();
		const endYear = end.getFullYear();
		$('#statement-period').textContent = startYear === endYear
			? `${formatMonth(dates[0])}–${formatMonth(dates[dates.length - 1])} ${endYear}`
			: `${formatMonth(dates[0])} ${startYear}–${formatMonth(dates[dates.length - 1])} ${endYear}`;
	} else {
		$('#statement-period').textContent = '—';
	}
	$('#statement-samples').innerHTML = rows.slice(0, 3).map((movement) => `
		<li>
			<span class="statement-sample-description">${escapeHtml(movement.description)}</span>
			<span class="statement-sample-date">${escapeHtml(new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${movement.date}T12:00:00`)))}</span>
			<strong class="statement-sample-amount ${movement.type}">${escapeHtml(categoryPlan.groups.find((group) => group.category.id === movement.categoryId)?.category.emoji ?? '')} ${movement.type === 'income' ? '+' : '−'}${escapeHtml(formatCurrency(movement.amount))}</strong>
		</li>`).join('');
	const newCategoryCount = categoryPlan.groups.filter((group) => group.isNew).length;
	$('#statement-category-count').textContent = `${categoryPlan.groups.length} categorías · ${newCategoryCount} nuevas`;
	$('#statement-category-summary').innerHTML = categoryPlan.groups.slice(0, 8).map((group) => `
		<li class="statement-category-chip">
			<span class="statement-category-emoji" aria-hidden="true">${escapeHtml(group.category.emoji)}</span>
			<span class="statement-category-main"><strong>${escapeHtml(group.category.name)}</strong><small>${group.count} ${group.count === 1 ? 'movimiento' : 'movimientos'} · ${escapeHtml(formatCurrency(group.total))}</small></span>
			${group.isNew ? '<span class="statement-category-new">Nueva</span>' : ''}
		</li>`).join('');
	const extraCategories = categoryPlan.groups.length - 8;
	$('#statement-category-extra').hidden = extraCategories <= 0;
	$('#statement-category-extra').textContent = extraCategories > 0
		? `Y ${extraCategories} categorías adicionales se asignarán de la misma forma.`
		: '';

	const issues = parsedStatement.issues;
	$('#statement-issues').hidden = issues.length === 0;
	$('#statement-issue-count').textContent = String(issues.length);
	$('#statement-issue-list').innerHTML = issues.slice(0, 5).map((issue) => `<li>Fila ${issue.row}: ${escapeHtml(issue.reason)}.</li>`).join('');
	if (issues.length > 5) {
		$('#statement-issue-list').insertAdjacentHTML('beforeend', `<li>Y ${issues.length - 5} filas más.</li>`);
	}
	if (issues.length === 0) issueConfirmation.checked = false;

	const mode = statementMode();
	const incoming = buildStatementMovements(false);
	const newMovements = mode === 'append' ? importMovementsPreview(incoming) : incoming;
	const duplicates = incoming.length - newMovements.length;
	const newCategoryIds = new Set(categoryPlan.categories.map((category) => category.id));
	const importedCategoryCount = new Set(newMovements
		.map((movement) => movement.categoryId)
		.filter((id) => newCategoryIds.has(id))).size;
	$('#statement-duplicate-note').hidden = mode !== 'append' || duplicates === 0;
	$('#statement-duplicate-note').textContent = mode === 'append'
		? `${duplicates} ${duplicates === 1 ? 'coincidencia se omitirá' : 'coincidencias se omitirán'} al añadir; los duplicados idénticos repetidos dentro del Excel se conservan.`
		: '';
	$('#statement-import-summary').textContent = mode === 'replace'
		? `Se sustituirán ${data.movements.length} movimientos de «${data.profile.name}» por ${rows.length}. Se crearán ${categoryPlan.categories.length} categorías nuevas.`
		: `Se añadirán ${newMovements.length} movimientos al perfil «${data.profile.name}». Se crearán ${importedCategoryCount} categorías nuevas.`;
	importButton.textContent = mode === 'replace' ? 'Sustituir movimientos' : 'Añadir movimientos';
	importButton.disabled = importingStatement
		|| rows.length === 0
		|| (mode === 'append' && newMovements.length === 0)
		|| (issues.length > 0 && !issueConfirmation.checked)
		|| !($('#statement-account') as HTMLSelectElement).value;
	$('#statement-upload-panel').hidden = true;
	$('#page-import').classList.add('has-statement-preview');
	preview.hidden = false;
}

function importMovementsPreview(incoming: Movement[]): Movement[] {
	return newImportedMovements(incoming, data.movements);
}

function setCategoryEmoji(value: string, label: string, customValue = '') {
	($('#category-emoji') as HTMLInputElement).value = value;
	$('#emoji-preview').textContent = value || '✨';
	$('#emoji-trigger-label').textContent = label;
	($('#category-custom-emoji') as HTMLInputElement).value = customValue;
	($('#emoji-menu') as HTMLElement).hidden = true;
	($('#emoji-trigger') as HTMLButtonElement).setAttribute('aria-expanded', 'false');
}

function renderAll() {
	renderProfiles();
	renderSummary();
	renderMovements(true);
	renderCategories();
	renderAccounts();
	renderStatementOptions();
}

function openMovement(movement?: Movement) {
	const form = $('#movement-form') as HTMLFormElement;
	form.reset();
	($('#movement-id') as HTMLInputElement).value = movement?.id ?? '';
	($('#movement-type') as HTMLSelectElement).value = movement?.type ?? 'expense';
	($('#movement-description') as HTMLInputElement).value = movement?.description ?? '';
	($('#movement-amount') as HTMLInputElement).value = movement?.amount.toString() ?? '';
	const movementDate = $('#movement-date') as HTMLInputElement;
	movementDate.value = movement?.date ?? today();
	syncDatePicker(movementDate);
	refreshMovementOptions(movement?.categoryId, movement?.accountId);
	$('#movement-dialog-title').textContent = movement ? 'Editar movimiento' : 'Nuevo movimiento';
	($('#movement-dialog') as HTMLDialogElement).showModal();
}

function resetCategoryForm() {
	const form = $('#category-form') as HTMLFormElement;
	form.reset();
	($('#category-id') as HTMLInputElement).value = '';
	$('#category-form-title').textContent = 'Nueva categoría';
	$('#category-submit').textContent = '＋ Añadir categoría';
	($('#category-cancel') as HTMLButtonElement).hidden = true;
	($('#category-type') as HTMLSelectElement).disabled = false;
	syncSelectControl($('#category-type') as HTMLSelectElement);
	setCategoryEmoji('🛒', 'Elegir emoji');
}

function download(filename: string, content: string, type: string) {
	const url = URL.createObjectURL(new Blob([content], { type }));
	const anchor = document.createElement('a');
	anchor.href = url;
	anchor.download = filename;
	anchor.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function reloadData() {
	data = await initializeData();
	applyTheme(data.preferences.theme);
	renderAll();
	const initialPage = window.location.hash.slice(1);
	if (initialPage && initialPage in SECTION_LABELS) navigate(initialPage, false);
}

async function saveAndRender(store: 'accounts' | 'categories' | 'movements' | 'preferences', record: Account | Category | Movement | Preferences) {
	await saveRecord(store, record);
	await reloadData();
}

const SECTION_LABELS: Record<string, string> = {
	summary: 'Resumen',
	movements: 'Movimientos',
	categories: 'Categorías',
	accounts: 'Cuentas',
	profiles: 'Perfiles',
	import: 'Importar extracto',
};

function navigate(page: string, updateHash = true) {
	if (!(page in SECTION_LABELS)) return;
	document.querySelectorAll<HTMLElement>('[data-page]').forEach((section) => { section.hidden = section.dataset.page !== page; });
	document.querySelectorAll<HTMLElement>('.nav-item[data-nav]').forEach((item) => item.classList.toggle('active', item.dataset.nav === page));
	$('#current-section').textContent = SECTION_LABELS[page].toUpperCase();
	if (updateHash && window.location.hash !== `#${page}`) {
		window.history.pushState(null, '', `#${page}`);
	}
	window.scrollTo({ top: 0, behavior: 'instant' });
}

window.addEventListener('hashchange', () => {
	const page = window.location.hash.slice(1) || 'summary';
	navigate(page, false);
});

document.querySelectorAll<HTMLElement>('[data-nav]').forEach((button) => {
	button.addEventListener('click', (event) => {
		event.preventDefault();
		if (button.dataset.nav) navigate(button.dataset.nav);
	});
});

const profileTrigger = $('#profile-trigger') as HTMLButtonElement;
const profileMenu = $('#profile-menu');
profileTrigger.addEventListener('click', () => {
	const open = profileMenu.hidden;
	profileMenu.hidden = !open;
	profileTrigger.setAttribute('aria-expanded', String(open));
	if (open) profileMenu.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
});
document.addEventListener('click', (event) => {
	if (!(event.target instanceof Element)) return;
	if (!event.target.closest('#profile-switcher')) {
		profileMenu.hidden = true;
		profileTrigger.setAttribute('aria-expanded', 'false');
	}
	if (!event.target.closest('#emoji-picker')) {
		($('#emoji-menu') as HTMLElement).hidden = true;
		($('#emoji-trigger') as HTMLButtonElement).setAttribute('aria-expanded', 'false');
	}
});
document.addEventListener('keydown', (event) => {
	if (event.key !== 'Escape') return;
	const emojiMenu = $('#emoji-menu') as HTMLElement;
	if (!emojiMenu.hidden) {
		emojiMenu.hidden = true;
		($('#emoji-trigger') as HTMLButtonElement).setAttribute('aria-expanded', 'false');
		($('#emoji-trigger') as HTMLButtonElement).focus();
		return;
	}
	if (!profileMenu.hidden) {
		profileMenu.hidden = true;
		profileTrigger.setAttribute('aria-expanded', 'false');
		profileTrigger.focus();
	}
});
profileMenu.addEventListener('click', async (event) => {
	const target = event.target;
	if (!(target instanceof HTMLElement)) return;
	const profileId = target.closest<HTMLButtonElement>('[data-switch-profile]')?.dataset.switchProfile;
	if (!profileId) return;
	try {
		resetCategoryForm();
		await switchProfile(profileId);
		await reloadData();
		navigate('summary');
		profileMenu.hidden = true;
		profileTrigger.setAttribute('aria-expanded', 'false');
	} catch (error) { notify(error instanceof Error ? error.message : 'No se pudo cambiar de perfil.'); }
});
$('#theme-toggle').addEventListener('click', async () => {
	try {
		const updateTheme = () => saveAndRender('preferences', { ...data.preferences, theme: data.preferences.theme === 'light' ? 'dark' : 'light' });
		if (typeof document.startViewTransition !== 'function') {
			await updateTheme();
			return;
		}
		const button = $('#theme-toggle').getBoundingClientRect();
		const originX = button.left + button.width / 2;
		const originY = button.top + button.height / 2;
		const radius = Math.ceil(Math.hypot(
			Math.max(originX, window.innerWidth - originX),
			Math.max(originY, window.innerHeight - originY),
		));
		const root = document.documentElement;
		root.style.setProperty('--theme-origin-x', `${originX}px`);
		root.style.setProperty('--theme-origin-y', `${originY}px`);
		root.style.setProperty('--theme-origin-radius', `${radius}px`);
		const transition = document.startViewTransition(updateTheme);
		const clearOrigin = () => {
			root.style.removeProperty('--theme-origin-x');
			root.style.removeProperty('--theme-origin-y');
			root.style.removeProperty('--theme-origin-radius');
		};
		void transition.finished.then(clearOrigin, clearOrigin);
		await transition.updateCallbackDone;
	} catch (error) { notify(error instanceof Error ? error.message : 'No se pudo guardar el tema.'); }
});
$('#chart-year').addEventListener('change', renderSummary);
$('#summary-account').addEventListener('change', renderSummary);
$('#summary-month').addEventListener('change', renderSummary);
$('#summary-clear-period').addEventListener('click', () => {
	const period = $('#summary-month') as HTMLInputElement;
	period.value = '';
	syncDatePicker(period);
	renderSummary();
});
$('#movement-month').addEventListener('change', () => renderMovements(true));
$('#movement-clear-period').addEventListener('click', () => {
	const period = $('#movement-month') as HTMLInputElement;
	period.value = '';
	syncDatePicker(period);
	renderMovements(true);
});
$('#movement-filter-toggle').addEventListener('click', (event) => {
	const button = event.currentTarget as HTMLButtonElement;
	const panel = $('#movement-filter-panel');
	const expanded = button.getAttribute('aria-expanded') !== 'true';
	button.setAttribute('aria-expanded', String(expanded));
	panel.classList.toggle('is-open', expanded);
});
const movementActions = $('#movement-actions');
const movementActionsToggle = $('#movement-actions-toggle');
const movementActionsMenu = $('#movement-actions-menu');
const closeMovementActions = () => {
	movementActionsMenu.classList.remove('is-open');
	movementActionsToggle.setAttribute('aria-expanded', 'false');
};
movementActionsToggle.addEventListener('click', () => {
	const expanded = movementActionsToggle.getAttribute('aria-expanded') !== 'true';
	movementActionsToggle.setAttribute('aria-expanded', String(expanded));
	movementActionsMenu.classList.toggle('is-open', expanded);
});
movementActionsMenu.addEventListener('click', (event) => {
	if (event.target instanceof HTMLElement && event.target.closest('button')) closeMovementActions();
});
document.addEventListener('click', (event) => {
	if (event.target instanceof Node && !movementActions.contains(event.target)) closeMovementActions();
	if (!(event.target instanceof Element)) return;
	const clickedRowActions = event.target.closest<HTMLDetailsElement>('.movement-row-actions');
	document.querySelectorAll<HTMLDetailsElement>('.movement-row-actions[open]').forEach((rowActions) => {
		if (rowActions !== clickedRowActions) rowActions.open = false;
	});
});
document.addEventListener('keydown', (event) => {
	if (event.key !== 'Escape') return;
	if (movementActionsToggle.getAttribute('aria-expanded') === 'true') {
		closeMovementActions();
		movementActionsToggle.focus();
	}
	const openRowActions = document.querySelector<HTMLDetailsElement>('.movement-row-actions[open]');
	if (openRowActions) {
		openRowActions.open = false;
		openRowActions.querySelector('summary')?.focus();
	}
});
$('#movement-search').addEventListener('input', () => renderMovements(true));
$('#type-filter').addEventListener('change', () => renderMovements(true));
$('#category-filter').addEventListener('change', () => renderMovements(true));
$('#account-filter').addEventListener('change', () => renderMovements(true));
$('#movement-page-size').addEventListener('change', () => renderMovements(true));
$('#movement-page-first').addEventListener('click', () => { movementPage = 0; renderMovements(); });
$('#movement-page-previous').addEventListener('click', () => { movementPage -= 1; renderMovements(); });
$('#movement-page-next').addEventListener('click', () => { movementPage += 1; renderMovements(); });
$('#movement-page-last').addEventListener('click', () => { movementPage = movementPageCount - 1; renderMovements(); });
$('#summary-add-movement').addEventListener('click', () => openMovement());
$('#add-movement').addEventListener('click', () => openMovement());
$('#open-statement-import').addEventListener('click', () => navigate('import'));
$('#return-to-movements').addEventListener('click', () => navigate('movements'));
$('#movement-type').addEventListener('change', () => refreshMovementOptions());
$('#movement-category').addEventListener('change', () => {
	const category = data.categories.find((item) => item.id === ($('#movement-category') as HTMLSelectElement).value);
	if (!category) return;
	const typeSelect = $('#movement-type') as HTMLSelectElement;
	if (typeSelect.value === category.type) return;
	typeSelect.value = category.type;
	syncSelectControl(typeSelect);
});
document.querySelectorAll<HTMLButtonElement>('[data-close-movement]').forEach((button) => {
	button.addEventListener('click', () => ($('#movement-dialog') as HTMLDialogElement).close());
});
$('#movement-form').addEventListener('submit', async (event) => {
	event.preventDefault();
	const id = ($('#movement-id') as HTMLInputElement).value;
	const movement: Movement = {
		id: id || crypto.randomUUID(),
		profileId: data.profile.id,
		type: ($('#movement-type') as HTMLSelectElement).value as MovementType,
		description: ($('#movement-description') as HTMLInputElement).value.trim(),
		amount: Number(($('#movement-amount') as HTMLInputElement).value),
		date: ($('#movement-date') as HTMLInputElement).value,
		categoryId: ($('#movement-category') as HTMLSelectElement).value,
		accountId: ($('#movement-account') as HTMLSelectElement).value,
	};
	if (!movement.description || !Number.isFinite(movement.amount) || movement.amount <= 0 || !movement.date || !movement.categoryId || !movement.accountId) {
		notify('Revisa los datos del movimiento antes de guardarlo.');
		return;
	}
	try {
		await saveAndRender('movements', movement);
		($('#movement-dialog') as HTMLDialogElement).close();
		notify(id ? 'Movimiento actualizado.' : 'Movimiento guardado.');
	} catch (error) { notify(error instanceof Error ? error.message : 'No se pudo guardar el movimiento.'); }
});
const handleMovementAction = async (event: Event) => {
	const target = event.target;
	if (!(target instanceof HTMLElement)) return;
	const editId = target.closest<HTMLButtonElement>('[data-edit]')?.dataset.edit;
	const deleteId = target.closest<HTMLButtonElement>('[data-delete]')?.dataset.delete;
	const rowActions = target.closest<HTMLDetailsElement>('.movement-row-actions');
	if (rowActions) rowActions.open = false;
	if (editId) {
		const movement = data.movements.find((item) => item.id === editId);
		if (movement) openMovement(movement);
	}
	if (deleteId && window.confirm('¿Eliminar este movimiento? Esta acción no se puede deshacer.')) {
		try {
			await removeRecord('movements', deleteId);
			await reloadData();
			notify('Movimiento eliminado.');
		} catch (error) { notify(error instanceof Error ? error.message : 'No se pudo eliminar el movimiento.'); }
	}
};
$('#movement-rows').addEventListener('click', handleMovementAction);
$('#movement-mobile-list').addEventListener('click', handleMovementAction);

$('#category-search').addEventListener('input', () => renderCategories());
$('#category-form').addEventListener('submit', async (event) => {
	event.preventDefault();
	const id = ($('#category-id') as HTMLInputElement).value;
	const existing = id ? data.categories.find((category) => category.id === id) : undefined;
	if (id && !existing) { notify('La categoría que intentas editar ya no existe en este perfil.'); resetCategoryForm(); return; }
	const name = ($('#category-name') as HTMLInputElement).value.trim();
	const emoji = ($('#category-emoji') as HTMLInputElement).value.trim();
	if (!name || !emoji) { notify('Escribe un nombre y elige un emoji.'); return; }
	const type = existing?.type ?? ($('#category-type') as HTMLSelectElement).value as MovementType;
	const record: Category = {
		id: existing?.id ?? crypto.randomUUID(),
		profileId: data.profile.id,
		name,
		type,
		color: existing?.color ?? COLORS[data.categories.filter((category) => category.type === type).length % COLORS.length],
		emoji,
	};
	try {
		await saveAndRender('categories', record);
		resetCategoryForm();
		notify(existing ? 'Categoría actualizada.' : 'Categoría añadida.');
	} catch (error) { notify(error instanceof Error ? error.message : 'No se pudo guardar la categoría.'); }
});
$('#category-list').addEventListener('click', async (event) => {
	const target = event.target;
	if (!(target instanceof HTMLElement)) return;
	const editId = target.closest<HTMLButtonElement>('[data-edit-category]')?.dataset.editCategory;
	const deleteId = target.closest<HTMLButtonElement>('[data-delete-category]')?.dataset.deleteCategory;
	if (editId) {
		const category = data.categories.find((entry) => entry.id === editId);
		if (!category) return;
		($('#category-id') as HTMLInputElement).value = category.id;
		($('#category-name') as HTMLInputElement).value = category.name;
		setCategoryEmoji(category.emoji, 'Cambiar emoji', category.emoji);
		($('#category-type') as HTMLSelectElement).value = category.type;
		($('#category-type') as HTMLSelectElement).disabled = true;
		syncSelectControl($('#category-type') as HTMLSelectElement);
		$('#category-form-title').textContent = 'Editar categoría';
		$('#category-submit').textContent = 'Guardar cambios';
		($('#category-cancel') as HTMLButtonElement).hidden = false;
		($('#category-form') as HTMLFormElement).scrollIntoView({ behavior: 'smooth', block: 'center' });
		return;
	}
	if (!deleteId) return;
	const category = data.categories.find((entry) => entry.id === deleteId);
	if (!category) return;
	if (data.movements.some((movement) => movement.categoryId === deleteId)) { notify('No puedes eliminar una categoría con movimientos asociados.'); return; }
	if (data.categories.filter((entry) => entry.type === category.type).length <= 1) { notify('Debe quedar al menos una categoría de ese tipo.'); return; }
	if (!window.confirm(`¿Eliminar la categoría «${category.name}»?`)) return;
	try {
		await removeRecord('categories', deleteId);
		await reloadData();
		notify('Categoría eliminada.');
	} catch (error) { notify(error instanceof Error ? error.message : 'No se pudo eliminar la categoría.'); }
});
$('#category-cancel').addEventListener('click', resetCategoryForm);
$('#emoji-trigger').addEventListener('click', () => {
	const menu = $('#emoji-menu') as HTMLElement;
	const open = menu.hidden;
	menu.hidden = !open;
	($('#emoji-trigger') as HTMLButtonElement).setAttribute('aria-expanded', String(open));
	if (open) menu.querySelector<HTMLButtonElement>('[data-emoji]')?.focus();
});
$('#emoji-menu').addEventListener('click', (event) => {
	const target = event.target;
	if (!(target instanceof HTMLElement)) return;
	const emoji = target.closest<HTMLButtonElement>('[data-emoji]')?.dataset.emoji;
	if (emoji) setCategoryEmoji(emoji, 'Cambiar emoji');
});
$('#category-custom-emoji').addEventListener('input', (event) => {
	const value = (event.currentTarget as HTMLInputElement).value.trim();
	($('#category-emoji') as HTMLInputElement).value = value;
	$('#emoji-preview').textContent = value || '✨';
	$('#emoji-trigger-label').textContent = value ? 'Emoji personalizado' : 'Elegir emoji';
});

$('#account-form').addEventListener('submit', async (event) => {
	event.preventDefault();
	const name = ($('#account-name') as HTMLInputElement).value.trim();
	if (!name) return;
	const account: Account = {
		id: crypto.randomUUID(),
		profileId: data.profile.id,
		name,
		color: COLORS[data.accounts.length % COLORS.length],
	};
	try {
		await saveAndRender('accounts', account);
		($('#account-form') as HTMLFormElement).reset();
		notify('Cuenta añadida.');
	} catch (error) { notify(error instanceof Error ? error.message : 'No se pudo guardar la cuenta.'); }
});
$('#account-list').addEventListener('click', async (event) => {
	const target = event.target;
	if (!(target instanceof HTMLElement)) return;
	const id = target.closest<HTMLButtonElement>('[data-delete-account]')?.dataset.deleteAccount;
	if (!id) return;
	if (data.accounts.length <= 1) { notify('Debe quedar al menos una cuenta.'); return; }
	if (data.movements.some((movement) => movement.accountId === id)) { notify('No puedes eliminar una cuenta con movimientos asociados.'); return; }
	if (!window.confirm('¿Eliminar esta cuenta?')) return;
	try {
		await removeRecord('accounts', id);
		await reloadData();
		notify('Cuenta eliminada.');
	} catch (error) { notify(error instanceof Error ? error.message : 'No se pudo eliminar la cuenta.'); }
});

$('#profile-form').addEventListener('submit', async (event) => {
	event.preventDefault();
	const name = ($('#profile-name') as HTMLInputElement).value.trim();
	if (!name) return;
	try {
		await createProfile(name);
		await reloadData();
		resetCategoryForm();
		($('#profile-form') as HTMLFormElement).reset();
		navigate('summary');
		notify(`Perfil «${name}» creado.`);
	} catch (error) { notify(error instanceof Error ? error.message : 'No se pudo crear el perfil.'); }
});
$('#profile-list').addEventListener('click', async (event) => {
	const target = event.target;
	if (!(target instanceof HTMLElement)) return;
	const activateId = target.closest<HTMLButtonElement>('[data-activate-profile]')?.dataset.activateProfile;
	const deleteId = target.closest<HTMLButtonElement>('[data-delete-profile]')?.dataset.deleteProfile;
	try {
		if (activateId) {
			resetCategoryForm();
			await switchProfile(activateId);
			await reloadData();
			navigate('summary');
			notify('Perfil cambiado.');
		}
		if (deleteId) {
			const profile = data.profiles.find((item) => item.id === deleteId);
			if (data.profiles.length <= 1) { notify('Debe quedar al menos un perfil.'); return; }
			if (!profile || !window.confirm(`Se eliminarán el perfil «${profile.name}» y todos sus datos. ¿Continuar?`)) return;
			await deleteProfile(deleteId);
			await reloadData();
			resetCategoryForm();
			notify('Perfil eliminado.');
		}
	} catch (error) { notify(error instanceof Error ? error.message : 'No se pudo actualizar el perfil.'); }
});

$('#export-csv').addEventListener('click', () => {
	const month = ($('#movement-month') as HTMLInputElement).value || 'todos';
	download(`bolsillo-${data.profile.name}-movimientos-${month}.csv`, movementsToCsv(data), 'text/csv;charset=utf-8');
});
$('#export-json').addEventListener('click', async () => {
	try {
		const backup = await exportBackup();
		download(`bolsillo-copia-${today()}.json`, JSON.stringify(backup, null, 2), 'application/json');
	} catch (error) { notify(error instanceof Error ? error.message : 'No se pudo crear la copia.'); }
});
$('#import-json').addEventListener('click', () => ($('#backup-file') as HTMLInputElement).click());
$('#backup-file').addEventListener('change', async (event) => {
	const input = event.currentTarget as HTMLInputElement;
	const file = input.files?.[0];
	if (!file) return;
	try {
		const content: unknown = JSON.parse(await file.text());
		const backup = validateBackup(content);
		if (!window.confirm(`Se sustituirán todos los perfiles y datos actuales por la copia del ${new Intl.DateTimeFormat('es-ES').format(new Date(backup.exportedAt))}. ¿Continuar?`)) return;
		await restoreBackup(backup);
		await reloadData();
		navigate('summary');
		notify('Copia restaurada correctamente.');
	} catch (error) { notify(error instanceof Error ? error.message : 'No se pudo leer la copia.'); }
	finally { input.value = ''; }
});

const statementFileInput = $('#statement-file') as HTMLInputElement;
$('#statement-file-trigger').addEventListener('click', () => statementFileInput.click());
$('#statement-change-file').addEventListener('click', () => statementFileInput.click());
statementFileInput.addEventListener('change', async () => {
	const file = statementFileInput.files?.[0];
	if (!file) return;
	statementFileInput.value = '';
	parsedStatement = undefined;
	parsedStatementFile = '';
	parsedStatementSheet = '';
	statementCategoryPlan = undefined;
	statementCategoryPlanSource = undefined;
	statementCategoryPlanCategories = undefined;
	renderStatementPreview();
	$('#statement-file-name').textContent = file.name;
	const status = $('#statement-status');
	status.hidden = false;
	status.removeAttribute('data-error');
	$('#statement-file-trigger').setAttribute('disabled', 'true');
	status.textContent = 'Leyendo el libro de Excel en este navegador…';
	try {
		if (!file.name.toLocaleLowerCase('es-ES').endsWith('.xlsx')) {
			throw new Error('Selecciona un archivo de Excel con formato .xlsx.');
		}
		const sheets = await readXlsxFile(file);
		const sheet = sheets.find((item) => item.sheet.toLocaleLowerCase('es-ES').includes('bbva')) ?? sheets[0];
		if (!sheet) throw new Error('El archivo no contiene ninguna hoja.');
		parsedStatement = parseBankStatementRows(sheet.data);
		parsedStatementFile = file.name;
		parsedStatementSheet = sheet.sheet;
		status.textContent = parsedStatement.issues.length
			? `Excel leído: ${parsedStatement.movements.length} movimientos válidos y ${parsedStatement.issues.length} filas que requieren revisión.`
			: `Excel leído: ${parsedStatement.movements.length} movimientos listos para revisar.`;
		renderStatementPreview();
	} catch (error) {
		status.dataset.error = 'true';
		status.textContent = error instanceof Error ? error.message : 'No se pudo leer el archivo de Excel.';
		renderStatementPreview();
	} finally {
		$('#statement-file-trigger').removeAttribute('disabled');
	}
});
document.querySelectorAll<HTMLInputElement>('input[name="statement-mode"]').forEach((input) => {
	input.addEventListener('change', renderStatementPreview);
});
$('#statement-accept-issues').addEventListener('change', renderStatementPreview);
$('#statement-account').addEventListener('change', renderStatementPreview);
$('#statement-import-button').addEventListener('click', async () => {
	if (!parsedStatement) return;
	const categoryPlan = getStatementCategoryPlan();
	if (!categoryPlan) return;
	const mode = statementMode();
	const incoming = buildStatementMovements(true);
	if (parsedStatement.issues.length > 0 && !($('#statement-accept-issues') as HTMLInputElement).checked) {
		notify('Confirma primero si quieres dejar fuera las filas que no se pudieron interpretar.');
		return;
	}
	if (mode === 'replace' && !window.confirm(
		`Se sustituirán los ${data.movements.length} movimientos del perfil «${data.profile.name}» por ${incoming.length} movimientos válidos del Excel. Se conservarán sus cuentas, categorías y los demás perfiles. ¿Continuar?`,
	)) return;

	importingStatement = true;
	renderStatementPreview();
	try {
		const result = await importMovements(data.profile.id, incoming, mode, categoryPlan.categories);
		statementCategoryPlan = undefined;
		statementCategoryPlanSource = undefined;
		statementCategoryPlanCategories = undefined;
		await reloadData();
		navigate('movements');
		const duplicateNotice = result.skippedDuplicates
			? ` Se omitieron ${result.skippedDuplicates} coincidencias ya existentes.`
			: '';
		const categoryNotice = result.createdCategories
			? ` Se crearon ${result.createdCategories} categorías nuevas.`
			: '';
		notify(mode === 'replace'
			? `Se sustituyeron ${result.replaced} movimientos por ${result.inserted}.${categoryNotice}${duplicateNotice}`
			: `Se añadieron ${result.inserted} movimientos.${categoryNotice}${duplicateNotice}`);
	} catch (error) {
		notify(error instanceof Error ? error.message : 'No se pudieron importar los movimientos.');
	} finally {
		importingStatement = false;
		renderStatementPreview();
	}
});

try {
	enhanceSelects();
	data = await initializeData();
	enhanceDatePickers();
	applyTheme(data.preferences.theme);
	renderAll();
	const initialPage = window.location.hash.slice(1);
	if (initialPage && initialPage in SECTION_LABELS) navigate(initialPage, false);
} catch (error) {
	notify(error instanceof Error ? error.message : 'No se pudieron cargar los datos locales.');
}
