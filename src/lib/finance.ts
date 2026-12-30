export type MovementType = 'income' | 'expense';
export type Theme = 'light' | 'dark';

export interface Profile {
	id: string;
	name: string;
	color: string;
}

export interface Account {
	id: string;
	profileId: string;
	name: string;
	color: string;
}

export interface Category {
	id: string;
	profileId: string;
	name: string;
	type: MovementType;
	color: string;
	emoji: string;
}

export interface Movement {
	id: string;
	profileId: string;
	type: MovementType;
	description: string;
	amount: number;
	date: string;
	accountId: string;
	categoryId: string;
}

export interface MovementFilters {
	month: string;
	type: MovementType | 'all';
	categoryId: string;
	accountId: string;
}

export function filterMovements(movements: Movement[], filters: MovementFilters): Movement[] {
	return movements.filter((movement) =>
		(!filters.month || movement.date.startsWith(filters.month))
		&& (filters.type === 'all' || movement.type === filters.type)
		&& (filters.categoryId === 'all' || movement.categoryId === filters.categoryId)
		&& (filters.accountId === 'all' || movement.accountId === filters.accountId),
	).sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

export function paginateMovements(movements: Movement[], page: number, pageSize: number) {
	const pageCount = Math.max(1, Math.ceil(movements.length / pageSize));
	const currentPage = Math.max(0, Math.min(Math.floor(page), pageCount - 1));
	const start = currentPage * pageSize;
	return {
		items: movements.slice(start, start + pageSize),
		page: currentPage,
		pageCount,
		start,
		end: Math.min(start + pageSize, movements.length),
	};
}

function importKey(movement: Movement): string {
	const description = movement.description.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLocaleLowerCase('es-ES')
		.replace(/\s+/g, ' ')
		.trim();
	return `${movement.profileId}:${movement.accountId}:${movement.date}:${movement.type}:${Math.round(movement.amount * 100)}:${description}`;
}

export function newImportedMovements(incoming: Movement[], existing: Movement[]): Movement[] {
	const occurrences = new Map<string, number>();
	for (const movement of existing) {
		const key = importKey(movement);
		occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
	}

	const result: Movement[] = [];
	for (const movement of incoming) {
		const key = importKey(movement);
		const count = occurrences.get(key) ?? 0;
		if (count > 0) {
			occurrences.set(key, count - 1);
		} else {
			result.push(movement);
		}
	}
	return result;
}

export interface Preferences {
	id: 'preferences';
	theme: Theme;
	activeProfileId: string;
}

export interface FinanceData {
	profiles: Profile[];
	profile: Profile;
	accounts: Account[];
	categories: Category[];
	movements: Movement[];
	preferences: Preferences;
}

export interface Backup {
	app: 'bolsillo-local';
	version: 2;
	exportedAt: string;
	profiles: Profile[];
	accounts: Account[];
	categories: Category[];
	movements: Movement[];
	preferences: Preferences;
}

export function formatCurrency(amount: number): string {
	return new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(amount);
}

export function monthKey(date: Date): string {
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function summarizeMovements(movements: Movement[], month: string) {
	const selected = movements.filter((movement) => movement.date.startsWith(month));
	const income = selected.filter((movement) => movement.type === 'income').reduce((sum, movement) => sum + movement.amount, 0);
	const expenses = selected.filter((movement) => movement.type === 'expense').reduce((sum, movement) => sum + movement.amount, 0);
	return { income, expenses, balance: income - expenses, count: selected.length };
}

export function monthlyMovementTotals(movements: Movement[]) {
	const totals = new Map<string, { income: number; expenses: number; count: number }>();
	for (const movement of movements) {
		const total = totals.get(movement.date.slice(0, 7)) ?? { income: 0, expenses: 0, count: 0 };
		total[movement.type === 'income' ? 'income' : 'expenses'] += movement.amount;
		total.count += 1;
		totals.set(movement.date.slice(0, 7), total);
	}

	const months = [...totals.keys()].sort();
	if (!months.length) return [];
	const [startYear, startMonth] = months[0].split('-').map(Number);
	const [endYear, endMonth] = months[months.length - 1].split('-').map(Number);
	const current = new Date(startYear, startMonth - 1, 1, 12);
	const end = new Date(endYear, endMonth - 1, 1, 12);
	const result: Array<{ month: string; income: number; expenses: number; count: number }> = [];
	while (current <= end) {
		const month = monthKey(current);
		result.push({ month, ...(totals.get(month) ?? { income: 0, expenses: 0, count: 0 }) });
		current.setMonth(current.getMonth() + 1);
	}
	return result;
}

function csvCell(value: string): string {
	const safeValue = /^[\s]*[=+\-@]/.test(value) ? `'${value}` : value;
	return `"${safeValue.replaceAll('"', '""')}"`;
}

export function movementsToCsv(data: FinanceData): string {
	const accounts = new Map(data.accounts.map((account) => [account.id, account.name]));
	const categories = new Map(data.categories.map((category) => [category.id, category]));
	const rows = [
		['Fecha', 'Tipo', 'Descripción', 'Emoji', 'Categoría', 'Cuenta', 'Importe (EUR)'],
		...data.movements.map((movement) => [
			movement.date,
			movement.type === 'income' ? 'Ingreso' : 'Gasto',
			movement.description,
			categories.get(movement.categoryId)?.emoji ?? '',
			categories.get(movement.categoryId)?.name ?? '',
			accounts.get(movement.accountId) ?? '',
			movement.amount.toFixed(2).replace('.', ','),
		]),
	];
	return `\uFEFF${rows.map((row) => row.map(csvCell).join(';')).join('\r\n')}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, label: string, maximum = 200): string {
	if (typeof value !== 'string' || value.trim().length === 0 || value.length > maximum) {
		throw new Error(`${label}: texto inválido.`);
	}
	return value.trim();
}

function parseId(value: unknown, label: string): string {
	return requiredString(value, label);
}

function parseColor(value: unknown, label: string): string {
	if (typeof value !== 'string' || !/^#[\da-f]{6}$/i.test(value)) throw new Error(`${label}: color no válido.`);
	return value;
}

function parseDate(value: unknown): string {
	if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
		throw new Error('Hay un movimiento con una fecha no válida.');
	}
	const parsed = new Date(`${value}T00:00:00.000Z`);
	if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
		throw new Error('Hay un movimiento con una fecha no válida.');
	}
	return value;
}

function defaultEmoji(type: MovementType): string {
	return type === 'income' ? '💰' : '🧾';
}

export function validateBackup(input: unknown): Backup {
	if (!isRecord(input) || input.app !== 'bolsillo-local' || (input.version !== 1 && input.version !== 2)) {
		throw new Error('El archivo no es una copia válida de Bolsillo.');
	}
	if (!Array.isArray(input.accounts) || !Array.isArray(input.categories) || !Array.isArray(input.movements) || !isRecord(input.preferences)) {
		throw new Error('La copia está incompleta o tiene un formato no válido.');
	}
	const legacy = input.version === 1;
	const profileId = 'perfil-principal-importado';
	const profilesInput = legacy ? [{ id: profileId, name: 'Perfil principal', color: '#347d5b' }] : input.profiles;
	if (!Array.isArray(profilesInput)) throw new Error('La copia no incluye perfiles válidos.');
	const profiles = profilesInput.map((entry) => {
		if (!isRecord(entry)) throw new Error('Hay un perfil no válido en la copia.');
		return { id: parseId(entry.id, 'Perfil'), name: requiredString(entry.name, 'Nombre de perfil', 60), color: parseColor(entry.color, 'Color de perfil') };
	});
	const profileIds = new Set(profiles.map((profile) => profile.id));
	if (profiles.length === 0 || profileIds.size !== profiles.length) throw new Error('La copia debe incluir perfiles con identificadores únicos.');

	const accounts = input.accounts.map((entry) => {
		if (!isRecord(entry)) throw new Error('Hay una cuenta no válida en la copia.');
		const ownerId = legacy ? profileId : parseId(entry.profileId, 'Perfil de cuenta');
		if (!profileIds.has(ownerId)) throw new Error('Hay una cuenta asociada a un perfil inexistente.');
		return {
			id: parseId(entry.id, 'Cuenta'),
			profileId: ownerId,
			name: requiredString(entry.name, 'Nombre de cuenta', 60),
			color: parseColor(entry.color, 'Color de cuenta'),
		};
	});
	const categories = input.categories.map((entry) => {
		if (!isRecord(entry) || (entry.type !== 'income' && entry.type !== 'expense')) throw new Error('Hay una categoría no válida en la copia.');
		const type: MovementType = entry.type;
		const ownerId = legacy ? profileId : parseId(entry.profileId, 'Perfil de categoría');
		if (!profileIds.has(ownerId)) throw new Error('Hay una categoría asociada a un perfil inexistente.');
		return {
			id: parseId(entry.id, 'Categoría'),
			profileId: ownerId,
			name: requiredString(entry.name, 'Nombre de categoría', 60),
			type,
			color: parseColor(entry.color, 'Color de categoría'),
			emoji: legacy ? defaultEmoji(type) : requiredString(entry.emoji, 'Emoji de categoría', 16),
		};
	});
	const movements = input.movements.map((entry) => {
		if (!isRecord(entry) || (entry.type !== 'income' && entry.type !== 'expense') || typeof entry.amount !== 'number' || !Number.isFinite(entry.amount) || entry.amount <= 0) {
			throw new Error('Hay un movimiento no válido en la copia.');
		}
		const ownerId = legacy ? profileId : parseId(entry.profileId, 'Perfil del movimiento');
		if (!profileIds.has(ownerId)) throw new Error('Hay un movimiento asociado a un perfil inexistente.');
		const type: MovementType = entry.type;
		return {
			id: parseId(entry.id, 'Movimiento'),
			profileId: ownerId,
			type,
			description: requiredString(entry.description, 'Descripción'),
			amount: entry.amount,
			date: parseDate(entry.date),
			accountId: parseId(entry.accountId, 'Cuenta del movimiento'),
			categoryId: parseId(entry.categoryId, 'Categoría del movimiento'),
		};
	});
	const preferences = input.preferences;
	if (preferences.id !== 'preferences' || (preferences.theme !== 'light' && preferences.theme !== 'dark')) {
		throw new Error('Las preferencias de la copia no son válidas.');
	}
	const activeProfileId = legacy ? profileId : parseId(preferences.activeProfileId, 'Perfil activo');
	if (!profileIds.has(activeProfileId)) throw new Error('El perfil activo no está incluido en la copia.');

	const uniqueIds = (entries: { id: string }[], label: string) => {
		if (new Set(entries.map((entry) => entry.id)).size !== entries.length) throw new Error(`Hay identificadores duplicados en ${label}.`);
	};
	uniqueIds(accounts, 'las cuentas');
	uniqueIds(categories, 'las categorías');
	uniqueIds(movements, 'los movimientos');
	const accountKeys = new Set(accounts.map((account) => `${account.profileId}:${account.id}`));
	const categoryMap = new Map(categories.map((category) => [`${category.profileId}:${category.id}`, category]));
	for (const movement of movements) {
		const category = categoryMap.get(`${movement.profileId}:${movement.categoryId}`);
		if (!accountKeys.has(`${movement.profileId}:${movement.accountId}`) || !category || category.type !== movement.type) {
			throw new Error('Hay un movimiento asociado a una cuenta o categoría inexistente o incompatible.');
		}
	}
	for (const profile of profiles) {
		if (!accounts.some((account) => account.profileId === profile.id) || !categories.some((category) => category.profileId === profile.id && category.type === 'income') || !categories.some((category) => category.profileId === profile.id && category.type === 'expense')) {
			throw new Error(`El perfil «${profile.name}» necesita una cuenta y categorías de ingreso y gasto.`);
		}
	}

	return {
		app: 'bolsillo-local',
		version: 2,
		exportedAt: typeof input.exportedAt === 'string' ? input.exportedAt : new Date().toISOString(),
		profiles,
		accounts,
		categories,
		movements,
		preferences: { id: 'preferences', theme: preferences.theme, activeProfileId },
	};
}
