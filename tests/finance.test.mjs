import assert from 'node:assert/strict';
import test from 'node:test';
import { filterMovements, monthlyMovementTotals, movementsToCsv, newImportedMovements, paginateMovements, summarizeMovements, validateBackup } from '../src/lib/finance.ts';
import { parseBankStatementRows } from '../src/lib/bank-statement.ts';
import { categorizeStatementMovements } from '../src/lib/statement-categorization.ts';

const accounts = [{ id: 'cash', name: 'Efectivo', color: '#347d5b' }];
const categories = [
	{ id: 'salary', name: 'Salario', type: 'income', color: '#347d5b' },
	{ id: 'food', name: 'Alimentación', type: 'expense', color: '#d76559' },
];
const movements = [
	{ id: 'salary-june', type: 'income', description: 'Nómina', amount: 2200, date: '2026-06-02', accountId: 'cash', categoryId: 'salary' },
	{ id: 'food-june', type: 'expense', description: 'Compra', amount: 45.5, date: '2026-06-05', accountId: 'cash', categoryId: 'food' },
	{ id: 'salary-may', type: 'income', description: 'Anterior', amount: 900, date: '2026-05-02', accountId: 'cash', categoryId: 'salary' },
];
const preferences = { id: 'preferences', theme: 'light' };

function backup(overrides = {}) {
	return {
		app: 'bolsillo-local',
		version: 1,
		exportedAt: '2026-06-30T12:00:00.000Z',
		accounts,
		categories,
		movements,
		preferences,
		...overrides,
	};
}

test('summarizes only movements in the requested month', () => {
	assert.deepEqual(summarizeMovements(movements, '2026-06'), {
		income: 2200,
		expenses: 45.5,
		balance: 2154.5,
		count: 2,
	});
});

test('summarizes all periods and aggregates chart totals by month including gaps', () => {
	const history = [
		{ ...movements[0], date: '2026-01-03', amount: 100 },
		{ ...movements[1], date: '2026-03-03', amount: 50 },
		{ ...movements[2], date: '2026-03-04', amount: 200 },
	];

	assert.deepEqual(summarizeMovements(history, ''), {
		income: 300,
		expenses: 50,
		balance: 250,
		count: 3,
	});
	assert.deepEqual(monthlyMovementTotals(history), [
		{ month: '2026-01', income: 100, expenses: 0, count: 1 },
		{ month: '2026-02', income: 0, expenses: 0, count: 0 },
		{ month: '2026-03', income: 200, expenses: 50, count: 2 },
	]);
});

test('shows every month by default, newest first, and filters only when a month is selected', () => {
	const history = [
		{ ...movements[0], id: 'december-first', date: '2026-12-01' },
		{ ...movements[1], id: 'january', date: '2026-01-02' },
		{ ...movements[2], id: 'december-last', date: '2026-12-28' },
	];
	const filters = { month: '', type: 'all', categoryId: 'all', accountId: 'all' };

	assert.deepEqual(filterMovements(history, filters).map((movement) => movement.id), [
		'december-last', 'december-first', 'january',
	]);
	assert.deepEqual(filterMovements(history, { ...filters, month: '2026-12' }).map((movement) => movement.id), [
		'december-last', 'december-first',
	]);
});

test('paginates movement history and clamps a page that is past the end', () => {
	const history = Array.from({ length: 55 }, (_, index) => ({ ...movements[0], id: `movement-${index}` }));

	assert.deepEqual(paginateMovements(history, 1, 25), {
		items: history.slice(25, 50),
		page: 1,
		pageCount: 3,
		start: 25,
		end: 50,
	});
	assert.deepEqual(paginateMovements(history, 20, 25), {
		items: history.slice(50),
		page: 2,
		pageCount: 3,
		start: 50,
		end: 55,
	});
});

test('exports a Spanish spreadsheet CSV and neutralizes formula-like descriptions', () => {
	const csv = movementsToCsv({
		accounts,
		categories,
		movements: [{ ...movements[0], description: '=SUM(1,1)' }],
		preferences,
	});
	assert.match(csv, /^\uFEFF"Fecha";"Tipo";"Descripción"/);
	assert.match(csv, /"'=SUM\(1,1\)"/);
	assert.match(csv, /"2200,00"/);
});

