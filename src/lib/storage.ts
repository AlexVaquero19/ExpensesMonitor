import { newImportedMovements } from './finance';
import type { Account, Backup, Category, FinanceData, Movement, Preferences, Profile } from './finance';

const DATABASE_NAME = 'bolsillo-local';
const DATABASE_VERSION = 2;
const CATEGORY_COLORS = ['#366a7f', '#4c979b', '#2d5a6b', '#6c8cbd', '#df9d48', '#d76559', '#9a7abd'];
const LEGACY_COLOR_MAP: Record<string, string> = {
	'#347d5b': '#366a7f',
	'#2a8058': '#366a7f',
	'#286d4c': '#2d5a6b',
	'#5b9c75': '#4c979b',
	'#70bd8a': '#4c979b',
	'#70c794': '#4c979b',
	'#4ade80': '#4c979b',
};
let databasePromise: Promise<IDBDatabase> | undefined;

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error('No se pudo leer la base de datos local.'));
	});
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
	return new Promise((resolve, reject) => {
		transaction.oncomplete = () => resolve();
		transaction.onabort = () => reject(transaction.error ?? new Error('No se pudo guardar en la base de datos local.'));
		transaction.onerror = () => reject(transaction.error ?? new Error('Error en la base de datos local.'));
	});
}

function openDatabase(): Promise<IDBDatabase> {
	if (typeof indexedDB === 'undefined') return Promise.reject(new Error('Este navegador no permite almacenamiento local IndexedDB.'));
	if (!databasePromise) {
		const opening = new Promise<IDBDatabase>((resolve, reject) => {
			const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
			request.onupgradeneeded = (event) => {
				const database = request.result;
				const transaction = request.transaction;
				if (!transaction) throw new Error('No se pudo actualizar la base de datos local.');
				for (const store of ['accounts', 'categories', 'movements', 'preferences', 'profiles']) {
					if (!database.objectStoreNames.contains(store)) {
						database.createObjectStore(store, { keyPath: 'id' });
					}
				}
				if (event.oldVersion < 2) {
					const profileId = crypto.randomUUID();
					transaction.objectStore('profiles').put({ id: profileId, name: 'Perfil principal', color: '#366a7f' });
					for (const storeName of ['accounts', 'categories', 'movements'] as const) {
						const store = transaction.objectStore(storeName);
						const cursorRequest = store.openCursor();
						cursorRequest.onsuccess = () => {
							const cursor = cursorRequest.result;
							if (!cursor) return;
							const value = cursor.value as Record<string, unknown>;
							value.profileId ??= profileId;
							if (storeName === 'categories') value.emoji ??= value.type === 'income' ? '💰' : '🧾';
							cursor.update(value);
							cursor.continue();
						};
					}
					const preferences = transaction.objectStore('preferences');
					const preferenceRequest = preferences.get('preferences');
					preferenceRequest.onsuccess = () => {
						const value = preferenceRequest.result as Record<string, unknown> | undefined;
						preferences.put({
							id: 'preferences',
							theme: value?.theme === 'dark' ? 'dark' : 'light',
							activeProfileId: profileId,
						});
					};
				}
			};
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error ?? new Error('No se pudo abrir la base de datos local.'));
			request.onblocked = () => reject(new Error('La base de datos está bloqueada por otra pestaña. Cierra las demás pestañas de Bolsillo e inténtalo de nuevo.'));
		});
		databasePromise = opening.catch((error: unknown) => {
			databasePromise = undefined;
			throw error;
		});
	}
	return databasePromise ?? Promise.reject(new Error('No se pudo inicializar la base de datos local.'));
}

function defaultProfile(): Profile {
	return { id: crypto.randomUUID(), name: 'Mi perfil', color: '#366a7f' };
}

function defaultAccounts(profileId: string): Account[] {
	return [{ id: crypto.randomUUID(), profileId, name: 'Cuenta principal', color: '#366a7f' }];
}

