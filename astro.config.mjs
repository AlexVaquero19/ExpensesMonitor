// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
	// User-provided statements stay outside the static asset directory.
	publicDir: './static',
	vite: {
		plugins: [tailwindcss()],
	},
});