test('accepts a complete backup and rejects broken references without changing data', () => {
	assert.equal(validateBackup(backup()).movements.length, 3);
	assert.throws(() => validateBackup(backup({
		movements: [{ ...movements[0], accountId: 'missing' }],
	})), /cuenta o categoría inexistente/);
});

test('upgrades older backups and preserves per-profile categories and emoji in new backups', () => {
	const older = validateBackup(backup());
	assert.equal(older.version, 2);
	assert.equal(older.preferences.activeProfileId, 'perfil-principal-importado');
	assert.equal(older.categories.find((category) => category.type === 'expense').emoji, '🧾');

	const nextProfile = { id: 'family', name: 'Familia', color: '#6c8cbd' };
	const multiProfile = {
		app: 'bolsillo-local',
		version: 2,
		exportedAt: '2026-06-30T12:00:00.000Z',
		profiles: [
			{ id: 'personal', name: 'Personal', color: '#347d5b' },
			nextProfile,
		],
		accounts: [
			{ id: 'cash-a', profileId: 'personal', name: 'Efectivo', color: '#347d5b' },
			{ id: 'cash-b', profileId: 'family', name: 'Efectivo', color: '#6c8cbd' },
		],
		categories: [
			{ id: 'salary-a', profileId: 'personal', name: 'Salario', type: 'income', color: '#347d5b', emoji: '💼' },
			{ id: 'food-a', profileId: 'personal', name: 'Comida', type: 'expense', color: '#d76559', emoji: '🐾' },
			{ id: 'salary-b', profileId: 'family', name: 'Salario', type: 'income', color: '#347d5b', emoji: '💰' },
			{ id: 'food-b', profileId: 'family', name: 'Comida', type: 'expense', color: '#d76559', emoji: '🍎' },
		],
		movements: [
			{ id: 'one', profileId: 'personal', type: 'expense', description: 'Mascotas', amount: 12, date: '2026-06-01', accountId: 'cash-a', categoryId: 'food-a' },
			{ id: 'two', profileId: 'family', type: 'expense', description: 'Compra', amount: 24, date: '2026-06-02', accountId: 'cash-b', categoryId: 'food-b' },
		],
		preferences: { id: 'preferences', theme: 'dark', activeProfileId: 'family' },
	};
	const restored = validateBackup(multiProfile);
	assert.equal(restored.profiles.length, 2);
	assert.equal(restored.preferences.activeProfileId, 'family');
	assert.equal(restored.categories.find((category) => category.id === 'food-a').emoji, '🐾');
	assert.throws(() => validateBackup({
		...multiProfile,
		movements: [{ ...multiProfile.movements[0], categoryId: 'food-b' }],
	}), /inexistente o incompatible/);
});

test('rejects malformed dates and unsafe imported colors', () => {
	assert.throws(() => validateBackup(backup({
		movements: [{ ...movements[0], date: '2026-02-30' }],
	})), /fecha no válida/);
	assert.throws(() => validateBackup(backup({
		accounts: [{ ...accounts[0], color: 'red; background:url(https://example.test)' }],
	})), /color no válido/);
});

test('parses BBVA workbook dates, Spanish amounts, descriptions and incomplete rows', () => {
	const parsed = parseBankStatementRows([
		['Movimientos'],
		['Fecha valor', 'Fecha', 'Concepto', 'Movimiento', 'Importe', 'Divisa'],
		['30/12/2026', new Date(2026, 11, 30), 'Bizum', 'Recibido: gracias', 14, 'EUR'],
		['29/12/2026', '29/12/2026', 'Compra', 'Pago con tarjeta', '-1.234,56', 'EUR'],
		['29/12/2026', 'fecha errónea', 'Concepto', '', 12, 'EUR'],
	]);

	assert.deepEqual(parsed.movements, [
		{ date: '2026-12-30', description: 'Bizum · Recibido: gracias', type: 'income', amount: 14 },
		{ date: '2026-12-29', description: 'Compra', type: 'expense', amount: 1234.56 },
	]);
	assert.deepEqual(parsed.issues, [{ row: 5, reason: 'fecha no reconocible' }]);
});

