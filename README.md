# Hilltop Properties Zambia

## Development

```sh
npm ci
npm run dev
```

The application uses Vite and the existing Supabase project. Copy `.env.example` to `.env.local` and supply approved public configuration values.

## Quality

```sh
npm run ci
npm run test:e2e
npm run test:integration
npm run test:db
```

Database tests require an approved local or isolated Supabase environment.

## Hosting

Netlify is the migration target. Netlify configuration is in `netlify.toml`.

- Build: `npm run build`
- Publish: `dist`
- Functions: `netlify/functions`
- Node: 24

See:

- `NETLIFY_DEPLOYMENT_GUIDE.md`
- `NETLIFY_ENVIRONMENT_VARIABLES.md`
- `NETLIFY_DNS_SETUP.md`
- `NETLIFY_ROLLBACK_PLAN.md`
- `NETLIFY_MIGRATION_AUDIT.md`

Do not commit real Supabase keys or private service credentials.
