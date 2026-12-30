// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

/** @type {typeof globalThis & { process?: { env?: Record<string, string | undefined> } }} */
const runtime = globalThis;
const env = runtime.process?.env ?? {};

const [repositoryOwner, repositoryName] = env.GITHUB_REPOSITORY?.split('/') ?? [];
const isGitHubActions = env.GITHUB_ACTIONS === 'true';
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
