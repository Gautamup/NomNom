# Chef Agent Frontend

Next.js frontend for the Chef Agent UI.

## Run locally

1. Install dependencies:

```bash
npm install
```

2. Create `.env.local`:

```bash
NEXT_PUBLIC_CHEF_API_URL=http://127.0.0.1:8000
```

3. Start the app:

```bash
npm run dev
```

The frontend sends `POST` requests to:

```text
${NEXT_PUBLIC_CHEF_API_URL}/recipe
```

## Deploy to Vercel

1. Push this frontend to GitHub.
2. Import the repo into Vercel.
3. Add `NEXT_PUBLIC_CHEF_API_URL` in the Vercel project settings.
4. Deploy.
