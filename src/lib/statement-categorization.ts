import type { Category, MovementType } from './finance';
import type { ParsedStatementMovement } from './bank-statement';

export interface CategorizedStatementMovement extends ParsedStatementMovement {
	categoryId: string;
}

export interface StatementCategoryGroup {
	category: Category;
	count: number;
	total: number;
	isNew: boolean;
}

export interface StatementCategorization {
	profileId: string;
	movements: CategorizedStatementMovement[];
	categories: Category[];
	groups: StatementCategoryGroup[];
}

interface CategorySuggestion {
	name: string;
	type: MovementType;
	color: string;
	emoji: string;
}

const CATEGORY_STYLES: Record<string, Pick<CategorySuggestion, 'color' | 'emoji'>> = {
	'Salario': { color: '#366a7f', emoji: '💼' },
	'Alimentación': { color: '#df9d48', emoji: '🛒' },
	'Restaurantes': { color: '#d76559', emoji: '🍽️' },
	'Transporte': { color: '#6c8cbd', emoji: '🚆' },
	'Salud': { color: '#d76559', emoji: '🩺' },
	'Suscripciones': { color: '#9a7abd', emoji: '📱' },
	'Compras': { color: '#df9d48', emoji: '🛍️' },
	'Vivienda': { color: '#d76559', emoji: '🏠' },
	'Seguros': { color: '#6c8cbd', emoji: '🛡️' },
	'Préstamos': { color: '#5f717a', emoji: '🏦' },
	'Ocio': { color: '#9a7abd', emoji: '🎟️' },
	'Transferencias': { color: '#5f717a', emoji: '↗️' },
	'Ingresos por Bizum': { color: '#4c979b', emoji: '📲' },
	'Transferencias recibidas': { color: '#4c979b', emoji: '↙️' },
	'Otros gastos': { color: '#5f717a', emoji: '🧾' },
	'Otros ingresos': { color: '#4c979b', emoji: '✨' },
};

const MERCHANT_COLORS = ['#366a7f', '#4c979b', '#2d5a6b', '#6c8cbd', '#df9d48', '#d76559', '#9a7abd'];
const MERCHANT_SUFFIXES = new Set([
	'es', 'espana', 'sa', 'sau', 'sl', 'slu', 'srl', 'ltd', 'limited', 'inc', 'llc', 'bv', 'gmbh',
	'com', 'net', 'org', 'madrid', 'aranjuez', 'barcelona', 'valencia', 'sevilla', 'malaga', 'alicante',
	'zaragoza', 'bilbao', 'murcia', 'granada', 'valladolid', 'coruna', 'sesena', 'colmenar', 'viejo',
]);

function normalizeText(value: string): string {
	return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es-ES');
}

function canonicalMerchant(value: string): string {
	return normalizeText(value)
		.replace(/\bwww\b/g, ' ')
		.replace(/[^\p{L}\d]+/gu, ' ')
		.split(/\s+/)
		.filter((token) => token.length > 1 && !/\d/.test(token) && !MERCHANT_SUFFIXES.has(token))
		.join(' ');
}

function editSimilarity(left: string, right: string): number {
	if (left === right) return 1;
	if (Math.min(left.length, right.length) < 6) return 0;
	let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
	for (let leftIndex = 1; leftIndex <= left.length; leftIndex++) {
		const current = [leftIndex];
		for (let rightIndex = 1; rightIndex <= right.length; rightIndex++) {
			current[rightIndex] = Math.min(
				current[rightIndex - 1] + 1,
				previous[rightIndex] + 1,
				previous[rightIndex - 1] + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
			);
		}
		previous = current;
	}
	return 1 - previous[right.length] / Math.max(left.length, right.length);
}

function categoryNameKey(value: string): string {
	const canonical = canonicalMerchant(value) || normalizeText(value).replace(/[^\p{L}\d]+/gu, ' ').trim();
	return canonical.split(' ').map((token) => token.length > 5 && token.endsWith('s') ? token.slice(0, -1) : token).join(' ');
}

function findMatchingCategory(categories: Map<string, Category>, type: MovementType, name: string): Category | undefined {
	const key = `${type}:${categoryNameKey(name)}`;
	const exact = categories.get(key);
	if (exact) return exact;

	const uniqueCategories = new Map([...categories.values()].map((category) => [category.id, category]));
	const matches = [...uniqueCategories.values()]
		.filter((category) => category.type === type)
		.map((category) => ({ category, score: editSimilarity(categoryNameKey(category.name), categoryNameKey(name)) }))
		.filter((match) => match.score >= 0.88)
		.sort((left, right) => right.score - left.score);
	if (!matches.length || (matches[1] && matches[0].score - matches[1].score < 0.08)) return undefined;
	return matches[0].category;
}

function hasAny(text: string, terms: string[]): boolean {
	return terms.some((term) => text.includes(term));
}

