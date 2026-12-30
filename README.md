# Bolsillo

Aplicación local para organizar ingresos y gastos. Construida con Astro, TypeScript y Tailwind CSS; no necesita servidor de datos ni carga dependencias desde CDNs.

## Funcionalidades

- Perfiles independientes, cuentas y categorías personalizables con emoji.
- Registro, edición, filtrado y paginación de movimientos.
- Resumen financiero con gráficos mensuales interactivos.
- Importación de extractos Excel con revisión antes de añadir o sustituir movimientos.
- Copias de seguridad exportables y restaurables.
- Interfaz adaptable a escritorio y móvil, con tema claro y oscuro.

## Privacidad y almacenamiento

Los perfiles, cuentas, categorías, preferencias y movimientos se guardan en IndexedDB del navegador. Los datos no se envían a un servidor de Bolsillo; la importación de Excel también se procesa en el navegador. El almacenamiento está ligado al navegador y al origen de la aplicación: no se sincroniza entre dispositivos y puede perderse si se borran los datos del sitio. Exporta copias de seguridad con regularidad.

El repositorio y la aplicación publicada en GitHub Pages contienen el código de la aplicación, no tus datos locales. No añadas extractos, copias de seguridad ni otros documentos financieros al repositorio.

## Requisitos

- Node.js `22.23.4` o posterior.
- npm.

## Desarrollo local

```bash
npm ci
npm run dev
```

Astro inicia el servidor local en `http://localhost:4321`.

## Comprobaciones y compilación

```bash
npm run check
npm test
npm run build
npm run preview
```

`npm run build` genera el sitio estático en `dist/`; `npm run preview` permite revisarlo localmente.

## Despliegue en GitHub Pages

El flujo de GitHub Actions de `.github/workflows/deploy.yml` comprueba y compila el proyecto y publica `dist/` en GitHub Pages cuando hay cambios en `main`. También se puede iniciar manualmente desde la pestaña **Actions**.

1. Sube el proyecto a un repositorio de GitHub y usa `main` como rama de publicación.
2. En **Settings → Pages**, selecciona **GitHub Actions** como origen si todavía no está configurado.
3. Espera a que termine el flujo **Deploy to GitHub Pages**. La URL publicada aparecerá en el entorno `github-pages` del flujo.

La configuración detecta automáticamente el nombre del repositorio para que funcione tanto en sitios de proyecto (`usuario.github.io/repositorio/`) como en sitios de usuario (`usuario.github.io/`). Las compilaciones locales mantienen la ruta raíz.

## Tecnologías

- [Astro](https://astro.build/) y [TypeScript](https://www.typescriptlang.org/)
- [Tailwind CSS](https://tailwindcss.com/) mediante el plugin de Vite
- [Chart.js](https://www.chartjs.org/) para los gráficos
- [read-excel-file](https://www.npmjs.com/package/read-excel-file) para leer extractos Excel en el navegador