function defaultCategories(profileId: string): Category[] {
	return [
		{ id: crypto.randomUUID(), profileId, name: 'Salario', type: 'income', color: '#366a7f', emoji: '💰' },
		{ id: crypto.randomUUID(), profileId, name: 'Otros ingresos', type: 'income', color: '#4c979b', emoji: '✨' },
		{ id: crypto.randomUUID(), profileId, name: 'Vivienda', type: 'expense', color: '#d76559', emoji: '🏠' },
		{ id: crypto.randomUUID(), profileId, name: 'Alimentación', type: 'expense', color: '#df9d48', emoji: '🛒' },
		{ id: crypto.randomUUID(), profileId, name: 'Transporte', type: 'expense', color: '#6c8cbd', emoji: '🚲' },
		{ id: crypto.randomUUID(), profileId, name: 'Ocio', type: 'expense', color: '#9a7abd', emoji: '🎈' },
		{ id: crypto.randomUUID(), profileId, name: 'Otros gastos', type: 'expense', color: '#819087', emoji: '🧾' },
	];
}

async function ensureInitialData(database: IDBDatabase): Promise<void> {
	const transaction = database.transaction(['profiles', 'accounts', 'categories', 'preferences'], 'readwrite');
	const done = transactionDone(transaction);
	const [profiles, accounts, categories, preferences] = await Promise.all([
		requestResult(transaction.objectStore('profiles').getAll()) as Promise<Profile[]>,
		requestResult(transaction.objectStore('accounts').getAll()) as Promise<Account[]>,
		requestResult(transaction.objectStore('categories').getAll()) as Promise<Category[]>,
		requestResult(transaction.objectStore('preferences').get('preferences')) as Promise<Preferences | undefined>,
	]);
	const profile = profiles[0] ?? defaultProfile();
	if (!profiles.length) transaction.objectStore('profiles').put(profile);
	if (!accounts.some((account) => account.profileId === profile.id)) {
		for (const account of defaultAccounts(profile.id)) transaction.objectStore('accounts').put(account);
	}
	const hasIncome = categories.some((category) => category.profileId === profile.id && category.type === 'income');
	const hasExpense = categories.some((category) => category.profileId === profile.id && category.type === 'expense');
	for (const category of defaultCategories(profile.id)) {
		if ((category.type === 'income' && !hasIncome) || (category.type === 'expense' && !hasExpense)) {
			transaction.objectStore('categories').put(category);
		}
	}
	const activeProfileId = profiles.some((item) => item.id === preferences?.activeProfileId) ? preferences!.activeProfileId : profile.id;
	if (!preferences || preferences.activeProfileId !== activeProfileId) {
		transaction.objectStore('preferences').put({ id: 'preferences', theme: preferences?.theme === 'dark' ? 'dark' : 'light', activeProfileId });
	}
	for (const entry of profiles) {
		const mapped = LEGACY_COLOR_MAP[entry.color.toLowerCase()];
		if (mapped) transaction.objectStore('profiles').put({ ...entry, color: mapped });
	}
	for (const entry of accounts) {
		const mapped = LEGACY_COLOR_MAP[entry.color.toLowerCase()];
		if (mapped) transaction.objectStore('accounts').put({ ...entry, color: mapped });
	}
	for (const entry of categories) {
		const mapped = LEGACY_COLOR_MAP[entry.color.toLowerCase()];
		if (mapped) transaction.objectStore('categories').put({ ...entry, color: mapped });
	}
	await done;
}

async function readAll(database: IDBDatabase) {
	const transaction = database.transaction(['profiles', 'accounts', 'categories', 'movements', 'preferences'], 'readonly');
	const done = transactionDone(transaction);
	const [profiles, accounts, categories, movements, preferences] = await Promise.all([
		requestResult(transaction.objectStore('profiles').getAll()) as Promise<Profile[]>,
		requestResult(transaction.objectStore('accounts').getAll()) as Promise<Account[]>,
		requestResult(transaction.objectStore('categories').getAll()) as Promise<Category[]>,
		requestResult(transaction.objectStore('movements').getAll()) as Promise<Movement[]>,
		requestResult(transaction.objectStore('preferences').get('preferences')) as Promise<Preferences | undefined>,
	]);
	await done;
	if (!preferences) throw new Error('No se encontraron las preferencias locales.');
	return { profiles, accounts, categories, movements, preferences };
}

export async function initializeData(): Promise<FinanceData> {
	const database = await openDatabase();
	await ensureInitialData(database);
	const all = await readAll(database);
	const profile = all.profiles.find((item) => item.id === all.preferences.activeProfileId);
	if (!profile) throw new Error('No se encontró el perfil activo.');
	return {
		profiles: all.profiles,
		profile,
		accounts: all.accounts.filter((account) => account.profileId === profile.id),
		categories: all.categories.filter((category) => category.profileId === profile.id),
		movements: all.movements.filter((movement) => movement.profileId === profile.id),
		preferences: all.preferences,
	};
}

