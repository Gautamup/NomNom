# Chef Agent

Monorepo for a recipe assistant with:

- `frontend/`: Next.js UI
- `backend/`: FastAPI + LangChain/LangGraph API

The app accepts text and image ingredient input, streams recipe responses, and can include follow-along video suggestions.

## Repo Structure

```text
chef_agent/
  backend/
  frontend/
```

## Prerequisites

- Node.js 18+ and npm
- Python 3.13+
- `uv` recommended for the backend
- OpenAI API key
- Tavily API key

## Environment Variables

### Backend

Create `backend/.env`:

```env
OPENAI_API_KEY=your_openai_api_key
TAVILY_API_KEY=your_tavily_api_key
```

### Frontend

Create `frontend/.env.local`:

```env
NEXT_PUBLIC_CHEF_API_URL=http://127.0.0.1:8000
```

## Run Locally

Open two terminals.

### 1. Start the backend

From `backend/`:

```bash
uv sync
uv run uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

If you do not use `uv`, install dependencies with pip and then run:

```bash
uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

Backend API:

- Health check: `GET /`
- Chat/recipe endpoint: `POST /recipe`

### 2. Start the frontend

From `frontend/`:

```bash
npm install
npm run dev
```

Frontend local URL:

```text
http://localhost:3000
```

## How the App Works

1. The frontend sends a multipart `POST` request to `${NEXT_PUBLIC_CHEF_API_URL}/recipe`.
2. The backend streams the assistant response as server-sent events.
3. The frontend stores conversation history in local storage.
4. The backend keeps short-lived per-user in-memory conversation state.

## Git Ignore Notes

The root `.gitignore` excludes:

- `frontend/node_modules`
- `frontend/.next`
- backend virtualenvs and Python cache files
- local env files with secrets
- common editor and cache directories

## Deployment Notes

- Frontend can be deployed separately on Vercel.
- Backend can run anywhere FastAPI/Uvicorn is supported.
- If frontend and backend are deployed to different origins, keep the backend CORS config aligned with the frontend URL.
