// @ts-check
import process from 'node:process';
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

const [repositoryOwner, repositoryName] = process.env.GITHUB_REPOSITORY?.split('/') ?? [];
const isGitHubActions = process.env.GITHUB_ACTIONS === 'true';
const isUserSite = repositoryName === `${repositoryOwner}.github.io`;
const base = isGitHubActions && repositoryName && !isUserSite ? `/${repositoryName}` : '/';

export default defineConfig({
	base,
	// User-provided statements stay outside the static asset directory.
	publicDir: './static',
	vite: {
		plugins: [tailwindcss()],
	},
});