export async function createProfile(name: string): Promise<void> {
	const database = await openDatabase();
	const transaction = database.transaction(['profiles', 'accounts', 'categories', 'preferences'], 'readwrite');
	const done = transactionDone(transaction);
	const profile: Profile = { id: crypto.randomUUID(), name, color: CATEGORY_COLORS[Math.floor(Math.random() * CATEGORY_COLORS.length)] };
	transaction.objectStore('profiles').put(profile);
	for (const account of defaultAccounts(profile.id)) transaction.objectStore('accounts').put(account);
	for (const category of defaultCategories(profile.id)) transaction.objectStore('categories').put(category);
	const preferencesStore = transaction.objectStore('preferences');
	const preferences = await requestResult(preferencesStore.get('preferences')) as Preferences | undefined;
	preferencesStore.put({ id: 'preferences', theme: preferences?.theme === 'dark' ? 'dark' : 'light', activeProfileId: profile.id });
	await done;
}

export async function switchProfile(profileId: string): Promise<void> {
	const database = await openDatabase();
	const transaction = database.transaction(['profiles', 'preferences'], 'readwrite');
	const done = transactionDone(transaction);
	const [profiles, preferences] = await Promise.all([
		requestResult(transaction.objectStore('profiles').getAll()) as Promise<Profile[]>,
		requestResult(transaction.objectStore('preferences').get('preferences')) as Promise<Preferences | undefined>,
	]);
	if (!profiles.some((profile) => profile.id === profileId) || !preferences) {
		throw new Error('No se encontró el perfil seleccionado.');
	}
	transaction.objectStore('preferences').put({ ...preferences, activeProfileId: profileId });
	await done;
}

export async function deleteProfile(profileId: string): Promise<void> {
	const database = await openDatabase();
	const transaction = database.transaction(['profiles', 'accounts', 'categories', 'movements', 'preferences'], 'readwrite');
	const done = transactionDone(transaction);
	const [profiles, accounts, categories, movements, preferences] = await Promise.all([
		requestResult(transaction.objectStore('profiles').getAll()) as Promise<Profile[]>,
		requestResult(transaction.objectStore('accounts').getAll()) as Promise<Account[]>,
		requestResult(transaction.objectStore('categories').getAll()) as Promise<Category[]>,
		requestResult(transaction.objectStore('movements').getAll()) as Promise<Movement[]>,
		requestResult(transaction.objectStore('preferences').get('preferences')) as Promise<Preferences | undefined>,
	]);
	if (profiles.length <= 1) {
		throw new Error('Debe quedar al menos un perfil.');
	}
	const nextProfile = profiles.find((profile) => profile.id !== profileId);
	if (!nextProfile || !profiles.some((profile) => profile.id === profileId) || !preferences) {
		throw new Error('No se encontró el perfil que quieres eliminar.');
	}
	transaction.objectStore('profiles').delete(profileId);
	for (const account of accounts.filter((entry) => entry.profileId === profileId)) transaction.objectStore('accounts').delete(account.id);
	for (const category of categories.filter((entry) => entry.profileId === profileId)) transaction.objectStore('categories').delete(category.id);
	for (const movement of movements.filter((entry) => entry.profileId === profileId)) transaction.objectStore('movements').delete(movement.id);
	if (preferences.activeProfileId === profileId) {
		transaction.objectStore('preferences').put({ ...preferences, activeProfileId: nextProfile.id });
	}
	await done;
}

export async function saveRecord(storeName: 'accounts' | 'categories' | 'movements' | 'preferences', record: Account | Category | Movement | Preferences): Promise<void> {
	const database = await openDatabase();
	const transaction = database.transaction(storeName, 'readwrite');
	const done = transactionDone(transaction);
	transaction.objectStore(storeName).put(record);
	await done;
}