function categorySuggestion(movement: ParsedStatementMovement, occurrenceCount: number): CategorySuggestion {
	const concept = normalizeText(movement.description);
	const style = (name: string, type = movement.type): CategorySuggestion => ({
		name,
		type,
		...(CATEGORY_STYLES[name] ?? {
			color: MERCHANT_COLORS[[...name].reduce((sum, character) => sum + character.charCodeAt(0), 0) % MERCHANT_COLORS.length],
			emoji: type === 'income' ? '💰' : '🏷️',
		}),
	});

	if (movement.type === 'income') {
		if (hasAny(concept, ['nomina', 'salario', 'payroll'])) return style('Salario');
		if (concept.includes('bizum')) return style('Ingresos por Bizum');
		if (concept.includes('transferencia')) return style('Transferencias recibidas');
		return style('Otros ingresos');
	}

	if (hasAny(concept, ['alquiler', 'hipoteca', 'agua', 'electricidad', 'iberdrola', 'endesa', 'naturgy', 'gas natural', 'suministro'])) {
		return style('Vivienda');
	}
	if (hasAny(concept, ['seguro', 'axa', 'sanitas', 'mapfre', 'allianz', 'vita s.p.a'])) return style('Seguros');
	if (hasAny(concept, ['mercadona', 'carrefour', 'lidl', 'aldi', 'e.leclerc', 'leclerc', 'bm colmenar', 'ahorramas', 'hipercor', 'alcampo', 'supermerc', 'alimentacion', 'frutos secos', 'condis', 'consum'])) {
		return style('Alimentación');
	}
	if (hasAny(concept, ['restaurante', 'restaurant', 'cafet', 'kebab', 'food', 'pizza', 'burger', 'churras', 'dalucci', 'fogones', 'la parada', 'la vieja encina', 'el italiano', 'la cocina', 'meson', 'taberna', 'sushi', 'asador'])) {
		return style('Restaurantes');
	}
	if (hasAny(concept, ['ballenoil', 'gasolin', 'repsol', 'cepsa', 'shelle', 'metro de', 'renfe', 'cercania', 'autopista', 'peaje', 'parking', 'taxi', 'cabify', 'uber', 'movilidad', 'transporte'])) {
		return style('Transporte');
	}
	if (hasAny(concept, ['farmacia', 'fcia', 'clinic', 'hospital', 'medic', 'dent', 'optica', 'salud'])) return style('Salud');
	if (hasAny(concept, ['netflix', 'hbo', 'max.com', 'disney+', 'spotify', 'apple.com/bill', 'primevideo', 'prime video', 'youtube premium', 'adobe', 'icloud'])) {
		return style('Suscripciones');
	}
	if (hasAny(concept, ['asos', 'amazon', 'ikea', 'zara', 'primark', 'shein', 'temu', 'aliexpress', 'el corte ingles', 'decathlon'])) {
		return style('Compras');
	}
	if (hasAny(concept, ['cine', 'cinema', 'teatro', 'concierto', 'entradas', 'parque tematico', 'museo'])) return style('Ocio');
	if (hasAny(concept, ['prestamo', 'credito', 'cetelem', 'amortizacion', 'comision bancaria'])) return style('Préstamos');
	if (concept.includes('bizum') || concept.includes('transferencia')) return style('Transferencias');
	if (occurrenceCount >= 3) {
		const merchant = canonicalMerchant(movement.description).slice(0, 40);
		if (merchant && !hasAny(normalizeText(merchant), ['bizum', 'transferencia'])) {
			const name = merchant.replace(/\b\p{L}/gu, (character) => character.toLocaleUpperCase('es-ES'));
			return style(name);
		}
	}
	return style('Otros gastos');
}

export function categorizeStatementMovements(
	movements: ParsedStatementMovement[],
	existingCategories: Category[],
	profileId: string,
	createId: () => string = () => crypto.randomUUID(),
): StatementCategorization {
	const occurrenceCounts = new Map<string, number>();
	for (const movement of movements) {
		const key = `${movement.type}:${canonicalMerchant(movement.description)}`;
		occurrenceCounts.set(key, (occurrenceCounts.get(key) ?? 0) + 1);
	}

	const categoryMap = new Map<string, Category>();
	for (const category of existingCategories.filter((item) => item.profileId === profileId)) {
		const key = `${category.type}:${categoryNameKey(category.name)}`;
		if (!categoryMap.has(key)) categoryMap.set(key, category);
	}
	const newCategories: Category[] = [];
	const newCategoryIds = new Set<string>();
	const groups = new Map<string, StatementCategoryGroup>();
	const categorizedMovements = movements.map((movement) => {
		const occurrenceKey = `${movement.type}:${canonicalMerchant(movement.description)}`;
		const suggestion = categorySuggestion(movement, occurrenceCounts.get(occurrenceKey) ?? 1);
		const key = `${suggestion.type}:${categoryNameKey(suggestion.name)}`;
		let category = findMatchingCategory(categoryMap, suggestion.type, suggestion.name);
		if (!category) {
			category = { id: createId(), profileId, ...suggestion };
			newCategories.push(category);
			newCategoryIds.add(category.id);
		}
		categoryMap.set(key, category);

		const existingGroup = groups.get(category.id);
		if (existingGroup) {
			existingGroup.count += 1;
			existingGroup.total += movement.amount;
		} else {
			groups.set(category.id, {
				category,
				count: 1,
				total: movement.amount,
				isNew: newCategoryIds.has(category.id),
			});
		}
		return { ...movement, categoryId: category.id };
	});

	return {
		profileId,
		movements: categorizedMovements,
		categories: newCategories,
		groups: [...groups.values()].sort((a, b) => b.total - a.total),
	};
}
