import type { MovementType } from './finance';

export interface ParsedStatementMovement {
	date: string;
	description: string;
	type: MovementType;
	amount: number;
}

export interface StatementParseIssue {
	row: number;
	reason: string;
}

export interface ParsedStatement {
	movements: ParsedStatementMovement[];
	issues: StatementParseIssue[];
}

function normalizeText(value: string): string {
	return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('es-ES');
}

function parseDate(value: unknown): string | undefined {
	if (value instanceof Date && !Number.isNaN(value.getTime())) {
		const year = value.getFullYear();
		const month = String(value.getMonth() + 1).padStart(2, '0');
		const day = String(value.getDate()).padStart(2, '0');
		return `${year}-${month}-${day}`;
	}

	if (typeof value === 'number' && Number.isFinite(value)) {
		const serialDay = Math.floor(value);
		const date = new Date(Date.UTC(1899, 11, 30) + serialDay * 86_400_000);
		return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
	}

	if (typeof value !== 'string') return undefined;
	const text = value.trim();
	const match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
	if (!match) return undefined;
	const day = Number(match[1]);
	const month = Number(match[2]);
	const year = Number(match[3]);
	const date = new Date(Date.UTC(year, month - 1, day));
	if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
	return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseAmount(value: unknown): number | undefined {
	if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
	if (typeof value !== 'string') return undefined;
	let text = value.trim().replace(/[€\s]/g, '').replace(/[−–]/g, '-');
	if (text.includes(',')) text = text.replace(/\./g, '').replace(',', '.');
	if (!/^[+-]?\d+(?:\.\d+)?$/.test(text)) return undefined;
	const amount = Number(text);
	return Number.isFinite(amount) ? amount : undefined;
}

function cellText(value: unknown): string {
	if (typeof value === 'string') return value.trim().replace(/\s+/g, ' ');
	if (typeof value === 'number' || typeof value === 'boolean') return String(value);
	return '';
}

function findColumn(headers: string[], title: string): number {
	return headers.findIndex((header) => normalizeText(header) === normalizeText(title));
}

export function parseBankStatementRows(rows: unknown[][]): ParsedStatement {
	const headerIndex = rows.findIndex((row) => {
		const headers = row.map(cellText);
		return findColumn(headers, 'Fecha') >= 0
			&& findColumn(headers, 'Concepto') >= 0
			&& findColumn(headers, 'Importe') >= 0;
	});
	if (headerIndex < 0) throw new Error('No se encontró una fila con las columnas Fecha, Concepto e Importe.');

	const headers = rows[headerIndex].map(cellText);
	const dateIndex = findColumn(headers, 'Fecha');
	const descriptionIndex = findColumn(headers, 'Concepto');
	const detailIndex = findColumn(headers, 'Movimiento');
	const amountIndex = findColumn(headers, 'Importe');
	const currencyIndex = findColumn(headers, 'Divisa');
	const movements: ParsedStatementMovement[] = [];
	const issues: StatementParseIssue[] = [];

	for (let index = headerIndex + 1; index < rows.length; index++) {
		const row = rows[index];
		if (!row.some((cell) => cell !== null && cell !== undefined && cellText(cell) !== '')) continue;
		const rowNumber = index + 1;
		const date = parseDate(row[dateIndex]);
		const amount = parseAmount(row[amountIndex]);
		const description = cellText(row[descriptionIndex]);
		const detail = detailIndex < 0 ? '' : cellText(row[detailIndex]);
		const currency = currencyIndex < 0 ? 'EUR' : normalizeText(cellText(row[currencyIndex]));

		if (!date) {
			issues.push({ row: rowNumber, reason: 'fecha no reconocible' });
			continue;
		}
		if (currency && currency !== 'eur' && currency !== '€') {
			issues.push({ row: rowNumber, reason: `divisa no compatible (${cellText(row[currencyIndex])})` });
			continue;
		}
		if (amount === undefined || Math.round(Math.abs(amount) * 100) === 0) {
			issues.push({ row: rowNumber, reason: 'importe vacío o no válido' });
			continue;
		}
		if (!description && !detail) {
			issues.push({ row: rowNumber, reason: 'concepto vacío' });
			continue;
		}

		const extra = detail && normalizeText(detail) !== 'pago con tarjeta' ? detail : '';
		const fullDescription = [description, extra].filter(Boolean).join(' · ').slice(0, 120);
		const roundedAmount = Math.round(Math.abs(amount) * 100) / 100;
		movements.push({
			date,
			description: fullDescription,
			type: amount > 0 ? 'income' : 'expense',
			amount: roundedAmount,
		});
	}

	if (movements.length === 0) throw new Error('No se encontraron movimientos válidos en la hoja.');
	return { movements, issues };
}