export async function importMovements(
	profileId: string,
	incoming: Movement[],
	mode: 'append' | 'replace',
	newCategories: Category[] = [],
): Promise<{ inserted: number; replaced: number; skippedDuplicates: number; createdCategories: number }> {
	if (incoming.length === 0) throw new Error('No hay movimientos válidos para importar.');
	const database = await openDatabase();
	const transaction = database.transaction(['profiles', 'accounts', 'categories', 'movements'], 'readwrite');
	const done = transactionDone(transaction);
	const [profiles, accounts, categories, movements] = await Promise.all([
		requestResult(transaction.objectStore('profiles').getAll()) as Promise<Profile[]>,
		requestResult(transaction.objectStore('accounts').getAll()) as Promise<Account[]>,
		requestResult(transaction.objectStore('categories').getAll()) as Promise<Category[]>,
		requestResult(transaction.objectStore('movements').getAll()) as Promise<Movement[]>,
	]);
	if (!profiles.some((profile) => profile.id === profileId)) throw new Error('No se encontró el perfil de destino.');

	const accountIds = new Set(accounts.filter((account) => account.profileId === profileId).map((account) => account.id));
	const categoryMap = new Map(categories.filter((category) => category.profileId === profileId).map((category) => [category.id, category]));
	const newCategoryIds = new Set<string>();
	for (const category of newCategories) {
		if (
			category.profileId !== profileId
			|| categoryMap.has(category.id)
			|| newCategoryIds.has(category.id)
			|| !category.name.trim()
			|| category.name.length > 60
			|| (category.type !== 'income' && category.type !== 'expense')
			|| !/^#[\da-f]{6}$/i.test(category.color)
			|| !category.emoji.trim()
		) {
			throw new Error('Hay categorías nuevas con datos no válidos.');
		}
		newCategoryIds.add(category.id);
		categoryMap.set(category.id, category);
	}
	for (const movement of incoming) {
		const category = categoryMap.get(movement.categoryId);
		const date = /^\d{4}-\d{2}-\d{2}$/.test(movement.date) ? new Date(`${movement.date}T00:00:00.000Z`) : undefined;
		if (
			movement.profileId !== profileId
			|| !accountIds.has(movement.accountId)
			|| !category
			|| category.type !== movement.type
			|| !Number.isFinite(movement.amount)
			|| movement.amount <= 0
			|| !movement.description.trim()
			|| movement.description.length > 120
			|| !date
			|| Number.isNaN(date.getTime())
			|| date.toISOString().slice(0, 10) !== movement.date
		) {
			throw new Error('Hay movimientos importados con datos o referencias no válidos.');
		}
	}

	const profileMovements = movements.filter((movement) => movement.profileId === profileId);
	const movementStore = transaction.objectStore('movements');
	const selectedMovements = mode === 'replace'
		? incoming
		: newImportedMovements(incoming, profileMovements);
	const selectedCategoryIds = new Set(selectedMovements.map((movement) => movement.categoryId));
	const selectedNewCategories = newCategories.filter((category) => selectedCategoryIds.has(category.id));
	if (mode === 'replace') {
		for (const movement of profileMovements) movementStore.delete(movement.id);
	}
	const categoryStore = transaction.objectStore('categories');
	for (const category of selectedNewCategories) categoryStore.put(category);
	for (const movement of selectedMovements) movementStore.put(movement);
	await done;
	return {
		inserted: selectedMovements.length,
		replaced: mode === 'replace' ? profileMovements.length : 0,
		skippedDuplicates: mode === 'append' ? incoming.length - selectedMovements.length : 0,
		createdCategories: selectedNewCategories.length,
	};
}

export async function removeRecord(storeName: 'accounts' | 'categories' | 'movements', id: string): Promise<void> {
	const database = await openDatabase();
	const transaction = database.transaction(storeName, 'readwrite');
	const done = transactionDone(transaction);
	transaction.objectStore(storeName).delete(id);
	await done;
}

export async function exportBackup(): Promise<Backup> {
	const database = await openDatabase();
	await ensureInitialData(database);
	const data = await readAll(database);
	return { app: 'bolsillo-local', version: 2, exportedAt: new Date().toISOString(), ...data };
}

export async function restoreBackup(backup: Backup): Promise<void> {
	const database = await openDatabase();
	const transaction = database.transaction(['profiles', 'accounts', 'categories', 'movements', 'preferences'], 'readwrite');
	const done = transactionDone(transaction);
	for (const storeName of ['profiles', 'accounts', 'categories', 'movements', 'preferences'] as const) {
		transaction.objectStore(storeName).clear();
	}
	for (const profile of backup.profiles) transaction.objectStore('profiles').put(profile);
	for (const account of backup.accounts) transaction.objectStore('accounts').put(account);
	for (const category of backup.categories) transaction.objectStore('categories').put(category);
	for (const movement of backup.movements) transaction.objectStore('movements').put(movement);
	transaction.objectStore('preferences').put(backup.preferences);
	await done;
}
