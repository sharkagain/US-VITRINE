// API development configuration in .env must never produce a React dev bundle.
process.env.NODE_ENV = 'production';
const { build } = await import('vite');
await build();