test('categorizes statement entries by concept and creates only recurring merchant categories', () => {
	const profileCategories = [
		{ id: 'food', profileId: 'profile', name: 'Alimentación', type: 'expense', color: '#df9d48', emoji: '🛒' },
		{ id: 'other-expense', profileId: 'profile', name: 'Otros gastos', type: 'expense', color: '#819087', emoji: '🧾' },
		{ id: 'salary', profileId: 'profile', name: 'Salario', type: 'income', color: '#347d5b', emoji: '💼' },
		{ id: 'other-income', profileId: 'profile', name: 'Otros ingresos', type: 'income', color: '#70bd8a', emoji: '✨' },
	];
	const entries = [
		...Array.from({ length: 3 }, () => ({ date: '2026-01-01', description: 'Crisa', type: 'expense', amount: 12.5 })),
		{ date: '2026-01-02', description: 'Mercadona La Montaña', type: 'expense', amount: 25 },
		{ date: '2026-01-03', description: 'Cafet y restaurante Liser', type: 'expense', amount: 18 },
		{ date: '2026-01-04', description: 'Bizum · Recibido: regalo', type: 'income', amount: 20 },
		{ date: '2026-01-05', description: 'Tienda desconocida', type: 'expense', amount: 8 },
	];
	let nextId = 0;
	const plan = categorizeStatementMovements(entries, profileCategories, 'profile', () => `new-${++nextId}`);
	const groupFor = (name) => plan.groups.find((group) => group.category.name === name);

	assert.equal(plan.movements[3].categoryId, 'food');
	assert.equal(groupFor('Restaurantes').count, 1);
	assert.equal(groupFor('Ingresos por Bizum').category.type, 'income');
	assert.equal(groupFor('Crisa').count, 3);
	assert.equal(groupFor('Crisa').isNew, true);
	assert.equal(plan.movements[6].categoryId, 'other-expense');
	assert.equal(plan.categories.some((category) => category.name === 'Tienda desconocida'), false);
});

test('reuses similar category and merchant names after removing accents, legal suffixes and locations', () => {
	const profileCategories = [
		{ id: 'restaurant', profileId: 'profile', name: 'Restaurante', type: 'expense', color: '#d76559', emoji: '🍽️' },
		{ id: 'merchant', profileId: 'profile', name: 'Crisa Madrid ES', type: 'expense', color: '#347d5b', emoji: '🏷️' },
	];
	const entries = [
		{ date: '2026-01-01', description: 'Cafet y restaurante Liser', type: 'expense', amount: 12 },
		{ date: '2026-01-02', description: 'Crisa S.L.', type: 'expense', amount: 7 },
		{ date: '2026-01-03', description: 'CRISA Madrid', type: 'expense', amount: 7 },
		{ date: '2026-01-04', description: 'Crisa', type: 'expense', amount: 7 },
	];
	const plan = categorizeStatementMovements(entries, profileCategories, 'profile', () => 'unexpected-new-id');

	assert.equal(plan.movements[0].categoryId, 'restaurant');
	assert.deepEqual(plan.movements.slice(1).map((movement) => movement.categoryId), ['merchant', 'merchant', 'merchant']);
	assert.equal(plan.categories.length, 0);
});

test('append deduplication preserves repeated identical rows in the source workbook', () => {
	const existing = [
		{ ...movements[1], profileId: 'personal', description: 'Compra idéntica', amount: 12, date: '2026-06-05' },
	];
	const incoming = [
		{ ...existing[0], id: 'import-1' },
		{ ...existing[0], id: 'import-2' },
		{ ...existing[0], id: 'import-3', description: 'Otra compra' },
	];

	assert.deepEqual(newImportedMovements(incoming, existing).map((movement) => movement.id), ['import-2', 'import-3']);
});
